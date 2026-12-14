'use strict';
// API de Conversões do Meta: envia o Purchase de cada pagamento de assinatura confirmado pelo servidor
// (webhooks do Stripe e do Mercado Pago, renovações incluídas). O mesmo id do pagamento vai como event_id
// aqui e como eventID no Purchase do navegador, para o Meta não contar duas vezes.
// O token fica só na variável de ambiente META_CAPI_TOKEN; o pixel é o META_PIXEL_ID do painel.
const crypto = require('crypto');
const config = require('./config');

const GRAPH = () => (process.env.META_GRAPH_BASE || 'https://graph.facebook.com').replace(/\/+$/, '');
const VERSION = 'v21.0';
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

// normalização exigida pelo Meta antes do hash
function normEmail(e) {
  const v = String(e || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}
function normPhone(p) {
  const raw = String(p || '').trim();
  if (raw.startsWith('+')) {
    const all = raw.replace(/\D/g, '');
    if (all.startsWith('55')) return all.length === 12 || all.length === 13 ? all : null; // Brasil: DDD + 8 ou 9 dígitos
    return all.length >= 8 && all.length <= 15 ? all : null; // padrão internacional (E.164)
  }
  let d = raw.replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`; // DDD + número → com o código do Brasil
  return d.length >= 12 && d.length <= 13 ? d : null;
}
// cookies _fbp / _fbc do pixel (formato fb.<sub>.<tempo>.<valor>)
const FB_COOKIE = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_.-]{1,200}$/;
function browserIds(cookies, headers, ip) {
  const fbp = FB_COOKIE.test(cookies?._fbp || '') ? cookies._fbp : null;
  const fbc = FB_COOKIE.test(cookies?._fbc || '') ? cookies._fbc : null;
  const ua = String(headers?.['user-agent'] || '').slice(0, 400) || null;
  return { fbp, fbc, ua, ip: ip || null };
}

function pixelId() { const id = config.get('META_PIXEL_ID'); return /^\d{10,20}$/.test(id) ? id : null; }
function enabled() { return !!(process.env.META_CAPI_TOKEN && pixelId()); }

// Evento de conversão pelo servidor (Purchase, ativação…). Nunca lança erro: devolve { ok, error }.
// O event_id é o mesmo que o navegador manda como eventID, para o Meta contar uma vez só.
const ACTIVATION_EVENT = 'AtivouConta'; // evento personalizado: conta com os primeiros passos feitos
// nome no formato do Meta: minúsculas, sem acentos, pontuação nem espaços
function normName(v) {
  const s = String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
  return s || null;
}
// identificador da conta (o mesmo em todos os eventos da clínica): ajuda o Meta a ligar cadastro, ativação e pagamento
const externalId = (clinicId) => (clinicId ? `fision-${clinicId}` : null);
async function sendEvent({ name, eventId, email, phone, fullName, clinicId, fbp, fbc, ua, ip, eventTime, sourceUrl, custom }) {
  if (!enabled()) return { ok: false, error: 'não configurado' };
  const user = {};
  const em = normEmail(email); if (em) user.em = [sha256(em)];
  const ph = normPhone(phone); if (ph) user.ph = [sha256(ph)];
  if (ph && ph.startsWith('55')) user.country = [sha256('br')];
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  const fn = normName(parts[0]); if (fn) user.fn = [sha256(fn)];
  const ln = parts.length > 1 ? normName(parts[parts.length - 1]) : null; if (ln) user.ln = [sha256(ln)];
  const xid = externalId(clinicId); if (xid) user.external_id = [sha256(xid)];
  if (fbp) user.fbp = fbp;
  if (fbc) user.fbc = fbc;
  if (ua) user.client_user_agent = ua;
  if (ip) user.client_ip_address = ip;
  const body = {
    data: [{
      event_name: name,
      event_time: Math.floor((eventTime || Date.now()) / 1000),
      event_id: String(eventId),
      action_source: 'website',
      ...(sourceUrl ? { event_source_url: sourceUrl } : {}),
      user_data: user,
      ...(custom ? { custom_data: custom } : {}),
    }],
    access_token: process.env.META_CAPI_TOKEN,
  };
  if (process.env.META_TEST_EVENT_CODE) body.test_event_code = process.env.META_TEST_EVENT_CODE;
  try {
    const r = await fetch(`${GRAPH()}/${VERSION}/${pixelId()}/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: (j.error?.message || `HTTP ${r.status}`).slice(0, 300) };
    return { ok: true, received: j.events_received };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 300) };
  }
}
// Purchase de um pagamento de assinatura
function sendPurchase({ value, currency = 'BRL', ...rest }) {
  return sendEvent({ ...rest, name: 'Purchase',
    custom: { currency, value: Math.round(Number(value) * 100) / 100, content_name: 'assinatura-fision', content_type: 'product', content_ids: ['fision-mensal'] } });
}

module.exports = { enabled, sendPurchase, sendEvent, ACTIVATION_EVENT, browserIds, normEmail, normPhone, normName, externalId };
