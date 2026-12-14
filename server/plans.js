'use strict';
// Planos da assinatura, criados em /admin → Planos: preço mensal, limite de profissionais e recursos liberados.
//
// Regras:
// - Enquanto não houver plano ativo, tudo funciona como antes (um preço só, tudo liberado).
// - No teste grátis, com acesso manual ou sem plano escolhido (assinantes antigos), tudo fica liberado.
// - Assinante com plano: só os recursos do plano e no máximo max_pros profissionais (administradores e
//   fisioterapeutas ativos; a recepção não conta).
// - Mudança de preço de quem já assina (migração) só vale a partir de uma data, com aviso por e-mail e no sistema.
const { currentSql, q, als, withClinic } = require('./core');
// sempre a conexão atual: dentro de uma requisição da clínica é a transação dela (outra conexão poderia travar)
const sql = { unsafe: (text, params) => currentSql().unsafe(text, params) };
const { HttpError } = require('./http');
const { sendTemplate } = require('./notify');

// recursos que podem ficar de fora de um plano (o resto — agenda, pacientes, prontuário, financeiro e recibos — vale sempre)
const FEATURES = {
  whatsapp: 'Lembretes e confirmação pelo WhatsApp',
  agendamento: 'Agendamento online pelo link',
  portal: 'Portal do paciente',
  recebimentos: 'Pix e link de pagamento online',
  exercicios: 'Exercícios e programas para casa',
  assinaturas: 'Assinatura digital de documentos',
};
const FEATURE_KEYS = Object.keys(FEATURES);
const PRO_ROLES = ['admin', 'fisio'];
const NOTICE_DAYS = 30; // aviso mínimo antes de mudar o preço de quem já assina

// rotas da API que dependem de cada recurso (as públicas do paciente também)
const PATHS = [
  [/^\/api\/whatsapp(\/(?!webhook\/)|$)/, 'whatsapp'],
  [/^\/api\/(booking|public\/booking)(\/|$)/, 'agendamento'],
  [/^\/api\/(portal-config|portal|public\/portal-[a-z]+)(\/|$)/, 'portal'],
  [/^\/api\/(recebimentos|pagar)(\/|$)/, 'recebimentos'],
  [/^\/api\/portal\/[^/]+\/(pix|pay)\//, 'recebimentos'],
  [/^\/api\/(exercises|programs)(\/|$)/, 'exercicios'],
  [/^\/api\/(signatures|public\/sign)(\/|$)/, 'assinaturas'],
  [/^\/api\/patients\/\d+\/signatures$/, 'assinaturas'],
  [/^\/api\/portal\/[^/]+\/sign\//, 'assinaturas'],
];
const featuresForPath = (path) => [...new Set(PATHS.filter(([re]) => re.test(path)).map(([, k]) => k))];

const money = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const round2 = (v) => Math.round(Number(v) * 100) / 100;

function view(p) {
  return {
    id: p.id, name: p.name, description: p.description || '', price: Number(p.price), max_pros: p.max_pros ?? null,
    features: String(p.features || '').split(',').filter((k) => FEATURES[k]), active: !!p.active, highlight: !!p.highlight, sort: p.sort,
  };
}

let cache = null; let cacheAt = 0;
async function all(fresh = false) {
  if (!fresh && cache && Date.now() - cacheAt < 30e3) return cache;
  cache = (await sql.unsafe('SELECT * FROM saas.plans ORDER BY sort, price, id')).map((p) => ({ ...view(p), _row: p }));
  cacheAt = Date.now();
  return cache;
}
const clear = () => { cache = null; };
const strip = (p) => { if (!p) return null; const { _row, ...rest } = p; return rest; };
async function activeList() { return (await all()).filter((p) => p.active).map(strip); }
async function byId(id) { return (await all()).find((p) => p.id === Number(id)) || null; }
// o plano mais barato ativo (o "plano inicial"): { name, price } ou null sem planos ativos
async function entryPlan() { const l = (await all()).filter((x) => x.active && x.price > 0).sort((x, y) => x.price - y.price); return l.length ? { name: l[0].name, price: l[0].price } : null; }
async function enabled() { return (await all()).some((p) => p.active); }

module.exports = function plans({ clinicAccess, stripe, mp, APP_URL }) {
  // o que a clínica pode usar agora: { plan, features (null = tudo), max_pros (null = sem limite) }
  async function entitlements(clinic) {
    const free = { plan: null, features: null, max_pros: null };
    if (!clinic?.plan_id) return free;
    const a = clinicAccess(clinic);
    if (a.reason !== 'subscription' && a.reason !== 'past_due') return free;
    const p = await byId(clinic.plan_id);
    return p ? { plan: strip(p), features: p.features, max_pros: p.max_pros } : free;
  }
  const has = (ent, key) => !ent.features || ent.features.includes(key);

  async function guard(clinic, keys, { publicReq = false } = {}) {
    if (!keys?.length) return;
    const ent = await entitlements(clinic);
    const miss = keys.find((k) => !has(ent, k));
    if (!miss) return;
    if (publicReq) throw new HttpError(403, 'Este recurso não está disponível para esta clínica.');
    throw new HttpError(402, `${FEATURES[miss]} não faz parte do plano ${ent.plan.name}. Para usar, troque de plano em Configurações → Assinatura e dados.`);
  }

  // limite de profissionais (dentro da transação da clínica)
  async function checkPros(clinic, { excludeUserId = 0 } = {}) {
    const ent = await entitlements(clinic);
    if (!ent.max_pros) return;
    const n = Number((await q.get(`SELECT COUNT(*)::int n FROM users WHERE active=1 AND role IN ('admin','fisio') AND id<>?`, excludeUserId)).n);
    if (n + 1 > ent.max_pros) {
      throw new HttpError(402, `O plano ${ent.plan.name} permite até ${ent.max_pros} profissional(is) (administradores e fisioterapeutas). A recepção não entra nessa conta. Para adicionar mais, troque de plano em Configurações → Assinatura e dados.`);
    }
  }
  async function prosCount(clinic) {
    const read = async () => Number((await q.get("SELECT COUNT(*)::int n FROM users WHERE active=1 AND role IN ('admin','fisio')")).n);
    // dentro de uma requisição da própria clínica já existe a transação: usa a mesma (outra conexão travaria)
    return als.getStore()?.clinic?.id === clinic.id ? read() : withClinic(clinic, read);
  }

  // preço do Stripe do plano (criado na primeira vez; o Stripe não muda preço existente, então valor novo = price novo)
  async function stripePrice(p) {
    const row = (await sql.unsafe('SELECT stripe_price_id, stripe_price_cents FROM saas.plans WHERE id=$1', [p.id]))[0];
    const cents = Math.round(p.price * 100);
    if (row?.stripe_price_id && row.stripe_price_cents === cents) return row.stripe_price_id;
    const pr = await stripe.request('POST', '/v1/prices', {
      currency: 'brl', unit_amount: cents, 'recurring[interval]': 'month', 'product_data[name]': `Fision — plano ${p.name}`.slice(0, 200),
      'metadata[plan_id]': String(p.id),
    }, `fision-plan-${p.id}-${cents}`);
    await sql.unsafe('UPDATE saas.plans SET stripe_price_id=$2, stripe_price_cents=$3 WHERE id=$1', [p.id, pr.id, cents]);
    clear();
    return pr.id;
  }

  // troca o preço da assinatura no provedor (vale a partir da próxima cobrança no Mercado Pago;
  // no Stripe, a diferença do período é ajustada na próxima fatura)
  async function switchProvider(c, p) {
    const provider = c.billing_provider || (c.stripe_subscription_id ? 'stripe' : null);
    if (provider === 'stripe' && c.stripe_subscription_id) {
      const sub = await stripe.request('GET', `/v1/subscriptions/${encodeURIComponent(c.stripe_subscription_id)}`);
      const item = sub.items?.data?.[0]?.id;
      if (!item) throw new HttpError(502, 'Não foi possível ler a assinatura no Stripe.');
      await stripe.request('POST', `/v1/subscriptions/${encodeURIComponent(c.stripe_subscription_id)}`, {
        'items[0][id]': item, 'items[0][price]': await stripePrice(p), proration_behavior: 'create_prorations', 'metadata[plan_id]': String(p.id),
      });
    } else if (provider === 'mercadopago' && c.mp_preapproval_id) {
      await mp.request('PUT', `/preapproval/${encodeURIComponent(c.mp_preapproval_id)}`, { auto_recurring: { transaction_amount: round2(p.price) }, reason: `Fision — plano ${p.name}` });
    }
  }

  // troca de plano pedida pela clínica assinante (vale na hora; cancela uma migração agendada)
  async function changePlan(c, planId) {
    const p = await byId(planId);
    if (!p || !p.active) throw new HttpError(400, 'Plano inválido');
    if (c.plan_id === p.id && !c.plan_next_id) throw new HttpError(400, 'A clínica já está neste plano.');
    if (p.max_pros) {
      const n = await prosCount(c);
      if (n > p.max_pros) throw new HttpError(400, `O plano ${p.name} permite até ${p.max_pros} profissional(is), e a clínica tem ${n} ativos. Desative profissionais em Configurações → Usuários e acesso antes de trocar.`);
    }
    await switchProvider(c, p);
    await sql.unsafe('UPDATE saas.clinics SET plan_id=$2, plan_next_id=NULL, plan_next_at=NULL WHERE id=$1', [c.id, p.id]);
    return strip(p);
  }

  // ---------- migração de quem já assina: agenda, avisa e aplica na data ----------
  async function admins(clinic) { return withClinic(clinic, () => q.all("SELECT name, email FROM users WHERE role='admin' AND active=1 ORDER BY id")); }
  async function notice(c, p, at) {
    const data = new Date(at).toLocaleDateString('pt-BR', { timeZone: c.timezone || 'America/Sao_Paulo' });
    for (const a of await admins(c)) {
      try {
        await sendTemplate('mudanca_plano', { to: a.email, clinicId: c.id, ref: `plano:${p.id}:${new Date(at).toISOString().slice(0, 10)}|${a.email}`, url: `${APP_URL}/app#/configuracoes/assinatura`,
          vars: { nome: a.name, clinica: c.name, plano: p.name, valor: money(p.price), data } });
      } catch (e) { console.error('Aviso de mudança de plano', c.id, e.message); }
    }
  }
  const PAYING = "subscription_status IN ('active','past_due') AND (stripe_subscription_id IS NOT NULL OR mp_preapproval_id IS NOT NULL)";
  async function schedule({ fromPlan, clinicIds, toPlan, at }) {
    const p = await byId(toPlan);
    if (!p || !p.active) throw new HttpError(400, 'Escolha um plano ativo');
    const when = new Date(`${String(at || '').slice(0, 10)}T12:00:00-03:00`);
    if (Number.isNaN(when.getTime())) throw new HttpError(400, 'Data inválida');
    if (when.getTime() < Date.now() + (NOTICE_DAYS - 1) * 86400e3) throw new HttpError(400, `A mudança precisa ser avisada com pelo menos ${NOTICE_DAYS} dias de antecedência.`);
    let rows;
    if (clinicIds?.length) rows = await sql.unsafe(`SELECT * FROM saas.clinics WHERE ${PAYING} AND id = ANY($1::int[])`, [clinicIds.map(Number)]);
    else if (fromPlan === 'sem_plano') rows = await sql.unsafe(`SELECT * FROM saas.clinics WHERE ${PAYING} AND plan_id IS NULL AND manual_access IS NULL AND coalesce(currency,'BRL')='BRL'`);
    else rows = await sql.unsafe(`SELECT * FROM saas.clinics WHERE ${PAYING} AND plan_id=$1`, [Number(fromPlan)]);
    for (const c of rows) {
      await sql.unsafe('UPDATE saas.clinics SET plan_next_id=$2, plan_next_at=$3 WHERE id=$1', [c.id, p.id, when.toISOString()]);
      await notice(c, p, when);
    }
    return { scheduled: rows.length, plan: strip(p), at: when.toISOString() };
  }
  // chamado pelo cron diário: aplica as migrações vencidas
  async function applyDue(now = Date.now()) {
    const out = { aplicadas: 0, falhas: 0 };
    for (const c of await sql.unsafe('SELECT * FROM saas.clinics WHERE plan_next_id IS NOT NULL AND plan_next_at <= to_timestamp($1)', [now / 1000])) {
      const p = await byId(c.plan_next_id);
      try {
        if (!p) { await sql.unsafe('UPDATE saas.clinics SET plan_next_id=NULL, plan_next_at=NULL WHERE id=$1', [c.id]); continue; }
        if (['active', 'past_due'].includes(c.subscription_status)) await switchProvider(c, p);
        await sql.unsafe('UPDATE saas.clinics SET plan_id=$2, plan_next_id=NULL, plan_next_at=NULL WHERE id=$1', [c.id, p.id]);
        out.aplicadas++;
      } catch (e) { out.falhas++; console.error('Migração de plano', c.id, e.message); }
    }
    return out;
  }

  // o que a tela da assinatura precisa saber
  async function clinicView(c) {
    const list = await activeList();
    if (!list.length) return { plans: [], plan: null, plan_next: null };
    const cur = c.plan_id ? strip(await byId(c.plan_id)) : null;
    const next = c.plan_next_id ? strip(await byId(c.plan_next_id)) : null;
    return { plans: list, plan: cur, plan_next: next ? { ...next, at: c.plan_next_at } : null, features_all: FEATURES, pros: await prosCount(c).catch(() => null) };
  }

  // ---------- /admin → Planos ----------
  function registerAdmin(adminRoute, log) {
    const fields = (b, cur = {}) => {
      const name = String(b.name ?? cur.name ?? '').replace(/\s+/g, ' ').trim();
      if (!name || name.length > 40) throw new HttpError(400, 'Nome do plano: de 1 a 40 caracteres');
      const description = String(b.description ?? cur.description ?? '').trim().slice(0, 300);
      const price = round2(String(b.price ?? cur.price ?? '').replace(',', '.'));
      if (!Number.isFinite(price) || price < 1 || price > 100000) throw new HttpError(400, 'Preço mensal inválido');
      let maxPros = b.max_pros === undefined ? (cur.max_pros ?? null) : b.max_pros === null || b.max_pros === '' ? null : Number(b.max_pros);
      if (maxPros !== null && (!Number.isInteger(maxPros) || maxPros < 1 || maxPros > 1000)) throw new HttpError(400, 'Limite de profissionais: um número de 1 a 1000, ou em branco para sem limite');
      const features = (b.features ?? cur.features ?? []).filter((k) => FEATURES[k]);
      const sort = Number.isInteger(Number(b.sort ?? cur.sort)) ? Number(b.sort ?? cur.sort ?? 0) : 0;
      return { name, description, price, maxPros, features: [...new Set(features)].join(','), active: b.active === undefined ? (cur.active ?? true) : !!b.active, highlight: b.highlight === undefined ? !!cur.highlight : !!b.highlight, sort };
    };
    adminRoute('GET', '/api/admin/plans', async () => {
      const list = (await all(true)).map(strip);
      const used = Object.fromEntries((await sql.unsafe(`SELECT plan_id, COUNT(*)::int n FROM saas.clinics WHERE plan_id IS NOT NULL AND ${PAYING} GROUP BY plan_id`)).map((r) => [r.plan_id, r.n]));
      const legacy = (await sql.unsafe(`SELECT COUNT(*)::int n FROM saas.clinics WHERE ${PAYING} AND plan_id IS NULL AND manual_access IS NULL AND coalesce(currency,'BRL')='BRL'`))[0].n;
      const pending = await sql.unsafe('SELECT plan_next_id, plan_next_at::date d, COUNT(*)::int n FROM saas.clinics WHERE plan_next_id IS NOT NULL GROUP BY 1,2 ORDER BY 2');
      return { plans: list.map((p) => ({ ...p, subscribers: used[p.id] || 0 })), features: FEATURES, legacy_subscribers: legacy, notice_days: NOTICE_DAYS,
        pending: pending.map((r) => ({ plan_id: r.plan_next_id, at: r.d, clinics: r.n })) };
    });
    adminRoute('POST', '/api/admin/plans', async (ctx) => {
      const f = fields(ctx.body || {});
      const r = await sql.unsafe('INSERT INTO saas.plans(name, description, price, max_pros, features, active, highlight, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
        [f.name, f.description, f.price, f.maxPros, f.features, f.active, f.highlight, f.sort]);
      clear();
      await log(ctx, 'criou_plano', f.name, { preco: f.price, profissionais: f.maxPros, recursos: f.features });
      return strip(await byId(r[0].id));
    });
    adminRoute('PUT', '/api/admin/plans/:id', async (ctx) => {
      const cur = await byId(ctx.params.id);
      if (!cur) throw new HttpError(404, 'Plano não encontrado');
      const f = fields(ctx.body || {}, cur);
      await sql.unsafe('UPDATE saas.plans SET name=$2, description=$3, price=$4, max_pros=$5, features=$6, active=$7, highlight=$8, sort=$9 WHERE id=$1',
        [cur.id, f.name, f.description, f.price, f.maxPros, f.features, f.active, f.highlight, f.sort]);
      clear();
      await log(ctx, 'alterou_plano', f.name, { preco: f.price, profissionais: f.maxPros, recursos: f.features, ativo: f.active });
      return strip(await byId(cur.id));
    });
    adminRoute('DELETE', '/api/admin/plans/:id', async (ctx) => {
      const cur = await byId(ctx.params.id);
      if (!cur) throw new HttpError(404, 'Plano não encontrado');
      const inUse = (await sql.unsafe('SELECT 1 FROM saas.clinics WHERE plan_id=$1 OR plan_next_id=$1 LIMIT 1', [cur.id]))[0];
      if (inUse) throw new HttpError(400, 'Este plano tem ou já teve clínicas. Desative em vez de excluir.');
      await sql.unsafe('DELETE FROM saas.plans WHERE id=$1', [cur.id]);
      clear();
      await log(ctx, 'excluiu_plano', cur.name);
      return { ok: true };
    });
    // agenda a mudança de plano/preço para assinantes (sem plano, de um plano, ou clínicas escolhidas)
    adminRoute('POST', '/api/admin/plans/migrate', async (ctx) => {
      const b = ctx.body || {};
      const r = await schedule({ fromPlan: b.from, clinicIds: Array.isArray(b.clinic_ids) ? b.clinic_ids : null, toPlan: b.to, at: b.at });
      await log(ctx, 'agendou_mudanca_plano', r.plan.name, { de: b.from || 'clinicas escolhidas', clinicas: r.scheduled, data: r.at.slice(0, 10) });
      return r;
    });
    adminRoute('POST', '/api/admin/plans/cancel-migration', async (ctx) => {
      const ids = Array.isArray(ctx.body?.clinic_ids) ? ctx.body.clinic_ids.map(Number) : null;
      const r = ids ? await sql.unsafe('UPDATE saas.clinics SET plan_next_id=NULL, plan_next_at=NULL WHERE id = ANY($1::int[]) AND plan_next_id IS NOT NULL RETURNING id', [ids])
        : await sql.unsafe('UPDATE saas.clinics SET plan_next_id=NULL, plan_next_at=NULL WHERE plan_next_id=$1 RETURNING id', [Number(ctx.body?.plan_id)]);
      await log(ctx, 'cancelou_mudanca_plano', null, { clinicas: r.length });
      return { canceled: r.length };
    });
  }

  return { FEATURES, FEATURE_KEYS, PRO_ROLES, NOTICE_DAYS, featuresForPath, entitlements, has, guard, checkPros, stripePrice, changePlan, switchProvider,
    schedule, applyDue, clinicView, activeList, entryPlan, byId, enabled, registerAdmin, clear };
};
module.exports.FEATURES = FEATURES;
