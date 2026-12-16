'use strict';
// Área administrativa da PLATAFORMA (dono do SaaS): métricas, clínicas, financeiro, chaves de API,
// usuários/contatos de marketing e administradores.
//
// Princípio: o administrador da plataforma NÃO acessa dados clínicos nem cadastros de pacientes.
// Das clínicas ele vê apenas dados de conta/assinatura e contagens agregadas (LGPD: a plataforma é operadora).
const crypto = require('crypto');
const { sql, withClinic, getClinic, ensureCore, dropClinic } = require('./core');
const { HttpError, route, parseCookies } = require('./http');
const config = require('./config');
const stripe = require('./stripe');
const mp = require('./mercadopago');
const mailer = require('./mailer');
const templates = require('./emailTemplates');
const notify = require('./notify');
const totp = require('./totp');
const { sealPlatform, openPlatform } = require('./core');
const { normPhone } = require('./metacapi');
const affiliates = require('./affiliates');

const SESSION_HOURS = 4;
const APP_BASE = () => (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- Cargos: áreas do painel que podem ser liberadas a um funcionário ----------
// "Equipe e cargos" (criar funcionários, mudar permissões) fica só com administradores de acesso total.
const PERMS = [
  ['dashboard', 'Dashboard', 'Ver os números gerais da plataforma'],
  ['suporte', 'Suporte', 'Atender o chat de suporte e ver as opiniões dos clientes'],
  ['whatsapp', 'WhatsApp da Fision', 'Conectar o número, editar mensagens e enviar campanhas'],
  ['clinicas', 'Clínicas (ver)', 'Ver a lista de clínicas, assinaturas e contagens'],
  ['clinicas_editar', 'Clínicas (editar e excluir)', 'Alterar nome e telefone e excluir clínicas'],
  ['financeiro', 'Financeiro', 'Ver receitas, assinaturas e pagamentos'],
  ['recebimentos', 'Recebimentos e taxas', 'Ver os recebimentos das clínicas pelo app'],
  ['usuarios', 'Usuários e marketing', 'Ver usuários das clínicas e exportar contatos de marketing'],
  ['apis', 'APIs e integrações', 'Ver e alterar chaves de API e o servidor de e-mail'],
  ['emails', 'E-mails', 'Editar modelos de e-mail e ver o histórico de envios'],
  ['campanhas', 'Campanhas de e-mail', 'Criar e enviar campanhas de e-mail marketing'],
  ['afiliados', 'Afiliados', 'Ver afiliados, alterar a taxa e marcar comissões como pagas'],
  ['cupons', 'Cupons', 'Criar, alterar e desativar cupons de desconto da assinatura'],
  ['planos', 'Planos', 'Criar e alterar planos da assinatura e agendar a mudança de plano dos assinantes'],
  ['auditoria', 'Registro de ações', 'Ver o que cada pessoa fez no painel'],
];
const PERM_KEYS = new Set(PERMS.map(([k]) => k));
// permissão exigida por rota (qualquer uma da lista basta). null = qualquer pessoa logada; ['*'] = só acesso total
function permFor(method, path) {
  const p = path.replace(/^\/api\/admin/, '');
  if (p === '/me' || p === '/me/password' || p.startsWith('/2fa') || p === '/logout') return null;
  if (p === '/dashboard') return ['dashboard'];
  if (p.startsWith('/support') || p === '/feedback') return ['suporte'];
  if (p.startsWith('/whatsapp')) return ['whatsapp'];
  if (p.startsWith('/clinics')) return method === 'GET' ? ['clinicas', 'clinicas_editar'] : ['clinicas_editar'];
  if (p === '/finance') return ['financeiro'];
  if (p === '/receivables') return ['recebimentos'];
  if (p === '/users' || p.startsWith('/marketing')) return ['usuarios'];
  if (p.startsWith('/config')) return ['apis'];
  if (p === '/email/status' || p === '/email/verify' || p === '/email/test') return ['apis', 'emails', 'usuarios'];
  if (p.startsWith('/email')) return ['emails'];
  if (p.startsWith('/campaigns')) return ['campanhas'];
  if (p.startsWith('/affiliate') || p.startsWith('/commissions')) return ['afiliados'];
  if (p.startsWith('/coupons')) return ['cupons'];
  if (p.startsWith('/plans')) return ['planos'];
  if (p === '/audit') return ['auditoria'];
  return ['*']; // administradores, cargos e qualquer rota nova não listada: só acesso total
}
const cleanPerms = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((k) => PERM_KEYS.has(k)))];

module.exports = function registerAdmin(deps) {
  const { hashPassword, checkPassword, validatePassword, sha, DUMMY_HASH, checkRate, failRate, clearRate, clinicAccess, unsubscribeUrl, COOKIE_SECURE, runDaily, onboarding, plans } = deps;

  // ---------- Sessão do administrador (cookie próprio, restrito a /api/admin) ----------
  const setCookie = (res, token, maxAge) => res.setHeader('Set-Cookie',
    `fisio_adm=${token}; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`);
  async function createSession(res, adminId, ip) {
    const token = crypto.randomBytes(32).toString('base64url');
    await sql.unsafe('INSERT INTO saas.admin_sessions(token_hash, admin_id, expires_at, ip) VALUES ($1,$2,$3,$4)', [sha(token), adminId, Date.now() + SESSION_HOURS * 3600e3, ip]);
    setCookie(res, token, SESSION_HOURS * 3600);
  }
  async function currentAdmin(ctx) {
    const token = parseCookies(ctx.req).fisio_adm;
    if (!token) return null;
    const s = (await sql.unsafe('SELECT * FROM saas.admin_sessions WHERE token_hash=$1', [sha(token)]))[0];
    if (!s || s.expires_at < Date.now()) { if (s) await sql.unsafe('DELETE FROM saas.admin_sessions WHERE token_hash=$1', [s.token_hash]); return null; }
    const a = (await sql.unsafe(`SELECT a.id, a.name, a.email, a.active, a.totp_enabled, a.role_id, r.name role_name, r.permissions
      FROM saas.admins a LEFT JOIN saas.admin_roles r ON r.id=a.role_id WHERE a.id=$1`, [s.admin_id]))[0];
    if (!a || !a.active) return null;
    // administrador (sem cargo) tem acesso total; funcionário só às áreas marcadas no cargo
    a.full = !a.role_id;
    a.permissions = a.full ? PERMS.map(([k]) => k) : JSON.parse(a.permissions || '[]').filter((k) => PERM_KEYS.has(k));
    await sql.unsafe('UPDATE saas.admin_sessions SET expires_at=$2 WHERE token_hash=$1', [s.token_hash, Date.now() + SESSION_HOURS * 3600e3]);
    setCookie(ctx.res, token, SESSION_HOURS * 3600);
    return a;
  }
  async function log(ctx, action, target, details) {
    await sql.unsafe('INSERT INTO saas.admin_audit(admin_id, admin_name, action, target, details, ip) VALUES ($1,$2,$3,$4,$5,$6)',
      [ctx.admin?.id ?? null, ctx.admin?.name ?? null, action, target ?? null, details ? JSON.stringify(details).slice(0, 2000) : null, ctx.ip]);
  }
  // Registra rota protegida: exige administrador logado
  // sem a verificação em duas etapas ativa, o administrador só acessa o necessário para ativá-la
  const NO_2FA_OK = new Set(['GET /api/admin/me', 'GET /api/admin/2fa', 'POST /api/admin/2fa/setup', 'POST /api/admin/2fa/enable', 'POST /api/admin/logout']);
  const adminRoute = (method, path, fn) => {
    const need = permFor(method, path);
    return route(method, path, async (ctx) => {
      ctx.admin = await currentAdmin(ctx);
      if (!ctx.admin) throw new HttpError(401, 'Sessão de administrador expirada. Entre novamente.');
      if (!ctx.admin.totp_enabled && !NO_2FA_OK.has(`${method} ${path}`)) throw new HttpError(403, 'Ative a verificação em duas etapas para usar o painel administrativo.');
      if (need && !ctx.admin.full && !need.some((k) => ctx.admin.permissions.includes(k))) throw new HttpError(403, 'O seu cargo não tem acesso a esta área. Fale com um administrador.');
      return fn(ctx);
    }, { public: true, always: true });
  };

  // ---------- Primeiro acesso, login e logout ----------
  route('GET', '/api/admin/status', async (ctx) => {
    const count = (await sql.unsafe('SELECT COUNT(*) n FROM saas.admins'))[0].n;
    return { needsSetup: count === 0, setupEnabled: !!process.env.ADMIN_SETUP_TOKEN, admin: await currentAdmin(ctx) };
  }, { public: true });

  // O primeiro administrador só pode ser criado por quem conhece ADMIN_SETUP_TOKEN (variável cadastrada na Vercel)
  route('POST', '/api/admin/setup', async (ctx) => {
    const b = ctx.body; const rateKey = `admin-setup|${ctx.ip}`;
    await checkRate(rateKey);
    const expected = process.env.ADMIN_SETUP_TOKEN || '';
    if (!expected) throw new HttpError(403, 'Defina a variável ADMIN_SETUP_TOKEN na Vercel para criar o primeiro administrador.');
    const given = String(b.token || '');
    const ok = given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) { await failRate(rateKey); throw new HttpError(403, 'Código de configuração incorreto'); }
    if ((await sql.unsafe('SELECT COUNT(*) n FROM saas.admins'))[0].n > 0) throw new HttpError(400, 'O administrador inicial já foi criado. Use "Entrar".');
    const name = String(b.name || '').trim().slice(0, 120); const email = String(b.email || '').trim().toLowerCase().slice(0, 160);
    if (!name) throw new HttpError(400, 'Nome é obrigatório');
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'E-mail inválido');
    validatePassword(b.password);
    if (String(b.password).length < 12) throw new HttpError(400, 'Para o administrador da plataforma, use uma senha com pelo menos 12 caracteres');
    const [a] = await sql.unsafe('INSERT INTO saas.admins(name, email, password_hash) VALUES ($1,$2,$3) RETURNING id, name, email', [name, email, hashPassword(b.password)]);
    await clearRate(rateKey);
    ctx.admin = a; await log(ctx, 'criou_admin_inicial', email);
    await createSession(ctx.res, a.id, ctx.ip);
    return { ok: true };
  }, { public: true });

  route('POST', '/api/admin/login', async (ctx) => {
    const email = String(ctx.body.email || '').trim().toLowerCase().slice(0, 160);
    const password = String(ctx.body.password || '').slice(0, 200);
    const key = `admin|${ctx.ip}|${email}`; const ipKey = `loginip|${ctx.ip}`;
    await checkRate(ipKey); await checkRate(key);
    const a = (await sql.unsafe('SELECT * FROM saas.admins WHERE email=$1', [email]))[0];
    const ok = checkPassword(password, a ? a.password_hash : DUMMY_HASH);
    if (!a || !a.active || !ok) {
      await failRate(key, 5, 30); await failRate(ipKey, 30, 15);
      ctx.admin = null; await log(ctx, 'login_falhou', email);
      throw new HttpError(401, 'E-mail ou senha incorretos');
    }
    await clearRate(key);
    if (a.totp_enabled) {
      const ticket = crypto.randomBytes(32).toString('base64url');
      await sql.unsafe('DELETE FROM saas.admin_login_tickets WHERE admin_id=$1 OR expires_at < $2', [a.id, Date.now()]);
      await sql.unsafe('INSERT INTO saas.admin_login_tickets(token_hash, admin_id, expires_at) VALUES ($1,$2,$3)', [sha(ticket), a.id, Date.now() + 5 * 60e3]);
      return { needs2fa: true, ticket };
    }
    await sql.unsafe('UPDATE saas.admins SET last_login=now() WHERE id=$1', [a.id]);
    ctx.admin = a; await log(ctx, 'login');
    await createSession(ctx.res, a.id, ctx.ip);
    return { ok: true };
  }, { public: true });

  // segunda etapa do login: código do app autenticador ou um código de recuperação
  route('POST', '/api/admin/login/2fa', async (ctx) => {
    const ipKey = `admin2fa|${ctx.ip}`;
    await checkRate(ipKey);
    const t = (await sql.unsafe('SELECT * FROM saas.admin_login_tickets WHERE token_hash=$1', [sha(String(ctx.body.ticket || ''))]))[0];
    if (!t || Number(t.expires_at) < Date.now() || t.attempts >= 5) {
      if (t) await sql.unsafe('DELETE FROM saas.admin_login_tickets WHERE token_hash=$1', [t.token_hash]);
      throw new HttpError(401, 'O tempo para digitar o código acabou. Entre de novo com e-mail e senha.');
    }
    const a = (await sql.unsafe('SELECT * FROM saas.admins WHERE id=$1', [t.admin_id]))[0];
    if (!a || !a.active || !a.totp_enabled) throw new HttpError(401, 'Entre de novo com e-mail e senha.');
    const code = String(ctx.body.code || '').trim();
    let via = null;
    const step = totp.verify(openPlatform(a.totp_secret_enc), code, { lastStep: Number(a.totp_last_step) });
    if (step !== null) {
      via = 'app';
      // grava o passo usado: o mesmo código não serve duas vezes
      const upd = await sql.unsafe('UPDATE saas.admins SET totp_last_step=$2 WHERE id=$1 AND totp_last_step < $2 RETURNING id', [a.id, step]);
      if (!upd.length) via = null;
    } else {
      const norm = totp.normRecovery(code);
      const list = JSON.parse(a.recovery_codes || '[]');
      const idx = norm.length === 8 ? list.indexOf(sha(`rc:${norm}`)) : -1;
      if (idx >= 0) {
        const before = a.recovery_codes || '[]';
        list.splice(idx, 1);
        const upd = await sql.unsafe("UPDATE saas.admins SET recovery_codes=$2 WHERE id=$1 AND coalesce(recovery_codes, '[]')=$3 RETURNING id", [a.id, JSON.stringify(list), before]);
        if (upd.length) via = 'codigo_recuperacao';
      }
    }
    if (!via) {
      await sql.unsafe('UPDATE saas.admin_login_tickets SET attempts = attempts + 1 WHERE token_hash=$1', [t.token_hash]);
      await failRate(ipKey, 10, 30);
      ctx.admin = null; await log(ctx, 'login_2fa_falhou', a.email);
      throw new HttpError(401, 'Código incorreto. Confira o app autenticador e tente de novo.');
    }
    await sql.unsafe('DELETE FROM saas.admin_login_tickets WHERE token_hash=$1', [t.token_hash]);
    await sql.unsafe('UPDATE saas.admins SET last_login=now() WHERE id=$1', [a.id]);
    ctx.admin = a; await log(ctx, 'login', null, { verificacao: via });
    await createSession(ctx.res, a.id, ctx.ip);
    const left = JSON.parse((await sql.unsafe('SELECT recovery_codes FROM saas.admins WHERE id=$1', [a.id]))[0].recovery_codes || '[]').length;
    return { ok: true, via, recovery_left: left };
  }, { public: true });

  // ---------- Esqueci minha senha (administradores) ----------
  const ADMIN_RESET_MIN = 60;
  route('POST', '/api/admin/password/forgot', async (ctx) => {
    const email = String(ctx.body.email || '').trim().toLowerCase().slice(0, 160);
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Informe um e-mail válido');
    const ipKey = `admin-forgot|${ctx.ip}`; const emailKey = `admin-forgot|${email}`;
    await checkRate(ipKey); await checkRate(emailKey);
    await failRate(ipKey, 5, 30); await failRate(emailKey, 3, 60);
    const started = Date.now();
    const a = (await sql.unsafe('SELECT * FROM saas.admins WHERE email=$1 AND active', [email]))[0];
    if (a) {
      const token = crypto.randomBytes(32).toString('base64url');
      await sql.unsafe('DELETE FROM saas.admin_password_resets WHERE admin_id=$1', [a.id]);
      await sql.unsafe('INSERT INTO saas.admin_password_resets(token_hash, admin_id, expires_at) VALUES ($1,$2,$3)', [sha(token), a.id, Date.now() + ADMIN_RESET_MIN * 60e3]);
      try {
        await notify.sendTemplate('admin_esqueci_senha', { to: a.email, url: `${APP_BASE()}/admin#/redefinir-senha?t=${token}`, vars: { nome: a.name, validade: '1 hora' } });
        ctx.admin = null; await log(ctx, 'pediu_nova_senha_admin', a.email);
      } catch (e) {
        console.error('Admin: e-mail de nova senha não enviado', e.message);
        await sql.unsafe('DELETE FROM saas.admin_password_resets WHERE token_hash=$1', [sha(token)]);
      }
    }
    const wait = 900 + crypto.randomInt(400) - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    return { ok: true, message: 'Se houver um administrador com este e-mail, enviamos um link para criar uma nova senha. O link vale por 1 hora.' };
  }, { public: true });
  async function adminResetTicket(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
    const r = (await sql.unsafe('SELECT * FROM saas.admin_password_resets WHERE token_hash=$1', [sha(token)]))[0];
    return r && !r.used_at && Number(r.expires_at) >= Date.now() ? r : null;
  }
  route('POST', '/api/admin/password/check', async (ctx) => {
    const key = `admin-reset|${ctx.ip}`; await checkRate(key);
    const r = await adminResetTicket(ctx.body.token);
    if (!r) { await failRate(key, 10, 30); throw new HttpError(400, 'Este link não é válido ou já expirou. Peça um novo em "Esqueci minha senha".'); }
    const a = (await sql.unsafe('SELECT email FROM saas.admins WHERE id=$1', [r.admin_id]))[0];
    return { ok: true, email: a?.email };
  }, { public: true });
  route('POST', '/api/admin/password/reset', async (ctx) => {
    const key = `admin-reset|${ctx.ip}`; await checkRate(key);
    const r = await adminResetTicket(ctx.body.token);
    if (!r) { await failRate(key, 10, 30); throw new HttpError(400, 'Este link não é válido ou já expirou. Peça um novo em "Esqueci minha senha".'); }
    const pw = String(ctx.body.password || '');
    validatePassword(pw);
    if (pw.length < 12) throw new HttpError(400, 'Para o administrador da plataforma, use uma senha com pelo menos 12 caracteres');
    const claimed = await sql.unsafe('UPDATE saas.admin_password_resets SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL RETURNING admin_id', [r.token_hash]);
    if (!claimed.length) throw new HttpError(400, 'Este link já foi usado.');
    const a = (await sql.unsafe('UPDATE saas.admins SET password_hash=$2 WHERE id=$1 AND active RETURNING id, name, email', [r.admin_id, hashPassword(pw)]))[0];
    if (!a) throw new HttpError(400, 'Esta conta de administrador está desativada.');
    await sql.unsafe('DELETE FROM saas.admin_sessions WHERE admin_id=$1', [a.id]);
    await sql.unsafe("DELETE FROM saas.login_attempts WHERE key LIKE 'admin|%|' || $1", [a.email]);
    ctx.admin = a; await log(ctx, 'redefiniu_senha_admin', a.email);
    try { await notify.sendTemplate('admin_senha_alterada', { to: a.email, url: `${APP_BASE()}/admin`, vars: { nome: a.name } }); }
    catch (e) { console.error('Admin: aviso de senha alterada não enviado', e.message); }
    return { ok: true };
  }, { public: true });

  // ---------- Verificação em duas etapas (app autenticador) ----------
  const needPassword = async (ctx) => {
    const a = (await sql.unsafe('SELECT * FROM saas.admins WHERE id=$1', [ctx.admin.id]))[0];
    const key = `admin-pw|${ctx.admin.id}`; await checkRate(key);
    if (!checkPassword(String(ctx.body.password || ''), a.password_hash)) { await failRate(key, 5, 30); throw new HttpError(400, 'Senha incorreta'); }
    await clearRate(key);
    return a;
  };
  adminRoute('GET', '/api/admin/2fa', async (ctx) => {
    const a = (await sql.unsafe('SELECT totp_enabled, recovery_codes FROM saas.admins WHERE id=$1', [ctx.admin.id]))[0];
    return { enabled: a.totp_enabled, recovery_left: JSON.parse(a.recovery_codes || '[]').length };
  });
  adminRoute('POST', '/api/admin/2fa/setup', async (ctx) => {
    const a = await needPassword(ctx);
    if (a.totp_enabled) throw new HttpError(400, 'A verificação em duas etapas já está ativa.');
    const secret = totp.newSecret();
    await sql.unsafe('UPDATE saas.admins SET totp_pending_enc=$2 WHERE id=$1', [a.id, sealPlatform(secret)]);
    return { secret: secret.replace(/(.{4})/g, '$1 ').trim(), otpauth: totp.otpauthUrl(secret, a.email) };
  });
  const newCodes = async (id) => {
    const codes = totp.newRecoveryCodes();
    await sql.unsafe('UPDATE saas.admins SET recovery_codes=$2 WHERE id=$1', [id, JSON.stringify(codes.map((c) => sha(`rc:${totp.normRecovery(c)}`)))]);
    return codes;
  };
  adminRoute('POST', '/api/admin/2fa/enable', async (ctx) => {
    const a = (await sql.unsafe('SELECT * FROM saas.admins WHERE id=$1', [ctx.admin.id]))[0];
    if (a.totp_enabled) throw new HttpError(400, 'A verificação em duas etapas já está ativa.');
    if (!a.totp_pending_enc) throw new HttpError(400, 'Comece pelo passo "Ativar".');
    const secret = openPlatform(a.totp_pending_enc);
    const step = totp.verify(secret, ctx.body.code);
    if (step === null) throw new HttpError(400, 'Código incorreto. Confira se o relógio do celular está certo e digite o código que aparece agora.');
    await sql.unsafe('UPDATE saas.admins SET totp_secret_enc=$2, totp_pending_enc=NULL, totp_enabled=true, totp_last_step=$3 WHERE id=$1', [a.id, sealPlatform(secret), step]);
    const codes = await newCodes(a.id);
    // encerra as outras sessões deste administrador (a atual continua)
    const cur = sha(parseCookies(ctx.req).fisio_adm || '');
    await sql.unsafe('DELETE FROM saas.admin_sessions WHERE admin_id=$1 AND token_hash<>$2', [a.id, cur]);
    await log(ctx, 'ativou_2fa');
    return { ok: true, recovery_codes: codes };
  });
  adminRoute('POST', '/api/admin/2fa/disable', async (ctx) => {
    const a = await needPassword(ctx);
    if (!a.totp_enabled) throw new HttpError(400, 'A verificação em duas etapas não está ativa.');
    if (totp.verify(openPlatform(a.totp_secret_enc), ctx.body.code, { lastStep: Number(a.totp_last_step) }) === null) throw new HttpError(400, 'Código do app incorreto');
    await sql.unsafe('UPDATE saas.admins SET totp_secret_enc=NULL, totp_pending_enc=NULL, totp_enabled=false, totp_last_step=0, recovery_codes=NULL WHERE id=$1', [a.id]);
    await log(ctx, 'desativou_2fa');
    return { ok: true };
  });
  adminRoute('POST', '/api/admin/2fa/recovery', async (ctx) => {
    const a = await needPassword(ctx);
    if (!a.totp_enabled) throw new HttpError(400, 'Ative a verificação em duas etapas primeiro.');
    const codes = await newCodes(a.id);
    await log(ctx, 'gerou_codigos_recuperacao');
    return { recovery_codes: codes };
  });

  adminRoute('POST', '/api/admin/logout', async (ctx) => {
    const token = parseCookies(ctx.req).fisio_adm;
    if (token) await sql.unsafe('DELETE FROM saas.admin_sessions WHERE token_hash=$1', [sha(token)]);
    setCookie(ctx.res, '', 0);
    return { ok: true };
  });
  adminRoute('GET', '/api/admin/me', async (ctx) => ({ admin: ctx.admin }));

  // ---------- Clínicas: dados de conta + contagens agregadas (sem conteúdo clínico) ----------
  async function clinicStats(c) {
    try {
      return await withClinic(c, async () => {
        const { q } = require('./core');
        return {
          users: (await q.get('SELECT COUNT(*) n FROM users WHERE active=1')).n,
          patients: (await q.get('SELECT COUNT(*) n FROM patients')).n,
          appts_30d: (await q.get("SELECT COUNT(*) n FROM appointments WHERE start >= to_char(now() - interval '30 days', 'YYYY-MM-DD')")).n,
          last_login: (await q.get('SELECT MAX(last_login) v FROM users')).v,
          phone: (await q.get("SELECT value FROM settings WHERE key='phone'"))?.value || null,
        };
      });
    } catch (e) { console.error('Estatísticas da clínica', c.id, e.message); return null; }
  }
  const view = (c) => ({
    id: c.id, name: c.name, owner_email: c.owner_email, created_at: c.created_at, trial_ends_at: c.trial_ends_at, timezone: c.timezone,
    subscription_status: c.subscription_status, current_period_end: c.current_period_end, cancel_at_period_end: c.cancel_at_period_end,
    stripe_customer_id: c.stripe_customer_id, mp_preapproval_id: c.mp_preapproval_id,
    billing_provider: c.billing_provider || (c.stripe_subscription_id ? 'stripe' : null), manual_access: c.manual_access, access: clinicAccess(c),
    onboarding: c.onboarding_steps ? c.onboarding_steps.split(',').filter(Boolean) : [], activated_at: c.activated_at || null,
    plan_id: c.plan_id || null, plan_next_id: c.plan_next_id || null, plan_next_at: c.plan_next_at || null, currency: c.currency || 'BRL',
    perfil: c.perfil || null,
  });

  adminRoute('GET', '/api/admin/clinics', async (ctx) => {
    const withStats = ctx.query.get('stats') === '1';
    const rows = await sql.unsafe('SELECT * FROM saas.clinics ORDER BY created_at DESC');
    const out = [];
    for (const c of rows) {
      // primeiros passos atualizados junto com as contagens (os dados da clínica já estão sendo lidos)
      if (withStats && onboarding) { try { const p = await onboarding.refresh(c); c.onboarding_steps = onboarding.STEPS.filter((k) => p.done[k]).join(','); c.activated_at = p.activated_at; } catch (e) { console.error('Primeiros passos', c.id, e.message); } }
      out.push({ ...view(c), stats: withStats ? await clinicStats(c) : undefined });
    }
    return out;
  });
  adminRoute('PUT', '/api/admin/clinics/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const c = Number.isInteger(id) ? await getClinic(id) : null;
    if (!c) throw new HttpError(404, 'Clínica não encontrada');
    const b = ctx.body; const changes = {};
    if (b.extend_trial_days !== undefined) {
      const d = Number(b.extend_trial_days);
      if (!Number.isInteger(d) || d < 1 || d > 365) throw new HttpError(400, 'Informe de 1 a 365 dias');
      await sql.unsafe("UPDATE saas.clinics SET trial_ends_at = GREATEST(trial_ends_at, now()) + ($2 || ' days')::interval WHERE id=$1", [id, String(d)]);
      changes.estendeu_teste_dias = d;
    }
    if (b.manual_access !== undefined) {
      const v = b.manual_access === '' || b.manual_access === null ? null : b.manual_access;
      if (v !== null && !['full', 'readonly', 'blocked'].includes(v)) throw new HttpError(400, 'Opção de acesso inválida');
      await sql.unsafe('UPDATE saas.clinics SET manual_access=$2 WHERE id=$1', [id, v]);
      if (v === 'blocked') await sql.unsafe('DELETE FROM saas.sessions WHERE clinic_id=$1', [id]);
      changes.acesso_manual = v ?? 'automático';
    }
    // perfil ("O que você é?"): o admin pode corrigir quando a clínica escolheu errado ou não escolheu
    if (b.perfil !== undefined) {
      const v = b.perfil === '' || b.perfil === null ? null : b.perfil;
      if (v !== null && !['autonomo', 'clinica'].includes(v)) throw new HttpError(400, 'Perfil inválido');
      await sql.unsafe('UPDATE saas.clinics SET perfil=$2 WHERE id=$1', [id, v]);
      changes.perfil = v ?? 'não informado';
    }
    // dados da conta: nome e telefone (o nome também aparece nos documentos e no portal da clínica)
    if (b.name !== undefined || b.phone !== undefined) {
      const name = b.name === undefined ? null : String(b.name || '').trim().slice(0, 160);
      if (b.name !== undefined && !name) throw new HttpError(400, 'Informe o nome da clínica');
      const phone = b.phone === undefined ? null : String(b.phone || '').trim().slice(0, 30);
      if (b.phone !== undefined) {
        if (!normPhone(phone)) throw new HttpError(400, 'Informe o telefone com o código do país e o DDD (ex.: +55 (11) 98765-4321)');
      }
      if (name && name !== c.name) { await sql.unsafe('UPDATE saas.clinics SET name=$2 WHERE id=$1', [id, name]); changes.nome = { de: c.name, para: name }; }
      await withClinic(c, async () => {
        const { q } = require('./core');
        const set = (k, v) => q.run('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v);
        if (name) await set('clinic_name', name);
        if (phone) await set('phone', phone);
      });
      if (phone) changes.telefone = 'alterado';
    }
    await log(ctx, 'alterou_clinica', `#${id} ${c.name}`, changes);
    return view(await getClinic(id));
  });
  // Exclusão definitiva: apaga a clínica, os usuários e todos os dados dela (schema próprio). Não tem volta.
  adminRoute('DELETE', '/api/admin/clinics/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const c = Number.isInteger(id) ? await getClinic(id) : null;
    if (!c) throw new HttpError(404, 'Clínica não encontrada');
    if (String(ctx.body?.confirm_name || '').trim() !== c.name) throw new HttpError(400, 'Digite o nome exato da clínica para confirmar a exclusão');
    const charging = ['active', 'trialing', 'past_due'].includes(c.subscription_status) && !c.cancel_at_period_end;
    if (charging) throw new HttpError(409, 'Esta clínica tem assinatura ativa. Cancele a assinatura no Stripe ou no Mercado Pago antes de excluir, para ela não continuar sendo cobrada.');
    await dropClinic(id);
    await log(ctx, 'excluiu_clinica', `#${id} ${c.name}`, { responsavel: c.owner_email });
    return { ok: true };
  });

  // ---------- WhatsApp da Fision ----------
  if (deps.fisionWa) deps.fisionWa.registerAdmin({ adminRoute, log });

  // ---------- Chat de suporte ----------
  require('./support').registerAdmin({ adminRoute, log });

  // ---------- Cupons de desconto ----------
  require('./coupons').registerAdmin({ adminRoute, log });
  if (plans) plans.registerAdmin(adminRoute, log); // planos da assinatura

  // ---------- Programa de afiliados ----------
  const num = (v) => (v === null || v === undefined ? null : Number(v));
  adminRoute('GET', '/api/admin/affiliates', async () => {
    const list = await sql.unsafe('SELECT a.*, c.name clinic_name, c.owner_email FROM saas.affiliates a JOIN saas.clinics c ON c.id=a.clinic_id ORDER BY a.created_at DESC');
    const st = await affiliates.stats(list.map((a) => a.clinic_id));
    const comm = await sql.unsafe(`SELECT m.*, c.name affiliate_name, a.pix_key FROM saas.affiliate_commissions m
      LEFT JOIN saas.clinics c ON c.id=m.affiliate_clinic_id LEFT JOIN saas.affiliates a ON a.clinic_id=m.affiliate_clinic_id ORDER BY m.created_at DESC LIMIT 1000`);
    return {
      ...(await (async () => { const e = plans && (await plans.entryPlan()); return { price: e?.price || mp.price() || null, plan_name: e?.name || null }; })()),
      rate: affiliates.defaultRate(),
      affiliates: list.map((a) => ({ clinic_id: a.clinic_id, clinic_name: a.clinic_name, owner_email: a.owner_email, code: a.code, link: `${APP_BASE()}/?ref=${a.code}`,
        active: a.active, rate: num(a.rate), effective_rate: affiliates.effectiveRate(a), pix_key: a.pix_key || '', created_at: a.created_at, ...st[a.clinic_id] })),
      commissions: comm.map((m) => ({ id: m.id, affiliate_clinic_id: m.affiliate_clinic_id, affiliate_name: m.affiliate_name, pix_key: m.pix_key || '', referred_name: m.referred_name,
        payment_value: num(m.payment_value), rate: num(m.rate), amount: num(m.amount), status: m.status, created_at: m.created_at, paid_at: m.paid_at })),
    };
  });
  adminRoute('PUT', '/api/admin/affiliate-rate', async (ctx) => {
    const raw = String(ctx.body.rate ?? '').trim().replace(',', '.');
    if (raw && !(Number(raw) >= 0 && Number(raw) <= 100)) throw new HttpError(400, 'Informe uma porcentagem de 0 a 100');
    const v = raw && Number(raw) > 0 ? String(Math.round(Number(raw) * 100) / 100) : '';
    try { await config.set('AFFILIATE_PERCENT', v, ctx.admin.email); } catch (e) { throw new HttpError(e.status || 500, e.message); }
    await log(ctx, 'alterou_taxa_afiliados', v ? `${v}%` : 'desligado');
    return { rate: affiliates.defaultRate() };
  });
  adminRoute('PUT', '/api/admin/affiliates/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const a = Number.isInteger(id) ? (await sql.unsafe('SELECT * FROM saas.affiliates WHERE clinic_id=$1', [id]))[0] : null;
    if (!a) throw new HttpError(404, 'Afiliado não encontrado');
    const b = ctx.body; const changes = {};
    if (b.active !== undefined) { await sql.unsafe('UPDATE saas.affiliates SET active=$2 WHERE clinic_id=$1', [id, !!b.active]); changes.ativo = !!b.active; }
    if (b.rate !== undefined) {
      const raw = String(b.rate ?? '').trim().replace(',', '.');
      if (raw && !(Number(raw) >= 0 && Number(raw) <= 100)) throw new HttpError(400, 'Informe uma porcentagem de 0 a 100');
      const v = raw === '' ? null : Math.round(Number(raw) * 100) / 100;
      await sql.unsafe('UPDATE saas.affiliates SET rate=$2 WHERE clinic_id=$1', [id, v]); changes.taxa_propria = v === null ? 'padrão' : `${v}%`;
    }
    await log(ctx, 'alterou_afiliado', `#${id}`, changes);
    return { ok: true };
  });
  adminRoute('PUT', '/api/admin/commissions/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const st = String(ctx.body.status || '');
    if (!['pendente', 'paga', 'cancelada'].includes(st)) throw new HttpError(400, 'Situação inválida');
    const r = await sql.unsafe(`UPDATE saas.affiliate_commissions SET status=$2, paid_at=CASE WHEN $2='paga' THEN now() ELSE NULL END WHERE id=$1 RETURNING id, amount`, [Number.isInteger(id) ? id : 0, st]);
    if (!r[0]) throw new HttpError(404, 'Comissão não encontrada');
    await log(ctx, 'alterou_comissao', `#${id}`, { situacao: st, valor: Number(r[0].amount) });
    return { ok: true };
  });

  // ---------- Dashboard ----------
  adminRoute('GET', '/api/admin/dashboard', async () => {
    const clinics = await sql.unsafe('SELECT * FROM saas.clinics');
    const now = Date.now();
    const count = { total: clinics.length, trial: 0, trial_ending_3d: 0, paying: 0, past_due: 0, readonly: 0, blocked: 0 };
    for (const c of clinics) {
      const a = clinicAccess(c);
      if (a.mode === 'blocked') count.blocked++;
      else if (a.reason === 'trial') { count.trial++; if (new Date(c.trial_ends_at).getTime() - now < 3 * 86400e3) count.trial_ending_3d++; }
      else if (a.reason === 'subscription') count.paying++;
      else if (a.reason === 'past_due') count.past_due++;
      else if (a.mode === 'readonly') count.readonly++;
    }
    const decided = clinics.filter((c) => c.subscription_status || new Date(c.trial_ends_at).getTime() < now).length;
    // funil de ativação dos cadastros dos últimos 30 dias (passos atualizados agora, no máximo 300 clínicas)
    const recentSignups = clinics.filter((c) => now - new Date(c.created_at).getTime() <= 30 * 86400e3)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 300);
    // por perfil do cadastro ("O que você é?"): quantos ativaram e assinaram
    const byPerfil = {};
    const activation = { total: recentSignups.length, steps: {}, activated: 0, paid: 0, by_perfil: byPerfil, labels: onboarding ? onboarding.LABELS : {}, order: onboarding ? onboarding.STEPS : [], min: onboarding ? onboarding.ACTIVATION : 0 };
    for (const k of activation.order) activation.steps[k] = 0;
    for (const c of recentSignups) {
      let done = c.onboarding_steps ? c.onboarding_steps.split(',') : []; let act = c.activated_at;
      if (onboarding) { try { const p = await onboarding.refresh(c); done = onboarding.STEPS.filter((k) => p.done[k]); act = p.activated_at; } catch (e) { console.error('Primeiros passos', c.id, e.message); } }
      for (const k of done) if (k in activation.steps) activation.steps[k]++;
      const paid = !!(c.last_payment_at || ['active', 'past_due'].includes(c.subscription_status));
      if (act) activation.activated++;
      if (paid) activation.paid++;
      const pk = c.perfil || 'sem';
      const g = byPerfil[pk] || (byPerfil[pk] = { total: 0, activated: 0, paid: 0 });
      g.total++; if (act) g.activated++; if (paid) g.paid++;
    }
    const signups = await sql.unsafe(`SELECT to_char(d, 'YYYY-MM-DD') AS day, COUNT(c.id) AS n
      FROM generate_series(current_date - 29, current_date, interval '1 day') d
      LEFT JOIN saas.clinics c ON c.created_at::date = d::date GROUP BY d ORDER BY d`);
    const users = (await sql.unsafe('SELECT COUNT(*) n FROM saas.user_index'))[0].n;
    const optIn = (await sql.unsafe('SELECT COUNT(*) n FROM saas.marketing_contacts WHERE opt_in'))[0].n;
    const recent = (await sql.unsafe('SELECT * FROM saas.clinics ORDER BY created_at DESC LIMIT 8')).map(view);
    let mrr = null;
    const addMrr = (m) => { for (const [cur, v] of Object.entries(m || {})) mrr[cur] = Math.round(((mrr[cur] || 0) + v) * 100) / 100; };
    if (stripe.enabled() || mp.enabled()) {
      mrr = {};
      try {
        if (stripe.enabled()) addMrr((await stripeSummary()).mrr);
        if (mp.enabled()) addMrr((await mpSummary()).mrr);
      } catch (e) { mrr = { error: e.message }; }
    }
    return {
      count, users, marketing_opt_in: optIn,
      conversion: decided ? Math.round((clinics.filter((c) => ['active', 'past_due'].includes(c.subscription_status)).length / decided) * 1000) / 10 : null,
      signups_30d: signups.map((r) => ({ day: r.day, n: r.n })), recent, mrr, billing_enabled: stripe.enabled() || mp.enabled(), activation,
    };
  });

  // ---------- Financeiro (dados do Stripe) ----------
  let finCache = null; let finAt = 0;
  async function stripeSummary(force = false) {
    if (!force && finCache && Date.now() - finAt < 5 * 60e3) return finCache;
    const per = { day: 30, week: 52 / 12, month: 1, year: 1 / 12 };
    const subs = []; let starting_after;
    for (let page = 0; page < 10; page++) {
      const r = await stripe.request('GET', '/v1/subscriptions', { status: 'all', limit: 100, 'expand[]': 'data.items.data.price', starting_after });
      subs.push(...r.data); if (!r.has_more) break; starting_after = r.data[r.data.length - 1].id;
    }
    const mrr = {};
    for (const s of subs) {
      if (!['active', 'past_due'].includes(s.status)) continue;
      for (const it of s.items?.data || []) {
        const p = it.price || {}; const cur = (p.currency || 'brl').toUpperCase();
        const monthly = ((p.unit_amount || 0) / 100) * (it.quantity || 1) * (per[p.recurring?.interval] ?? 1) / (p.recurring?.interval_count || 1);
        mrr[cur] = Math.round(((mrr[cur] || 0) + monthly) * 100) / 100;
      }
    }
    const since = Math.floor(Date.now() / 1000) - 365 * 86400;
    const invoices = []; starting_after = undefined;
    for (let page = 0; page < 10; page++) {
      const r = await stripe.request('GET', '/v1/invoices', { status: 'paid', limit: 100, 'created[gte]': since, starting_after });
      invoices.push(...r.data); if (!r.has_more) break; starting_after = r.data[r.data.length - 1].id;
    }
    const names = Object.fromEntries((await sql.unsafe('SELECT stripe_customer_id, name FROM saas.clinics WHERE stripe_customer_id IS NOT NULL')).map((r) => [r.stripe_customer_id, r.name]));
    const byMonth = {};
    for (const i of invoices) {
      const m = new Date(i.created * 1000).toISOString().slice(0, 7); const cur = (i.currency || 'brl').toUpperCase();
      byMonth[m] = byMonth[m] || {}; byMonth[m][cur] = Math.round(((byMonth[m][cur] || 0) + i.amount_paid / 100) * 100) / 100;
    }
    finCache = {
      mrr,
      subscriptions: subs.reduce((acc, s) => ((acc[s.status] = (acc[s.status] || 0) + 1), acc), {}),
      revenue_by_month: Object.entries(byMonth).sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v })),
      recent_invoices: invoices.slice(0, 25).map((i) => ({ id: i.id, number: i.number, clinic: names[i.customer] || i.customer_email || i.customer, amount: i.amount_paid / 100, currency: (i.currency || 'brl').toUpperCase(), created: new Date(i.created * 1000).toISOString(), url: i.hosted_invoice_url })),
      fetched_at: new Date().toISOString(),
    };
    finAt = Date.now();
    return finCache;
  }
  // ---------- Financeiro (dados do Mercado Pago) ----------
  let mpCache = null; let mpAt = 0;
  async function mpSummary(force = false) {
    if (!force && mpCache && Date.now() - mpAt < 5 * 60e3) return mpCache;
    const all = [];
    for (let offset = 0; offset < 1000; offset += 100) {
      const r = await mp.request('GET', `/preapproval/search?limit=100&offset=${offset}`);
      const page = r.results || [];
      all.push(...page);
      if (page.length < 100) break;
    }
    const names = Object.fromEntries((await sql.unsafe('SELECT id, name FROM saas.clinics')).map((r) => [String(r.id), r.name]));
    const mrr = {}; const statuses = {};
    for (const p of all) {
      statuses[p.status] = (statuses[p.status] || 0) + 1;
      if (p.status !== 'authorized') continue;
      const ar = p.auto_recurring || {}; const cur = (ar.currency_id || 'BRL').toUpperCase();
      const freq = ar.frequency || 1;
      const monthly = (ar.transaction_amount || 0) * (ar.frequency_type === 'days' ? 30 / freq : 1 / freq);
      mrr[cur] = Math.round(((mrr[cur] || 0) + monthly) * 100) / 100;
    }
    mpCache = {
      mrr,
      subscriptions: { authorized: statuses.authorized || 0, paused: statuses.paused || 0, cancelled: statuses.cancelled || 0, pending: statuses.pending || 0 },
      active_list: all.filter((p) => ['authorized', 'paused'].includes(p.status)).slice(0, 50).map((p) => ({
        id: p.id, clinic: names[String(p.external_reference)] || p.payer_email || p.id, status: p.status,
        amount: p.auto_recurring?.transaction_amount || 0, currency: (p.auto_recurring?.currency_id || 'BRL').toUpperCase(),
        next_payment_date: p.next_payment_date || null,
      })),
      fetched_at: new Date().toISOString(),
    };
    mpAt = Date.now();
    return mpCache;
  }

  adminRoute('GET', '/api/admin/finance', async (ctx) => {
    const force = ctx.query.get('refresh') === '1';
    const out = { billing_enabled: stripe.enabled() || mp.enabled(), stripe_enabled: stripe.enabled(), mp_enabled: mp.enabled() };
    if (stripe.enabled()) Object.assign(out, await stripeSummary(force));
    if (mp.enabled()) { try { out.mercadopago = await mpSummary(force); } catch (e) { out.mercadopago = { error: e.message }; } }
    return out;
  });

  // ---------- Recebimentos das clínicas pelo Mercado Pago (taxas da plataforma) ----------
  // completa o registro central com pagamentos feitos antes dele existir (lidos das clínicas conectadas)
  async function backfillReceipts() {
    const { q } = require('./core');
    const list = await sql.unsafe(`SELECT c.id FROM saas.clinic_mp_accounts a JOIN saas.clinics c ON c.id=a.clinic_id
      WHERE NOT EXISTS (SELECT 1 FROM saas.platform_config WHERE key='_mp_receipts_backfill_' || c.id)`);
    for (const { id } of list) {
      const clinic = await getClinic(id); if (!clinic) continue;
      const rows = await withClinic(clinic, () => q.all("SELECT id, amount, platform_fee, method, paid_at, mp_payment_id FROM charges WHERE mp_payment_id IS NOT NULL AND status='pago'"));
      for (const r of rows) {
        await sql.unsafe(`INSERT INTO saas.mp_receipts(mp_payment_id, clinic_id, charge_id, amount, platform_fee, method, approved_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz) ON CONFLICT (mp_payment_id) DO NOTHING`, [r.mp_payment_id, id, r.id, r.amount, r.platform_fee || 0, r.method, `${r.paid_at}T12:00:00-03:00`]);
      }
      await sql.unsafe("INSERT INTO saas.platform_config(key, value_enc, updated_by) VALUES ($1, $2, 'sistema') ON CONFLICT (key) DO NOTHING", ['_mp_receipts_backfill_' + id, sealPlatform('1')]);
    }
  }
  adminRoute('GET', '/api/admin/receivables', async (ctx) => {
    await backfillReceipts();
    const months = Math.max(1, Math.min(60, Number(ctx.query.get('months')) || 12));
    const since = `now() - interval '${months} months'`;
    const [tot] = await sql.unsafe(`SELECT COUNT(*)::int n, COALESCE(SUM(amount),0)::float gross, COALESCE(SUM(platform_fee),0)::float fee, COALESCE(SUM(mp_fee),0)::float mp_fee,
      COUNT(*) FILTER (WHERE mp_fee IS NULL)::int mp_fee_unknown FROM saas.mp_receipts WHERE approved_at >= ${since}`);
    const byMonth = await sql.unsafe(`SELECT to_char(approved_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS month, COUNT(*)::int n, SUM(amount)::float gross, SUM(platform_fee)::float fee
      FROM saas.mp_receipts WHERE approved_at >= ${since} GROUP BY 1 ORDER BY 1`);
    const byClinic = await sql.unsafe(`SELECT c.id, c.name, COUNT(*)::int n, SUM(r.amount)::float gross, SUM(r.platform_fee)::float fee, MAX(r.approved_at) last
      FROM saas.mp_receipts r JOIN saas.clinics c ON c.id=r.clinic_id WHERE r.approved_at >= ${since} GROUP BY c.id, c.name ORDER BY fee DESC, gross DESC`);
    const recent = await sql.unsafe(`SELECT r.mp_payment_id, r.amount::float, r.platform_fee::float fee, r.mp_fee::float, r.method, r.approved_at, c.name clinic
      FROM saas.mp_receipts r JOIN saas.clinics c ON c.id=r.clinic_id WHERE r.approved_at >= ${since} ORDER BY r.approved_at DESC LIMIT 500`);
    const accounts = await sql.unsafe(`SELECT c.name clinic, a.nickname, a.email, a.connected_at, a.live_mode FROM saas.clinic_mp_accounts a JOIN saas.clinics c ON c.id=a.clinic_id ORDER BY a.connected_at DESC`);
    const pct = Number(String(config.get('MP_PLATFORM_FEE') || '0').replace(',', '.')) || 0;
    return { months, totals: tot, by_month: byMonth, by_clinic: byClinic, recent, accounts, fee_pct: pct, configured: !!(config.get('MP_CLIENT_ID') && config.get('MP_CLIENT_SECRET')) };
  });

  // ---------- Chaves de API e parâmetros ----------
  adminRoute('GET', '/api/admin/config', async () => config.describe());
  adminRoute('PUT', '/api/admin/config', async (ctx) => {
    const key = String(ctx.body.key || '');
    try { await config.set(key, ctx.body.value, ctx.admin.email); }
    catch (e) { throw new HttpError(e.status || 500, e.message); }
    await log(ctx, ctx.body.value ? 'alterou_config' : 'removeu_config', key); // o valor nunca vai para a auditoria
    if (key.startsWith('STRIPE_')) finCache = null;
    if (key.startsWith('MP_')) mpCache = null;
    return config.describe();
  });

  // ---------- E-mail (SMTP / Resend): situação e envio de teste ----------
  adminRoute('GET', '/api/admin/email/status', async () => mailer.status());
  // teste de conexão: conecta, protege a conexão e faz login, sem enviar e-mail
  adminRoute('POST', '/api/admin/email/verify', async (ctx) => {
    try {
      const r = await mailer.verify();
      await log(ctx, 'testou_conexao_email', r.provider, { ms: r.ms });
      return r;
    } catch (e) {
      await log(ctx, 'conexao_email_falhou', null, { erro: String(e.message).slice(0, 200) });
      if (e instanceof mailer.MailError) throw new HttpError(502, e.message);
      throw e;
    }
  });

  // ---------- Histórico de envios e rotina diária ----------
  adminRoute('GET', '/api/admin/email/log', async (ctx) => notify.recent(ctx.query.get('limit')));
  adminRoute('POST', '/api/admin/email/run-daily', async (ctx) => {
    const r = await runDaily();
    await log(ctx, 'rodou_emails_automaticos', null, { enviados: r.enviados, falhas: r.falhas });
    return r;
  });
  adminRoute('PUT', '/api/admin/email/templates/:key/enabled', async (ctx) => {
    try { await templates.setEnabled(ctx.params.key, !!ctx.body.enabled, ctx.admin.email); } catch (e) { throw new HttpError(e.status || 500, e.message); }
    await log(ctx, ctx.body.enabled ? 'ligou_email_automatico' : 'desligou_email_automatico', ctx.params.key);
    return (await templates.list()).find((t) => t.key === ctx.params.key);
  });

  // ---------- Modelos de e-mail ----------
  const tplError = (e) => { throw new HttpError(e.status || 500, e.message); };
  adminRoute('GET', '/api/admin/email/templates', async () => templates.list());
  adminRoute('PUT', '/api/admin/email/templates/:key', async (ctx) => {
    await templates.save(ctx.params.key, ctx.body, ctx.admin.email).catch(tplError);
    await log(ctx, 'alterou_modelo_email', ctx.params.key);
    return (await templates.list()).find((t) => t.key === ctx.params.key);
  });
  adminRoute('DELETE', '/api/admin/email/templates/:key', async (ctx) => {
    await templates.reset(ctx.params.key).catch(tplError);
    await log(ctx, 'restaurou_modelo_email', ctx.params.key);
    return (await templates.list()).find((t) => t.key === ctx.params.key);
  });
  adminRoute('POST', '/api/admin/email/templates/:key/preview', async (ctx) => {
    try { return templates.preview(ctx.params.key, ctx.body); } catch (e) { return tplError(e); }
  });
  // envia o modelo (como está na tela, mesmo sem salvar) com dados de exemplo
  adminRoute('POST', '/api/admin/email/templates/:key/test', async (ctx) => {
    const to = String(ctx.body.to || ctx.admin.email).trim();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || to.length > 200) throw new HttpError(400, 'Informe um e-mail válido');
    let msg;
    try { msg = templates.preview(ctx.params.key, ctx.body); } catch (e) { return tplError(e); }
    try {
      const r = await mailer.send({ to, subject: `[Teste] ${msg.subject}`, text: msg.text, html: msg.html });
      await log(ctx, 'testou_modelo_email', `${ctx.params.key} → ${to}`);
      return { ok: true, ...r };
    } catch (e) {
      if (e instanceof mailer.MailError) throw new HttpError(502, e.message);
      throw e;
    }
  });

  adminRoute('POST', '/api/admin/email/test', async (ctx) => {
    const to = String(ctx.body.to || ctx.admin.email).trim();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || to.length > 200) throw new HttpError(400, 'Informe um e-mail válido');
    const st = mailer.status();
    try {
      const r = await notify.sendTemplate('teste', { to, vars: { servico: st.detail || st.provider, admin: ctx.admin.name } });
      await log(ctx, 'testou_email', to, { servico: r.provider });
      return { ok: true, ...r };
    } catch (e) {
      await log(ctx, 'teste_email_falhou', to, { erro: String(e.message).slice(0, 200) });
      if (e instanceof mailer.MailError) throw new HttpError(502, e.message);
      throw e;
    }
  });

  // ---------- Usuários das clínicas e contatos de marketing ----------
  adminRoute('GET', '/api/admin/users', async () => {
    const clinics = await sql.unsafe('SELECT * FROM saas.clinics ORDER BY name');
    const mk = Object.fromEntries((await sql.unsafe('SELECT * FROM saas.marketing_contacts')).map((r) => [r.email, r]));
    const verified = Object.fromEntries((await sql.unsafe('SELECT email, email_verified_at FROM saas.user_index')).map((r) => [r.email, r.email_verified_at]));
    const out = [];
    for (const c of clinics) {
      let users = [];
      try {
        users = await withClinic(c, async () => {
          const { q } = require('./core');
          return q.all('SELECT name, email, role, active, last_login, created_at FROM users ORDER BY name');
        });
      } catch (e) { console.error('Usuários da clínica', c.id, e.message); }
      const access = clinicAccess(c);
      for (const u of users) {
        const m = mk[u.email];
        out.push({ ...u, clinic_id: c.id, clinic: c.name, clinic_status: access.mode === 'full' ? access.reason : access.mode, owner: u.email === c.owner_email, marketing: !!m?.opt_in, consent_at: m?.consent_at || null, email_verified: !!verified[u.email] });
      }
    }
    return out;
  });
  // Exporta SOMENTE quem aceitou receber marketing, com o link de descadastro de cada contato
  adminRoute('GET', '/api/admin/marketing/export', async (ctx) => {
    const rows = await sql.unsafe(`SELECT m.email, m.name, m.consent_at, c.name clinic FROM saas.marketing_contacts m
      LEFT JOIN saas.clinics c ON c.id=m.clinic_id WHERE m.opt_in ORDER BY m.consent_at`);
    await log(ctx, 'exportou_marketing', null, { contatos: rows.length });
    return rows.map((r) => ({ ...r, unsubscribe_url: unsubscribeUrl(r.email) }));
  });

  // ---------- Equipe da plataforma: administradores (acesso total) e funcionários (com cargo) ----------
  async function roleOrNull(v) {
    if (v === null || v === undefined || v === '' || v === 'admin') return null;
    const r = (await sql.unsafe('SELECT id, name FROM saas.admin_roles WHERE id=$1', [Number(v)]))[0];
    if (!r) throw new HttpError(400, 'Cargo não encontrado');
    return r;
  }
  // sempre precisa sobrar ao menos um administrador de acesso total ativo
  async function otherFullAdmins(id) {
    return (await sql.unsafe('SELECT COUNT(*) n FROM saas.admins WHERE active AND role_id IS NULL AND id<>$1', [id]))[0].n;
  }
  adminRoute('GET', '/api/admin/admins', async () => sql.unsafe(`SELECT a.id, a.name, a.email, a.active, a.created_at, a.last_login, a.totp_enabled, a.role_id, r.name role_name
    FROM saas.admins a LEFT JOIN saas.admin_roles r ON r.id=a.role_id ORDER BY a.role_id IS NOT NULL, a.name`));
  adminRoute('POST', '/api/admin/admins', async (ctx) => {
    const b = ctx.body; const name = String(b.name || '').trim().slice(0, 120); const email = String(b.email || '').trim().toLowerCase();
    if (!name) throw new HttpError(400, 'Nome é obrigatório');
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'E-mail inválido');
    validatePassword(b.password);
    if (String(b.password).length < 12) throw new HttpError(400, 'Use uma senha com pelo menos 12 caracteres');
    if ((await sql.unsafe('SELECT 1 FROM saas.admins WHERE email=$1', [email]))[0]) throw new HttpError(400, 'Já existe alguém da equipe com este e-mail');
    const role = await roleOrNull(b.role_id);
    const [a] = await sql.unsafe('INSERT INTO saas.admins(name, email, password_hash, role_id) VALUES ($1,$2,$3,$4) RETURNING id', [name, email, hashPassword(b.password), role?.id ?? null]);
    await log(ctx, role ? 'criou_funcionario' : 'criou_admin', email, role ? { cargo: role.name } : undefined);
    return { id: a.id };
  });
  adminRoute('PUT', '/api/admin/admins/:id', async (ctx) => {
    const id = Number(ctx.params.id); const b = ctx.body;
    const a = (await sql.unsafe('SELECT * FROM saas.admins WHERE id=$1', [id]))[0];
    if (!a) throw new HttpError(404, 'Pessoa não encontrada');
    const changes = {};
    if (b.name !== undefined) {
      const name = String(b.name || '').trim().slice(0, 120);
      if (!name) throw new HttpError(400, 'Nome é obrigatório');
      await sql.unsafe('UPDATE saas.admins SET name=$2 WHERE id=$1', [id, name]); changes.nome = name;
    }
    if (b.role_id !== undefined) {
      const role = await roleOrNull(b.role_id);
      if ((role?.id ?? null) !== (a.role_id ?? null)) {
        if (id === ctx.admin.id) throw new HttpError(400, 'Você não pode mudar o seu próprio cargo');
        if (!a.role_id && a.active && !(await otherFullAdmins(id))) throw new HttpError(400, 'É preciso manter pelo menos um administrador com acesso total');
        await sql.unsafe('UPDATE saas.admins SET role_id=$2 WHERE id=$1', [id, role?.id ?? null]);
        changes.cargo = role ? role.name : 'Administrador (acesso total)';
      }
    }
    if (b.active !== undefined) {
      if (id === ctx.admin.id && !b.active) throw new HttpError(400, 'Você não pode desativar o seu próprio acesso');
      if (!b.active && !a.role_id && !(await otherFullAdmins(id))) throw new HttpError(400, 'É preciso manter pelo menos um administrador com acesso total');
      await sql.unsafe('UPDATE saas.admins SET active=$2 WHERE id=$1', [id, !!b.active]);
      if (!b.active) await sql.unsafe('DELETE FROM saas.admin_sessions WHERE admin_id=$1', [id]);
      changes.ativo = !!b.active;
    }
    if (b.reset_2fa) {
      if (id === ctx.admin.id) throw new HttpError(400, 'Para desligar a sua própria verificação em duas etapas, use "Minha segurança".');
      await sql.unsafe('UPDATE saas.admins SET totp_secret_enc=NULL, totp_pending_enc=NULL, totp_enabled=false, totp_last_step=0, recovery_codes=NULL WHERE id=$1', [id]);
      await sql.unsafe('DELETE FROM saas.admin_sessions WHERE admin_id=$1', [id]);
      await log(ctx, 'zerou_2fa_de_admin', a.email);
    }
    if (b.password) {
      validatePassword(b.password);
      if (String(b.password).length < 12) throw new HttpError(400, 'Use uma senha com pelo menos 12 caracteres');
      if (id === ctx.admin.id && !checkPassword(String(b.current || ''), a.password_hash)) throw new HttpError(400, 'Senha atual incorreta');
      await sql.unsafe('UPDATE saas.admins SET password_hash=$2 WHERE id=$1', [id, hashPassword(b.password)]);
      await sql.unsafe('DELETE FROM saas.admin_sessions WHERE admin_id=$1', [id]);
      if (id === ctx.admin.id) await createSession(ctx.res, id, ctx.ip);
      changes.senha_redefinida = true;
    }
    await log(ctx, 'alterou_admin', a.email, changes);
    return { ok: true };
  });
  // qualquer pessoa da equipe troca a própria senha
  adminRoute('PUT', '/api/admin/me/password', async (ctx) => {
    const a = (await sql.unsafe('SELECT * FROM saas.admins WHERE id=$1', [ctx.admin.id]))[0];
    validatePassword(ctx.body.password);
    if (String(ctx.body.password).length < 12) throw new HttpError(400, 'Use uma senha com pelo menos 12 caracteres');
    if (!checkPassword(String(ctx.body.current || ''), a.password_hash)) throw new HttpError(400, 'Senha atual incorreta');
    await sql.unsafe('UPDATE saas.admins SET password_hash=$2 WHERE id=$1', [a.id, hashPassword(ctx.body.password)]);
    await sql.unsafe('DELETE FROM saas.admin_sessions WHERE admin_id=$1', [a.id]);
    await createSession(ctx.res, a.id, ctx.ip);
    await log(ctx, 'alterou_admin', a.email, { senha_redefinida: true });
    return { ok: true };
  });

  // ---------- Cargos ----------
  const roleView = (r) => ({ id: r.id, name: r.name, permissions: cleanPerms(JSON.parse(r.permissions || '[]')), members: Number(r.members || 0), created_at: r.created_at });
  adminRoute('GET', '/api/admin/roles', async () => ({
    permissions: PERMS.map(([key, label, help]) => ({ key, label, help })),
    roles: (await sql.unsafe('SELECT r.*, (SELECT COUNT(*) FROM saas.admins a WHERE a.role_id=r.id) members FROM saas.admin_roles r ORDER BY r.name')).map(roleView),
  }));
  function roleInput(b) {
    const name = String(b.name || '').trim().slice(0, 80);
    if (!name) throw new HttpError(400, 'Dê um nome ao cargo');
    const permissions = cleanPerms(b.permissions);
    if (!permissions.length) throw new HttpError(400, 'Marque pelo menos uma função para o cargo');
    return { name, permissions };
  }
  adminRoute('POST', '/api/admin/roles', async (ctx) => {
    const { name, permissions } = roleInput(ctx.body);
    if ((await sql.unsafe('SELECT 1 FROM saas.admin_roles WHERE lower(name)=lower($1)', [name]))[0]) throw new HttpError(400, 'Já existe um cargo com este nome');
    const [r] = await sql.unsafe('INSERT INTO saas.admin_roles(name, permissions) VALUES ($1,$2) RETURNING id', [name, JSON.stringify(permissions)]);
    await log(ctx, 'criou_cargo', name, { funcoes: permissions });
    return { id: r.id };
  });
  adminRoute('PUT', '/api/admin/roles/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const r = (await sql.unsafe('SELECT * FROM saas.admin_roles WHERE id=$1', [id]))[0];
    if (!r) throw new HttpError(404, 'Cargo não encontrado');
    const { name, permissions } = roleInput(ctx.body);
    if ((await sql.unsafe('SELECT 1 FROM saas.admin_roles WHERE lower(name)=lower($1) AND id<>$2', [name, id]))[0]) throw new HttpError(400, 'Já existe um cargo com este nome');
    await sql.unsafe('UPDATE saas.admin_roles SET name=$2, permissions=$3 WHERE id=$1', [id, name, JSON.stringify(permissions)]);
    await log(ctx, 'alterou_cargo', name, { funcoes: permissions });
    return { ok: true };
  });
  adminRoute('DELETE', '/api/admin/roles/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const r = (await sql.unsafe('SELECT * FROM saas.admin_roles WHERE id=$1', [id]))[0];
    if (!r) throw new HttpError(404, 'Cargo não encontrado');
    const n = (await sql.unsafe('SELECT COUNT(*) n FROM saas.admins WHERE role_id=$1', [id]))[0].n;
    if (n) throw new HttpError(409, `Este cargo está com ${n} pessoa(s). Mude o cargo delas antes de excluir.`);
    await sql.unsafe('DELETE FROM saas.admin_roles WHERE id=$1', [id]);
    await log(ctx, 'excluiu_cargo', r.name);
    return { ok: true };
  });
  adminRoute('GET', '/api/admin/audit', async () => sql.unsafe('SELECT * FROM saas.admin_audit ORDER BY id DESC LIMIT 500'));

  // limpeza de sessões administrativas vencidas (chamada junto com a limpeza geral)
  // ---------- Campanhas de e-mail marketing ----------
  const campaigns = require('./campaigns')({ adminRoute, log, clinicAccess, unsubscribeUrl, APP_BASE });

  return {
    cleanup: async () => { await ensureCore(); await sql.unsafe('DELETE FROM saas.admin_sessions WHERE expires_at < $1', [Date.now()]); },
    continueCampaigns: () => campaigns.continueAll(),
  };
};
