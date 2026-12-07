'use strict';
// E-mails automáticos do ciclo do cliente: boas-vindas, fim do teste grátis e eventos de pagamento.
// daily() roda no cron diário; onStatusChange() é chamado quando um webhook muda a assinatura.
// Cada e-mail tem uma "ref" única por clínica + destinatário, então nunca é enviado duas vezes.
const { sql, q, als, withClinic, getClinic, signToken } = require('./core');
const templates = require('./emailTemplates');
const { sendTemplate } = require('./notify');
const coupons = require('./coupons');

module.exports = function lifecycle({ clinicAccess, APP_URL }) {
  const day = 86400e3;
  // clínicas em inglês: datas e valores no formato delas (dd/mm/aaaa no en-GB; moeda da clínica)
  const loc = (c) => (c && c.lang === 'en' ? 'en-GB' : 'pt-BR');
  const fmtDate = (d, tz, c) => (d ? new Date(d).toLocaleDateString(loc(c), { timeZone: tz || 'America/Sao_Paulo' }) : '—');
  const ymd = (d) => new Date(d).toISOString().slice(0, 10);
  const PAID = ['active', 'trialing', 'past_due'];

  // administradores ativos da clínica (recebem os e-mails de conta e cobrança)
  async function admins(clinic) {
    const read = () => q.all("SELECT name, email FROM users WHERE role='admin' AND active=1 ORDER BY id");
    const st = als.getStore();
    return st?.clinic?.id === clinic.id ? read() : withClinic(clinic, read);
  }
  async function notify(clinic, key, ref, vars, path) {
    let sent = 0; let failed = 0;
    for (const a of await admins(clinic)) {
      try {
        const r = await sendTemplate(key, { to: a.email, clinicId: clinic.id, ref: `${ref}|${a.email}`, url: `${APP_URL}/app#/${path}`,
          vars: { nome: a.name, clinica: clinic.name, ...vars } });
        if (r.sent) sent++;
      } catch (e) { failed++; console.error(`E-mail "${key}" para a clínica ${clinic.id} falhou:`, e.message); }
    }
    return { sent, failed };
  }

  // ---------- Jornada do cliente (dicas, lembretes e opinião) ----------
  // Ativação no teste grátis, retenção dos assinantes e recuperação de quem não assinou.
  // Regras: no máximo 1 e-mail da jornada por clínica a cada ~20 h; cada etapa só sai uma vez (ref);
  // a etapa é pulada se o cliente já fez a ação; quem pediu para sair das dicas não recebe.
  const money = (v, c) => Number(v || 0).toLocaleString(loc(c), { style: 'currency', currency: (c && c.currency) || 'BRL' });
  const localYmd = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  async function usage(clinic, month) {
    return withClinic(clinic, async () => {
      const one = async (s, ...a) => Number((await q.get(s, ...a))?.n || 0);
      const out = {
        patients: await one('SELECT COUNT(*)::int n FROM patients'),
        appts: await one('SELECT COUNT(*)::int n FROM appointments'),
        records: await one('SELECT COUNT(*)::int n FROM records WHERE deleted_at IS NULL'),
      };
      if (month) {
        const like = `${month}%`;
        out.month = {
          atendimentos: await one("SELECT COUNT(*)::int n FROM appointments WHERE status='realizado' AND start LIKE ?", like),
          pacientes_novos: await one('SELECT COUNT(*)::int n FROM patients WHERE created_at LIKE ?', like),
          evolucoes: await one("SELECT COUNT(*)::int n FROM records WHERE type='evolucao' AND deleted_at IS NULL AND record_date LIKE ?", like),
          recebido: Number((await q.get("SELECT COALESCE(SUM(amount),0) n FROM charges WHERE status='pago' AND paid_at LIKE ?", like))?.n || 0),
        };
      }
      return out;
    });
  }
  async function journeyNotify(clinic, key, ref, vars, path) {
    if (!(await templates.isEnabled(key))) return { sent: 0, failed: 0, off: true };
    let sent = 0; let failed = 0;
    const out = new Set((await sql.unsafe("SELECT email FROM saas.email_optouts WHERE kind='dicas'")).map((r) => r.email));
    for (const a of await admins(clinic)) {
      const email = String(a.email).toLowerCase();
      if (out.has(email)) continue;
      try {
        const r = await sendTemplate(key, { to: a.email, clinicId: clinic.id, ref: `${ref}|${a.email}`, url: `${APP_URL}/app#/${path}`,
          vars: { nome: a.name, clinica: clinic.name, ...vars },
          footer: { text: 'Não quer receber dicas e lembretes da Fision', url: `${APP_URL}/api/dicas/sair?e=${encodeURIComponent(email)}&t=${signToken('dicas', email)}` } });
        if (r.sent) sent++;
      } catch (e) { failed++; console.error(`E-mail "${key}" para a clínica ${clinic.id} falhou:`, e.message); }
    }
    return { sent, failed };
  }
  async function journey(c, a, now, count) {
    const recent = (await sql.unsafe("SELECT 1 FROM saas.email_log WHERE clinic_id=$1 AND template LIKE 'jornada_%' AND status='enviado' AND created_at > to_timestamp($2) - interval '20 hours' AND created_at <= to_timestamp($2) LIMIT 1", [c.id, now / 1000]))[0];
    if (recent) return;
    const done = new Set((await sql.unsafe("SELECT DISTINCT split_part(ref, '|', 1) r FROM saas.email_log WHERE clinic_id=$1 AND template LIKE 'jornada_%' AND status='enviado'", [c.id])).map((r) => r.r));
    const ageDays = (now - new Date(c.created_at).getTime()) / day;
    const trialEnd = new Date(c.trial_ends_at).getTime();
    const paying = PAID.includes(c.subscription_status);
    const steps = []; // [chave, ref, condição, variáveis, caminho]
    if (!paying && !c.subscription_status && trialEnd > now) {
      // fase 1 — ativação durante o teste grátis
      const u = await usage(c);
      // 6º dia: convite para dar opinião em troca do cupom (substitui o "Como está sendo?" enquanto o cupom estiver ativo)
      const offer = coupons.offerEligible(c, now) && !c.feedback_offer_at ? await coupons.offerCoupon() : null;
      if (offer) {
        const desconto = c.lang === 'en'
          ? `${offer.percent}% off ${offer.months === 0 ? 'every month' : offer.months === 1 ? 'your first month' : `your first ${offer.months} months`}`
          : `${offer.percent}% de desconto ${coupons.monthsLabel(offer.months)}`;
        steps.push(['jornada_cupom_opiniao', 'j:cupom', true, { desconto }, 'sugestoes?oferta=1']);
      }
      steps.push(
        ['jornada_primeiro_paciente', 'j:paciente', ageDays >= 1 && u.patients === 0, {}, 'pacientes/novo'],
        ['jornada_agenda', 'j:agenda', ageDays >= 2 && u.appts === 0, {}, 'agenda'],
        ['jornada_evolucao', 'j:evolucao', ageDays >= 3 && u.records === 0, {}, 'evolucoes'],
        ['jornada_parabens', 'j:parabens', ageDays >= 4 && u.patients > 0 && u.appts > 0 && u.records > 0, {}, 'dashboard'],
        ['jornada_opiniao', 'j:opiniao', ageDays >= 5 && !offer && !done.has('j:cupom'), {}, 'opiniao?tipo=teste&nota=']);
    } else if (paying) {
      // fase 2 — assinantes: resumo do mês, sentimos sua falta e nota de 0 a 10
      const today = localYmd(new Date(now), c.timezone);
      const [y, m, d] = today.split('-').map(Number);
      const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
      const firstPay = (await sql.unsafe('SELECT MIN(paid_at) t FROM saas.subscription_payments WHERE clinic_id=$1', [c.id]))[0]?.t;
      const lastSeen = c.last_seen_at ? new Date(c.last_seen_at).getTime() : null;
      if (d <= 3 && firstPay && new Date(firstPay).getTime() < now - 20 * day) {
        const u = await usage(c, prev);
        const mm = u.month;
        const nomeMes = new Date(Date.UTC(Number(prev.slice(0, 4)), Number(prev.slice(5)) - 1, 15)).toLocaleDateString(loc(c), { month: 'long', year: 'numeric', timeZone: 'UTC' });
        steps.push(['jornada_resumo_mensal', `j:resumo:${prev}`, mm.atendimentos + mm.pacientes_novos + mm.evolucoes > 0 || mm.recebido > 0,
          { mes: nomeMes, atendimentos: String(mm.atendimentos), pacientes_novos: String(mm.pacientes_novos), evolucoes: String(mm.evolucoes), recebido: money(mm.recebido, c) }, 'relatorios']);
      }
      if (lastSeen && now - lastSeen >= 7 * day) {
        steps.push(['jornada_inativo', `j:inativo:${ymd(lastSeen)}`, true, { dias: String(Math.floor((now - lastSeen) / day)) }, 'dashboard']);
      }
      steps.push(['jornada_nps', 'j:nps', !!firstPay && now - new Date(firstPay).getTime() >= 30 * day, {}, 'opiniao?tipo=nps&nota=']);
    } else if (!paying && !c.subscription_status && a.reason === 'trial_ended') {
      // fase 3 — não assinou depois do teste
      const after = (now - trialEnd) / day;
      steps.push(
        ['jornada_recuperar_1', 'j:rec1', after >= 3 && after < 10, {}, 'configuracoes/assinatura'],
        ['jornada_recuperar_2', 'j:rec2', after >= 10 && after < 30, {}, 'opiniao?tipo=perdido&nota='],
        ['jornada_recuperar_3', 'j:rec3', after >= 30 && after < 60, {}, 'configuracoes/assinatura']);
    }
    for (const [key, ref, cond, vars, path] of steps) {
      if (!cond || done.has(ref)) continue;
      const r = await journeyNotify(c, key, ref, vars, path);
      count(key, r);
      if (r.sent || r.failed) return; // um por vez
    }
  }

  // ---------- Rotina diária ----------
  async function daily(now = Date.now()) {
    const out = { clinicas: 0, enviados: 0, falhas: 0, por_modelo: {} };
    const count = (key, r) => { out.enviados += r.sent; out.falhas += r.failed; if (r.sent) out.por_modelo[key] = (out.por_modelo[key] || 0) + r.sent; };
    for (const c of await sql.unsafe('SELECT * FROM saas.clinics ORDER BY id')) {
      out.clinicas++;
      if (c.manual_access) continue; // acesso definido à mão pela plataforma: sem e-mails automáticos de teste/cobrança
      const created = new Date(c.created_at).getTime();
      const trialEnd = new Date(c.trial_ends_at).getTime();
      const a = clinicAccess(c, now);
      const paying = PAID.includes(c.subscription_status);
      const tz = c.timezone;
      // boas-vindas: 1 hora depois do cadastro (dá tempo do e-mail de confirmação chegar antes), só para cadastros recentes
      if (now - created >= 3600e3 && now - created < 3 * day) {
        count('boas_vindas', await notify(c, 'boas_vindas', 'boas-vindas', { dias: String(a.trial_days_left), data_fim: fmtDate(c.trial_ends_at, tz, c) }, 'dashboard'));
      }
      if (!paying && !c.subscription_status) {
        if (trialEnd > now) {
          const left = Math.ceil((trialEnd - now) / day);
          if (left === 3) count('trial_3_dias', await notify(c, 'trial_3_dias', `trial3:${ymd(trialEnd)}`, { dias: '3', data_fim: fmtDate(c.trial_ends_at, tz, c) }, 'configuracoes/assinatura'));
          if (left === 1) count('trial_ultimo_dia', await notify(c, 'trial_ultimo_dia', `trial1:${ymd(trialEnd)}`, { data_fim: fmtDate(c.trial_ends_at, tz, c) }, 'configuracoes/assinatura'));
        } else if (now - trialEnd < 3 * day) {
          count('trial_terminou', await notify(c, 'trial_terminou', `trialfim:${ymd(trialEnd)}`, { data_fim: fmtDate(c.trial_ends_at, tz, c) }, 'configuracoes/assinatura'));
        }
      }
      try { await journey(c, a, now, count); } catch (e) { console.error('Jornada de e-mails, clínica', c.id, e.message); }
      // garantia: se um aviso de pagamento recusado não saiu pelo webhook, sai aqui (uma vez por período)
      if (c.subscription_status === 'past_due') {
        count('pagamento_recusado', await notify(c, 'pagamento_recusado', `past_due:${c.current_period_end ? ymd(c.current_period_end) : '-'}`, {}, 'configuracoes/assinatura'));
      }
    }
    return out;
  }

  // ---------- Mudanças na assinatura (chamado depois dos webhooks do Stripe e do Mercado Pago) ----------
  async function onStatusChange(clinicId, before, after) {
    try {
      if (!before || !after) return;
      const c = await getClinic(clinicId);
      if (!c || c.manual_access) return;
      const tz = c.timezone;
      const subRef = c.stripe_subscription_id || c.mp_preapproval_id || '-';
      if (after.subscription_status === 'active' && !PAID.includes(before.subscription_status)) {
        await notify(c, 'assinatura_confirmada', `ativa:${subRef}`, { proxima_cobranca: fmtDate(after.current_period_end, tz, c) }, 'dashboard');
      }
      if (after.subscription_status === 'past_due' && before.subscription_status !== 'past_due') {
        await notify(c, 'pagamento_recusado', `past_due:${after.current_period_end ? ymd(after.current_period_end) : '-'}`, {}, 'configuracoes/assinatura');
      }
      const cancelled = (s) => s.subscription_status === 'canceled' || (s.cancel_at_period_end && PAID.includes(s.subscription_status));
      if (cancelled(after) && !cancelled(before)) {
        await notify(c, 'assinatura_cancelada', `cancel:${subRef}:${after.current_period_end ? ymd(after.current_period_end) : '-'}`,
          { acesso_ate: fmtDate(after.current_period_end, tz, c) }, 'configuracoes/assinatura');
      }
    } catch (e) { console.error('E-mails de assinatura:', e.message); }
  }

  return { daily, onStatusChange };
};
