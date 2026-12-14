'use strict';
// Primeiros passos (ativação): o caminho até o "momento uau" da clínica nova.
// 5 passos — paciente, agendamento, WhatsApp conectado, lembrete de teste no próprio celular e recibo.
// Com ACTIVATION passos feitos a conta conta como "ativada": a data fica em saas.clinics.activated_at
// (uma vez só) e o evento vai para o Meta (API de Conversões) com o mesmo id que o navegador usa no pixel.
const { q, als, withClinic, currentSql } = require('./core');
const { HttpError } = require('./http');

const STEPS = ['paciente', 'agenda', 'whatsapp', 'lembrete', 'recibo'];
const LABELS = {
  paciente: 'Cadastrar o primeiro paciente',
  agenda: 'Agendar um atendimento',
  whatsapp: 'Conectar o WhatsApp da clínica',
  lembrete: 'Receber um lembrete de teste no seu celular',
  recibo: 'Registrar um pagamento e emitir o recibo',
};
const ACTIVATION = 3;
const eventId = (clinicId) => `ativou-${clinicId}`;

module.exports = function onboarding({ route, metacapi, APP_URL }) {
  // situação atual (consulta o banco da clínica) e grava o resumo em saas.clinics
  async function refresh(clinic) {
    const read = async () => ({
      paciente: !!(await q.get('SELECT 1 x FROM patients LIMIT 1')),
      agenda: !!(await q.get('SELECT 1 x FROM appointments LIMIT 1')),
      recibo: !!(await q.get("SELECT 1 x FROM charges WHERE status='pago' LIMIT 1")),
      lembrete: !!(await q.get("SELECT 1 x FROM wa_reminders WHERE status='enviado' LIMIT 1")),
    });
    const st = als.getStore();
    const r = st?.clinic?.id === clinic.id ? await read() : await withClinic(clinic, read);
    const db = currentSql();
    const row = (await db.unsafe(`SELECT c.wa_test_at, c.activated_at, c.onboarding_hidden_at, w.connected_at
      FROM saas.clinics c LEFT JOIN saas.clinic_whatsapp w ON w.clinic_id=c.id WHERE c.id=$1`, [clinic.id]))[0] || {};
    const done = { ...r, whatsapp: !!row.connected_at, lembrete: r.lembrete || !!row.wa_test_at };
    const list = STEPS.filter((k) => done[k]);
    let activatedAt = row.activated_at || null; let justActivated = false;
    if (list.length >= ACTIVATION && !activatedAt) {
      const up = await db.unsafe('UPDATE saas.clinics SET activated_at=now() WHERE id=$1 AND activated_at IS NULL RETURNING activated_at', [clinic.id]);
      if (up[0]) { activatedAt = up[0].activated_at; justActivated = true; }
    }
    await db.unsafe('UPDATE saas.clinics SET onboarding_steps=$2, onboarding_at=now() WHERE id=$1', [clinic.id, list.join(',')]);
    if (justActivated) sendActivation(clinic).catch((e) => console.error('Meta: ativação não enviada', clinic.id, e.message));
    return { done, count: list.length, activated_at: activatedAt, just_activated: justActivated, hidden: !!row.onboarding_hidden_at };
  }
  const nextStep = (done) => STEPS.find((k) => !done[k]) || null;

  async function sendActivation(clinic) {
    if (!metacapi.enabled()) return;
    const c = (await currentSql().unsafe('SELECT * FROM saas.clinics WHERE id=$1', [clinic.id]))[0];
    if (!c) return;
    let phone = null;
    try { await withClinic(c, async () => { phone = (await q.get("SELECT value FROM settings WHERE key='phone'"))?.value || null; }); } catch { /* sem telefone */ }
    const r = await metacapi.sendEvent({ name: metacapi.ACTIVATION_EVENT, eventId: eventId(c.id), email: c.owner_email, phone, clinicId: c.id,
      fbp: c.meta_fbp, fbc: c.meta_fbc, ua: c.meta_ua, ip: c.meta_ip, sourceUrl: `${APP_URL}/app`, custom: { content_name: 'primeiros-passos' } });
    if (!r.ok) console.error('Meta (API de Conversões): ativação não enviada', c.id, r.error);
  }

  // o checklist aparece só para o administrador da clínica (os passos incluem WhatsApp e cobrança)
  route('GET', '/api/onboarding', async (ctx) => {
    if (ctx.user.role !== 'admin') return { show: false };
    const p = await refresh(ctx.clinic);
    return {
      show: !p.hidden && p.count < STEPS.length,
      steps: STEPS.map((k) => ({ key: k, label: LABELS[k], done: !!p.done[k] })),
      done: p.count, total: STEPS.length, activation: ACTIVATION, next: nextStep(p.done),
      activated: !!p.activated_at, just_activated: p.just_activated, event_id: eventId(ctx.clinic.id),
    };
  });
  route('PUT', '/api/onboarding', async (ctx) => {
    if (ctx.user.role !== 'admin') throw new HttpError(403, 'Apenas o administrador da clínica pode alterar isto.');
    const hide = !!ctx.body?.hidden;
    await currentSql().unsafe('UPDATE saas.clinics SET onboarding_hidden_at=$2 WHERE id=$1', [ctx.clinic.id, hide ? new Date().toISOString() : null]);
    return { hidden: hide };
  });

  return { refresh, nextStep, STEPS, LABELS, ACTIVATION };
};
