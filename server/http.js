'use strict';
// Micro-framework HTTP (sem dependências): roteamento, JSON, cookies, arquivos estáticos
const fs = require('fs');
const path = require('path');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const routes = [];
function route(method, pattern, handler, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, opts });
}
function match(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (m) {
      const params = {};
      try { r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]))); }
      catch { throw new HttpError(400, 'Endereço inválido'); }
      return { route: r, params };
    }
  }
  return null;
}

// raw = true devolve o corpo sem interpretar (necessário para conferir a assinatura do webhook do Stripe)
function readBody(req, limit = 2 * 1024 * 1024, raw = false) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Requisição muito grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      if (raw) return resolve(buf);
      if (!buf.length) return resolve({});
      try {
        const v = JSON.parse(buf.toString('utf8'));
        resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {});
      } catch { reject(new HttpError(400, 'JSON inválido')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) { try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch { /* cookie malformado */ } }
  });
  return out;
}

// landing pages (/ e /comece): política mais aberta para as tags do Google Tag Manager (sem dados de clínicas nessas páginas)
const LANDING_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; connect-src 'self' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: https:; font-src 'self' data: https:; frame-src https:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const LANDING_FILES = new Set(['index.html', 'comece.html', 'en/index.html']);
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://connect.facebook.net https://www.googletagmanager.com; connect-src 'self' https://www.facebook.com https://connect.facebook.net https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://*.a.run.app https://*.on.aws; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://www.facebook.com https://www.googletagmanager.com https://*.google-analytics.com https://i.imgur.com https://media.giphy.com https://i.giphy.com https://i.ytimg.com https://img.youtube.com https://upload.wikimedia.org https://raw.githubusercontent.com https://lh3.googleusercontent.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': isBuf ? 'application/octet-stream' : typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};
// Usado apenas no servidor local de desenvolvimento (na Vercel os arquivos de public/ são servidos pela CDN)
function serveStatic(root, req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, 'Endereço inválido'); }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(root, rel));
  const relToRoot = path.relative(root, file);
  if (!relToRoot || relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) return send(res, 403, 'Proibido');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Não encontrado');
    const csp = relToRoot && LANDING_FILES.has(relToRoot.split(path.sep).join('/')) ? { 'Content-Security-Policy': LANDING_CSP } : {};
    res.writeHead(200, { ...SECURITY_HEADERS, ...csp, 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

module.exports = { HttpError, route, match, readBody, parseCookies, send, serveStatic, SECURITY_HEADERS };
