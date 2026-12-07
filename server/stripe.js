'use strict';
// Integração mínima com o Stripe (assinaturas), via API REST — sem SDK.
const crypto = require('crypto');
const { HttpError } = require('./http');
const config = require('./config');

const API = process.env.STRIPE_API_BASE || 'https://api.stripe.com'; // STRIPE_API_BASE só para testes locais
// Chaves vêm do painel administrativo (cifradas no banco) ou, na falta, das variáveis de ambiente
const enabled = () => !!(config.get('STRIPE_SECRET_KEY') && config.get('STRIPE_PRICE_ID'));
const priceId = () => config.get('STRIPE_PRICE_ID');

function form(params, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out); else out.append(key, String(v));
  }
  return out;
}

async function request(method, path, params, idempotencyKey) {
  const key = config.get('STRIPE_SECRET_KEY');
  if (!key) throw new HttpError(503, 'A cobrança ainda não foi configurada na plataforma.');
  const headers = { Authorization: `Bearer ${key}` };
  let url = API + path; let body;
  if (method === 'GET') { const qs = form(params).toString(); if (qs) url += '?' + qs; }
  else { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = form(params).toString(); }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Stripe', method, path, res.status, data.error?.message);
    throw new HttpError(502, 'Não foi possível falar com o sistema de pagamentos. Tente novamente em instantes.');
  }
  return data;
}

// Confere a assinatura do webhook (cabeçalho Stripe-Signature: t=...,v1=...)
function verifyWebhook(raw, header, toleranceSec = 300) {
  const secret = config.get('STRIPE_WEBHOOK_SECRET');
  if (!secret) throw new HttpError(503, 'Webhook não configurado');
  if (!raw || !header) throw new HttpError(400, 'Assinatura ausente');
  const parts = String(header).split(',').map((p) => p.split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length) throw new HttpError(400, 'Assinatura inválida');
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) throw new HttpError(400, 'Assinatura expirada');
  const expected = crypto.createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  const ok = sigs.some((s) => { const b = Buffer.from(s, 'hex'); return b.length === expected.length && crypto.timingSafeEqual(b, expected); });
  if (!ok) throw new HttpError(400, 'Assinatura inválida');
  try { return JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'JSON inválido'); }
}

// Cupom da Fision → cupom equivalente no Stripe (criado na primeira vez; o id muda se o desconto mudar)
async function ensureCoupon(cp) {
  const id = `fision_${cp.code}_${cp.percent}_${cp.months}`.slice(0, 200);
  const key = config.get('STRIPE_SECRET_KEY');
  if (!key) throw new HttpError(503, 'A cobrança ainda não foi configurada na plataforma.');
  const res = await fetch(`${API}/v1/coupons/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
  if (res.ok) return id;
  if (res.status !== 404) { console.error('Stripe GET coupon', res.status); throw new HttpError(502, 'Não foi possível falar com o sistema de pagamentos. Tente novamente em instantes.'); }
  const duration = cp.months === 0 ? { duration: 'forever' } : cp.months === 1 ? { duration: 'once' } : { duration: 'repeating', duration_in_months: cp.months };
  await request('POST', '/v1/coupons', { id, percent_off: cp.percent, name: `Cupom ${cp.code}`.slice(0, 40), ...duration }, `coupon-${id}`);
  return id;
}

module.exports = { enabled, priceId, request, verifyWebhook, ensureCoupon };
