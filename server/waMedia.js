'use strict';
// Arquivos das campanhas do WhatsApp da Fision (vídeo MP4, imagem JPG/PNG ou PDF, até 16 MB).
//
// - O /admin envia o arquivo em partes de 1,4 MB (o servidor aceita até 2 MB por pedido; a Vercel, ~4,5 MB)
//   e cada parte fica em saas.wa_media_parts (base64).
// - Na campanha, o arquivo vai de dois jeitos:
//   "link": a mensagem leva o endereço /v/<código>, uma página que mostra o vídeo (funciona com qualquer servidor);
//   "arquivo": o arquivo vai pela Evolution (/message/sendMedia), se o servidor na frente dela liberar essa rota.
// - O vídeo é entregue em pedaços (Range, até 3 MB por resposta), pelo mesmo limite de tamanho da Vercel.
const crypto = require('crypto');
const { sql } = require('./core');
const { HttpError } = require('./http');

const MAX_SIZE = 16 * 1024 * 1024; // limite do WhatsApp para vídeos
const PART = 1400 * 1024; // em base64 fica abaixo do limite de 2 MB por pedido do servidor
const SERVE_CHUNK = 3 * 1024 * 1024;
const TYPES = { 'video/mp4': 'video', 'image/jpeg': 'image', 'image/png': 'image', 'application/pdf': 'document' };

// confere pelo conteúdo, não pelo nome: só MP4, JPG, PNG e PDF de verdade
function sniff(buf) {
  if (buf.length > 12 && buf.slice(4, 8).toString('latin1') === 'ftyp') return 'video/mp4';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 5 && buf.slice(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}
const safeName = (n) => String(n || 'arquivo').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 100) || 'arquivo';
const view = (m) => (m ? { id: m.id, name: m.name, mime: m.mime, kind: TYPES[m.mime] || 'document', size: m.size, ready: m.ready, token: m.token, created_at: m.created_at } : null);

async function byId(id) { return (await sql.unsafe('SELECT * FROM saas.wa_media WHERE id=$1', [Number(id) || 0]))[0] || null; }
async function byToken(token) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(String(token))) return null;
  return (await sql.unsafe('SELECT * FROM saas.wa_media WHERE token=$1 AND ready', [token]))[0] || null;
}
// arquivo inteiro em base64 (para mandar pela Evolution)
async function base64Of(id) {
  const parts = await sql.unsafe('SELECT data FROM saas.wa_media_parts WHERE media_id=$1 ORDER BY n', [id]);
  return Buffer.concat(parts.map((p) => Buffer.from(p.data, 'base64'))).toString('base64');
}
// trecho [start, end] (inclusivo), lendo só as partes necessárias
async function slice(m, start, end) {
  const first = Math.floor(start / PART); const last = Math.floor(end / PART);
  const parts = await sql.unsafe('SELECT n, data FROM saas.wa_media_parts WHERE media_id=$1 AND n BETWEEN $2 AND $3 ORDER BY n', [m.id, first, last]);
  const buf = Buffer.concat(parts.map((p) => Buffer.from(p.data, 'base64')));
  return buf.subarray(start - first * PART, end - first * PART + 1);
}

function registerAdmin(adminRoute, log) {
  adminRoute('GET', '/api/admin/whatsapp/media', async () => (await sql.unsafe('SELECT * FROM saas.wa_media WHERE ready ORDER BY id DESC LIMIT 50')).map(view));
  // começa um envio: nome, tipo e tamanho
  adminRoute('POST', '/api/admin/whatsapp/media', async (ctx) => {
    const b = ctx.body || {};
    const size = Number(b.size);
    if (!TYPES[b.mime]) throw new HttpError(400, 'Use um vídeo MP4, uma imagem JPG ou PNG, ou um PDF.');
    if (!Number.isInteger(size) || size <= 0) throw new HttpError(400, 'Arquivo vazio.');
    if (size > MAX_SIZE) throw new HttpError(400, 'O arquivo pode ter até 16 MB (limite do WhatsApp para vídeos).');
    // imagem e PDF são entregues de uma vez (até 3 MB); o vídeo vai em pedaços
    if (TYPES[b.mime] !== 'video' && size > SERVE_CHUNK) throw new HttpError(400, 'Imagens e PDFs podem ter até 3 MB.');
    const token = crypto.randomBytes(18).toString('base64url');
    const [m] = await sql.unsafe('INSERT INTO saas.wa_media(token, name, mime, size, parts, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [token, safeName(b.name), b.mime, size, Math.ceil(size / PART), ctx.admin?.name || null]);
    return { id: m.id, part_size: PART, parts: m.parts };
  });
  adminRoute('PUT', '/api/admin/whatsapp/media/:id/parts/:n', async (ctx) => {
    const m = await byId(ctx.params.id);
    if (!m || m.ready) throw new HttpError(404, 'Envio não encontrado. Comece de novo.');
    const n = Number(ctx.params.n);
    if (!Number.isInteger(n) || n < 0 || n >= m.parts) throw new HttpError(400, 'Parte inválida.');
    const data = String(ctx.body?.data || '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, 'Parte inválida.');
    const len = Buffer.byteLength(data, 'base64');
    const expected = n === m.parts - 1 ? m.size - n * PART : PART;
    if (len !== expected) throw new HttpError(400, 'Parte com tamanho diferente do esperado. Tente de novo.');
    await sql.unsafe(`INSERT INTO saas.wa_media_parts(media_id, n, data) VALUES ($1,$2,$3)
      ON CONFLICT (media_id, n) DO UPDATE SET data=excluded.data`, [m.id, n, data]);
    return { ok: true };
  });
  adminRoute('POST', '/api/admin/whatsapp/media/:id/finish', async (ctx) => {
    const m = await byId(ctx.params.id);
    if (!m) throw new HttpError(404, 'Envio não encontrado. Comece de novo.');
    if (m.ready) return view(m);
    const got = (await sql.unsafe('SELECT COUNT(*)::int n FROM saas.wa_media_parts WHERE media_id=$1', [m.id]))[0].n;
    if (got !== m.parts) throw new HttpError(400, 'O arquivo não chegou inteiro. Tente de novo.');
    const head = await slice(m, 0, Math.min(m.size, 64) - 1);
    const real = sniff(head);
    if (!real || real !== m.mime) {
      await sql.unsafe('DELETE FROM saas.wa_media WHERE id=$1', [m.id]);
      throw new HttpError(400, 'O conteúdo não é um vídeo MP4, imagem JPG/PNG ou PDF de verdade.');
    }
    const [r] = await sql.unsafe('UPDATE saas.wa_media SET ready=true WHERE id=$1 RETURNING *', [m.id]);
    await log(ctx, 'enviou_arquivo_whatsapp', r.name, { tamanho_kb: Math.round(r.size / 1024) });
    return view(r);
  });
  adminRoute('DELETE', '/api/admin/whatsapp/media/:id', async (ctx) => {
    const m = await byId(ctx.params.id);
    if (!m) return { ok: true };
    const used = (await sql.unsafe("SELECT 1 FROM saas.wa_campaigns WHERE media_id=$1 AND status <> 'rascunho' LIMIT 1", [m.id]))[0];
    if (used) throw new HttpError(400, 'Este arquivo já foi usado numa campanha enviada (o link continua no ar para quem recebeu).');
    await sql.unsafe('DELETE FROM saas.wa_media WHERE id=$1', [m.id]);
    await log(ctx, 'excluiu_arquivo_whatsapp', m.name);
    return { ok: true };
  });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function registerPublic(route, APP_URL) {
  // página para assistir (link enviado na campanha): /v/<código>
  // (a Vercel manda /v/<código> para a função com o endereço original; localmente o server.js faz o mesmo)
  const page = async (ctx) => {
    const m = await byToken(ctx.params.token);
    const src = m ? `/api/public/wa-media/${m.token}` : '';
    const title = m ? esc(m.name.replace(/\.[a-z0-9]{2,4}$/i, '')) : 'Arquivo não encontrado';
    const kind = m ? TYPES[m.mime] : null;
    const body = !m ? '<p class="miss">Este arquivo não está mais disponível.</p>'
      : kind === 'video' ? `<video src="${src}" controls playsinline preload="metadata"></video>`
        : kind === 'image' ? `<img src="${src}" alt="${title}">`
          : `<a class="btn" href="${src}" target="_blank" rel="noopener">Abrir o PDF</a>`;
    return { __html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — Fision</title><meta name="robots" content="noindex">
<meta property="og:title" content="${title}"><meta property="og:description" content="Fision — gestão para fisioterapeutas">
<meta property="og:image" content="${esc(APP_URL)}/icons/icon-512.png"><meta property="og:type" content="${kind === 'video' ? 'video.other' : 'website'}">
${kind === 'video' ? `<meta property="og:video" content="${esc(APP_URL)}${src}"><meta property="og:video:type" content="video/mp4">` : ''}
<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/css/media.css"></head>
<body><main><img class="logo" src="/img/fision-logo.svg" alt="fision." width="120" height="40">${body}
<a class="cta" href="/app">Abrir a Fision</a></main></body></html>` };
  };
  route('GET', '/v/:token', page, { public: true });
  route('GET', '/api/public/v/:token', page, { public: true });
  // o arquivo em si, em pedaços (Range) de até 3 MB
  route('GET', '/api/public/wa-media/:token', async (ctx) => {
    const m = await byToken(ctx.params.token);
    if (!m) throw new HttpError(404, 'Arquivo não encontrado');
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(ctx.req.headers.range || ''));
    let start = 0; let end = m.size - 1;
    if (range && (range[1] || range[2])) {
      if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), m.size - 1); }
      else { start = Math.max(0, m.size - Number(range[2])); }
      if (start >= m.size || start > end) return { __raw: { status: 416, headers: { 'Content-Range': `bytes */${m.size}` }, body: Buffer.alloc(0) } };
    }
    end = Math.min(end, start + SERVE_CHUNK - 1);
    const partial = !(start === 0 && end === m.size - 1);
    const body = await slice(m, start, end);
    return { __raw: { status: partial ? 206 : 200, body, headers: {
      'Content-Type': m.mime, 'Accept-Ranges': 'bytes', 'Content-Length': body.length, 'Cache-Control': 'public, max-age=86400',
      'Content-Disposition': `inline; filename="${encodeURIComponent(m.name)}"`, ...(partial ? { 'Content-Range': `bytes ${start}-${end}/${m.size}` } : {}) } } };
  }, { public: true });
}

module.exports = { registerAdmin, registerPublic, byId, base64Of, TYPES, MAX_SIZE, PART, sniff };
