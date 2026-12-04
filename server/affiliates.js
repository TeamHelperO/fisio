'use strict';
// Programa de afiliados ("Indique e ganhe").
// Cada clínica pode gerar um link de convite. Quem cria a conta por esse link fica ligado a ela (referred_by)
// e, no PRIMEIRO pagamento de assinatura dessa nova clínica, o afiliado ganha uma comissão:
// a taxa (%) definida no /admin — a padrão (AFFILIATE_PERCENT) ou uma própria do afiliado — sobre o valor pago.
// A comissão nasce "pendente" e o administrador marca como paga (ou cancela) depois de conferir.
const crypto = require('crypto');
const { currentSql } = require('./core');
const config = require('./config');

const CODE_RE = /^[a-z0-9]{6,12}$/;
const db = () => currentSql();

// taxa padrão do programa, em %; 0 = programa desligado
function defaultRate() {
  const v = Number(String(config.get('AFFILIATE_PERCENT') || '').replace(',', '.'));
  return Number.isFinite(v) && v > 0 && v <= 100 ? v : 0;
}
const programOn = () => defaultRate() > 0;
const effectiveRate = (aff) => (aff?.rate !== null && aff?.rate !== undefined ? Number(aff.rate) : defaultRate());
const round2 = (n) => Math.round(Number(n) * 100) / 100;

function newCode() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'; // sem letras e números parecidos (l/1, o/0)
  return Array.from(crypto.randomBytes(8), (b) => abc[b % abc.length]).join('');
}
async function byClinic(clinicId) { return (await db().unsafe('SELECT * FROM saas.affiliates WHERE clinic_id=$1', [clinicId]))[0] || null; }
async function byCode(code) {
  const c = String(code || '').trim().toLowerCase();
  if (!CODE_RE.test(c)) return null;
  return (await db().unsafe('SELECT * FROM saas.affiliates WHERE code=$1 AND active', [c]))[0] || null;
}
async function join(clinicId) {
  const cur = await byClinic(clinicId);
  if (cur) return cur;
  for (let i = 0; i < 5; i++) {
    const r = await db().unsafe('INSERT INTO saas.affiliates(clinic_id, code) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING *', [clinicId, newCode()]);
    if (r[0]) return r[0];
    const again = await byClinic(clinicId); if (again) return again;
  }
  throw new Error('Não foi possível gerar o código de convite');
}

// cadastro feito por um link de convite: liga a nova clínica ao afiliado (o próprio afiliado não conta)
async function attach(newClinicId, code) {
  if (!programOn()) return null;
  const aff = await byCode(code);
  if (!aff || aff.clinic_id === newClinicId) return null;
  await db().unsafe('UPDATE saas.clinics SET referred_by=$2, referral_code=$3 WHERE id=$1 AND referred_by IS NULL', [newClinicId, aff.clinic_id, aff.code]);
  return aff;
}

// primeiro pagamento de assinatura da clínica indicada: gera a comissão (uma vez por clínica indicada)
async function onFirstPayment(clinicId, paymentId, value) {
  const c = (await db().unsafe('SELECT id, name, referred_by FROM saas.clinics WHERE id=$1', [clinicId]))[0];
  if (!c?.referred_by) return null;
  const aff = await byClinic(c.referred_by);
  if (!aff || !aff.active) return null;
  const rate = effectiveRate(aff);
  if (!(rate > 0) || !(Number(value) > 0)) return null;
  const r = await db().unsafe(`INSERT INTO saas.affiliate_commissions(referred_clinic_id, referred_name, affiliate_clinic_id, payment_id, payment_value, rate, amount)
    VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (referred_clinic_id) DO NOTHING RETURNING *`,
  [clinicId, c.name, aff.clinic_id, paymentId, round2(value), rate, round2((Number(value) * rate) / 100)]);
  return r[0] || null;
}

// números do afiliado (para a tela dele e para o /admin)
async function stats(clinicIds) {
  const ids = [].concat(clinicIds);
  const out = Object.fromEntries(ids.map((id) => [id, { signups: 0, subscribed: 0, pending: 0, paid: 0 }]));
  if (!ids.length) return out;
  for (const r of await db().unsafe('SELECT referred_by id, COUNT(*)::int n FROM saas.clinics WHERE referred_by = ANY($1::int[]) GROUP BY referred_by', [ids])) out[r.id].signups = r.n;
  for (const r of await db().unsafe(`SELECT affiliate_clinic_id id, COUNT(*) FILTER (WHERE status<>'cancelada')::int n,
      COALESCE(SUM(amount) FILTER (WHERE status='pendente'),0)::float pending, COALESCE(SUM(amount) FILTER (WHERE status='paga'),0)::float paid
      FROM saas.affiliate_commissions WHERE affiliate_clinic_id = ANY($1::int[]) GROUP BY affiliate_clinic_id`, [ids])) {
    Object.assign(out[r.id], { subscribed: r.n, pending: round2(r.pending), paid: round2(r.paid) });
  }
  return out;
}

module.exports = { CODE_RE, defaultRate, programOn, effectiveRate, byClinic, byCode, join, attach, onFirstPayment, stats, round2 };
