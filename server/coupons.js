'use strict';
// Cupons de desconto na assinatura da Fision.
//  - cupons "livres": a clínica digita o código em Configurações → Assinatura;
//  - cupom "opinião" (kind='opiniao'): a partir do 6º dia do teste grátis a clínica é convidada a dar a opinião dela
//    sobre o sistema (Sugestões); ao responder, o cupom é liberado e aplicado sozinho na assinatura.
// O desconto vale nas primeiras `months` mensalidades (0 = em todas).
//  - Stripe: cupom equivalente criado no Stripe (o próprio Stripe aplica nas mensalidades certas);
//  - Mercado Pago: a assinatura nasce com o valor com desconto e volta ao preço cheio depois das mensalidades com desconto.
const { currentSql } = require('./core');
const { HttpError } = require('./http');

const DAY = 86400e3;
const OFFER_FROM_DAY = 6; // o convite aparece no 6º dia de conta (5 dias depois do cadastro)
const PAID = ['active', 'trialing', 'past_due'];
const db = () => currentSql();

const normCode = (v) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');
const CODE_RE = /^[A-Z0-9_-]{3,30}$/;
const discounted = (price, percent) => Math.max(0.01, Math.round(Number(price) * (100 - percent)) / 100);
const monthsLabel = (m) => (m === 0 ? 'em todas as mensalidades' : m === 1 ? 'na primeira mensalidade' : `nas ${m} primeiras mensalidades`);

async function uses(id) { return (await db().unsafe('SELECT COUNT(*)::int n FROM saas.coupon_redemptions WHERE coupon_id=$1', [id]))[0].n; }
// motivo pelo qual o cupom não pode ser usado agora (null = pode)
async function blocked(cp, clinicId) {
  if (!cp || !cp.active) return 'Cupom inválido ou desativado';
  if (cp.expires_at && new Date(`${String(cp.expires_at instanceof Date ? cp.expires_at.toISOString() : cp.expires_at).slice(0, 10)}T23:59:59-03:00`).getTime() < Date.now()) return 'Este cupom expirou';
  if (cp.max_uses && (await uses(cp.id)) >= cp.max_uses) return 'Este cupom já atingiu o limite de usos';
  if (clinicId && (await db().unsafe('SELECT 1 FROM saas.coupon_redemptions WHERE coupon_id=$1 AND clinic_id=$2', [cp.id, clinicId]))[0]) return 'Sua clínica já usou este cupom';
  return null;
}
// cupom da opinião em vigor (o mais recente ativo)
async function offerCoupon() {
  const cp = (await db().unsafe("SELECT * FROM saas.coupons WHERE kind='opiniao' AND active ORDER BY id DESC LIMIT 1"))[0];
  return cp && !(await blocked(cp)) ? cp : null;
}
// a clínica pode receber o convite? (nunca pagou, sem acesso manual, a partir do 6º dia)
function offerEligible(c, now = Date.now()) {
  if (!c || c.manual_access || c.last_payment_id || PAID.includes(c.subscription_status)) return false;
  return now - new Date(c.created_at).getTime() >= (OFFER_FROM_DAY - 1) * DAY;
}

const view = (cp) => cp && ({ code: cp.code, percent: cp.percent, months: cp.months, kind: cp.kind, label: `${cp.percent}% de desconto ${monthsLabel(cp.months)}` });

// o que a tela da clínica precisa saber (cupom escolhido e convite da opinião)
async function clinicView(c) {
  let coupon = null;
  if (c.coupon_id && !PAID.includes(c.subscription_status)) {
    const cp = (await db().unsafe('SELECT * FROM saas.coupons WHERE id=$1', [c.coupon_id]))[0];
    if (cp && !(await blocked(cp, c.id))) coupon = view(cp);
  }
  let offer = null;
  if (offerEligible(c)) {
    const cp = await offerCoupon();
    if (cp) offer = { percent: cp.percent, months: cp.months, label: `${cp.percent}% de desconto ${monthsLabel(cp.months)}`, done: !!c.feedback_offer_at };
  }
  return { coupon, feedback_offer: offer };
}

// cupom válido para a assinatura que vai ser criada agora (some da clínica se deixou de valer)
async function forCheckout(c) {
  if (!c.coupon_id) return null;
  const cp = (await db().unsafe('SELECT * FROM saas.coupons WHERE id=$1', [c.coupon_id]))[0];
  if (cp && !(await blocked(cp, c.id))) return cp;
  await db().unsafe('UPDATE saas.clinics SET coupon_id=NULL WHERE id=$1', [c.id]);
  return null;
}

// a clínica digitou um código
async function apply(c, code) {
  if (PAID.includes(c.subscription_status)) throw new HttpError(400, 'A clínica já tem uma assinatura. O cupom vale para novas assinaturas.');
  const k = normCode(code);
  if (!k) throw new HttpError(400, 'Digite o código do cupom');
  const cp = CODE_RE.test(k) ? (await db().unsafe('SELECT * FROM saas.coupons WHERE code=$1', [k]))[0] : null;
  if (!cp) throw new HttpError(400, 'Cupom não encontrado. Confira o código.');
  const why = await blocked(cp, c.id);
  if (why) throw new HttpError(400, why);
  if (cp.kind === 'opiniao' && !c.feedback_offer_at) throw new HttpError(400, 'Este cupom é liberado quando você responde a pesquisa de opinião, em "Sugestões".');
  await db().unsafe('UPDATE saas.clinics SET coupon_id=$2 WHERE id=$1', [c.id, cp.id]);
  return view(cp);
}
const remove = (c) => db().unsafe('UPDATE saas.clinics SET coupon_id=NULL WHERE id=$1', [c.id]);

// resposta da pesquisa: libera o cupom da opinião (se a clínica ainda tem direito) e aplica se for melhor que o atual
async function grantOffer(c) {
  if (!offerEligible(c) || c.feedback_offer_at) return null;
  const cp = await offerCoupon();
  if (!cp || (await blocked(cp, c.id))) return null;
  const cur = c.coupon_id ? (await db().unsafe('SELECT percent FROM saas.coupons WHERE id=$1', [c.coupon_id]))[0] : null;
  await db().unsafe('UPDATE saas.clinics SET feedback_offer_at=now(), coupon_id=CASE WHEN $3 THEN $2 ELSE coupon_id END WHERE id=$1',
    [c.id, cp.id, !cur || cur.percent <= cp.percent]);
  return view(cp);
}

// pagamento da assinatura confirmado: registra o uso do cupom e, no Mercado Pago, volta ao preço cheio na hora certa
async function onPaid(clinicId, paymentId, provider, mp) {
  const c = (await db().unsafe('SELECT id, coupon_id, mp_coupon_left, mp_preapproval_id FROM saas.clinics WHERE id=$1', [clinicId]))[0];
  if (!c) return;
  if (c.coupon_id) {
    await db().unsafe('INSERT INTO saas.coupon_redemptions(coupon_id, clinic_id, provider, payment_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [c.coupon_id, clinicId, provider, paymentId]);
    await db().unsafe('UPDATE saas.clinics SET coupon_id=NULL WHERE id=$1', [clinicId]);
  }
  if (provider !== 'mercadopago' || c.mp_coupon_left === null || c.mp_coupon_left === undefined || !c.mp_preapproval_id || !mp) return;
  const left = Number(c.mp_coupon_left) - 1;
  if (left > 0) { await db().unsafe('UPDATE saas.clinics SET mp_coupon_left=$2 WHERE id=$1', [clinicId, left]); return; }
  try {
    const planPrice = (await db().unsafe('SELECT p.price FROM saas.plans p JOIN saas.clinics c ON c.plan_id=p.id WHERE c.id=$1', [clinicId]))[0]?.price; // preço cheio do plano da clínica
    await mp.request('PUT', `/preapproval/${encodeURIComponent(c.mp_preapproval_id)}`, { auto_recurring: { transaction_amount: planPrice ? Number(planPrice) : mp.price() } });
    await db().unsafe('UPDATE saas.clinics SET mp_coupon_left=NULL WHERE id=$1', [clinicId]);
  } catch (e) {
    // tenta de novo no próximo pagamento; o erro fica no log para a equipe corrigir à mão no Mercado Pago
    console.error('Cupom: não foi possível voltar a assinatura ao preço cheio no Mercado Pago', clinicId, e.message);
    await db().unsafe('UPDATE saas.clinics SET mp_coupon_left=0 WHERE id=$1', [clinicId]);
  }
}

// ---------- Área administrativa ----------
function readInput(b, { partial = false } = {}) {
  const out = {};
  const int = (v, label, min, max) => {
    const n = Number(String(v ?? '').trim().replace(',', '.'));
    if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, label);
    return n;
  };
  if (!partial || b.code !== undefined) {
    out.code = normCode(b.code);
    if (!CODE_RE.test(out.code)) throw new HttpError(400, 'O código deve ter de 3 a 30 letras, números, - ou _ (sem espaços)');
  }
  if (!partial || b.percent !== undefined) out.percent = int(b.percent, 'O desconto deve ser um número inteiro de 1 a 100 (%)', 1, 100);
  if (!partial || b.months !== undefined) out.months = int(b.months ?? 1, 'Mensalidades com desconto: de 0 (todas) a 36', 0, 36);
  if (!partial || b.max_uses !== undefined) out.max_uses = b.max_uses === '' || b.max_uses === null || b.max_uses === undefined ? null : int(b.max_uses, 'Limite de usos: número inteiro a partir de 1', 1, 1e6);
  if (!partial || b.expires_at !== undefined) {
    const d = String(b.expires_at ?? '').trim();
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new HttpError(400, 'Validade inválida');
    out.expires_at = d || null;
  }
  if (!partial || b.note !== undefined) out.note = String(b.note ?? '').trim().slice(0, 200) || null;
  if (!partial || b.kind !== undefined) out.kind = b.kind === 'opiniao' ? 'opiniao' : 'livre';
  if (b.active !== undefined) out.active = !!b.active;
  return out;
}

function registerAdmin({ adminRoute, log }) {
  adminRoute('GET', '/api/admin/coupons', async () => {
    const rows = await db().unsafe(`SELECT k.*, (SELECT COUNT(*)::int FROM saas.coupon_redemptions r WHERE r.coupon_id=k.id) uses,
        (SELECT COUNT(*)::int FROM saas.clinics c WHERE c.coupon_id=k.id) pending
      FROM saas.coupons k ORDER BY k.active DESC, k.id DESC`);
    const st = (await db().unsafe(`SELECT
        (SELECT COUNT(*)::int FROM saas.clinics WHERE feedback_offer_at IS NOT NULL) answered,
        (SELECT COUNT(*)::int FROM saas.clinics c WHERE feedback_offer_at IS NOT NULL AND EXISTS (SELECT 1 FROM saas.coupon_redemptions r JOIN saas.coupons k ON k.id=r.coupon_id WHERE r.clinic_id=c.id AND k.kind='opiniao')) converted,
        (SELECT COUNT(*)::int FROM saas.feedback WHERE kind IN ('sugestao','oferta')) suggestions`))[0];
    return {
      offer_from_day: OFFER_FROM_DAY, stats: st,
      coupons: rows.map((k) => ({ id: k.id, code: k.code, percent: k.percent, months: k.months, max_uses: k.max_uses,
        expires_at: k.expires_at ? (k.expires_at instanceof Date ? k.expires_at.toISOString() : String(k.expires_at)).slice(0, 10) : null,
        active: k.active, kind: k.kind, note: k.note, uses: k.uses, pending: k.pending, created_at: k.created_at, label: `${k.percent}% ${monthsLabel(k.months)}` })),
    };
  });
  adminRoute('POST', '/api/admin/coupons', async (ctx) => {
    const v = readInput(ctx.body || {});
    if ((await db().unsafe('SELECT 1 FROM saas.coupons WHERE code=$1', [v.code]))[0]) throw new HttpError(400, 'Já existe um cupom com esse código');
    const [k] = await db().unsafe(`INSERT INTO saas.coupons(code, percent, months, max_uses, expires_at, note, kind, active, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [v.code, v.percent, v.months, v.max_uses, v.expires_at, v.note, v.kind, v.active ?? true, ctx.admin.email]);
    if (v.kind === 'opiniao' && (v.active ?? true)) await db().unsafe("UPDATE saas.coupons SET active=false WHERE kind='opiniao' AND id<>$1", [k.id]);
    await log(ctx, 'criou_cupom', v.code, { desconto: `${v.percent}%`, mensalidades: v.months, tipo: v.kind });
    return { id: k.id };
  });
  adminRoute('PUT', '/api/admin/coupons/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const cur = Number.isInteger(id) ? (await db().unsafe('SELECT * FROM saas.coupons WHERE id=$1', [id]))[0] : null;
    if (!cur) throw new HttpError(404, 'Cupom não encontrado');
    const v = readInput(ctx.body || {}, { partial: true });
    delete v.code; // o código não muda (quem já recebeu o cupom continua com ele)
    const keys = Object.keys(v);
    if (!keys.length) return { ok: true };
    await db().unsafe(`UPDATE saas.coupons SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1`, [id, ...keys.map((k) => v[k])]);
    const kind = v.kind || cur.kind; const active = v.active ?? cur.active;
    if (kind === 'opiniao' && active) await db().unsafe("UPDATE saas.coupons SET active=false WHERE kind='opiniao' AND id<>$1", [id]);
    await log(ctx, 'alterou_cupom', cur.code, v);
    return { ok: true };
  });
  adminRoute('DELETE', '/api/admin/coupons/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const cur = Number.isInteger(id) ? (await db().unsafe('SELECT * FROM saas.coupons WHERE id=$1', [id]))[0] : null;
    if (!cur) throw new HttpError(404, 'Cupom não encontrado');
    if (await uses(id)) throw new HttpError(400, 'Este cupom já foi usado em assinaturas. Desative em vez de excluir, para manter o histórico.');
    await db().unsafe('DELETE FROM saas.coupons WHERE id=$1', [id]);
    await log(ctx, 'excluiu_cupom', cur.code);
    return { ok: true };
  });
}

module.exports = { OFFER_FROM_DAY, normCode, discounted, monthsLabel, offerCoupon, offerEligible, clinicView, forCheckout, apply, remove, grantOffer, onPaid, registerAdmin };
