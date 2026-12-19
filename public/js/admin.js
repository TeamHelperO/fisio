// Área administrativa da PLATAFORMA (dono do SaaS).
// Mostra contas, assinaturas, métricas e contatos — nunca dados clínicos ou de pacientes.
import { h, icon, toast, $, loading, modal, buildForm, empty, money, fmtDate, fmtDT, confirmDialog, csvCell, downloadFile, brandLogo } from './ui.js';
import { get, post, put, del } from './api.js';
import { barChart } from './charts.js';
import { qrSvg } from './qr.js';
import { phoneField } from './phone.js';

const root = $('#root');
let me = null; let shell = null;

const A = (p) => `/admin${p}`;
const fmtTs = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
const pill = (tone, text) => h('span', { class: `badge ${tone}` }, text);
const money2 = (v, cur = 'BRL') => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: cur });

function accessPill(a, c) {
  if (a.mode === 'blocked') return pill('red', 'Suspensa');
  if (a.reason === 'trial') return pill('blue', `Teste · ${a.trial_days_left}d`);
  if (a.reason === 'subscription') return pill('green', c?.cancel_at_period_end ? 'Assinante · cancela no fim do período' : 'Assinante');
  if (a.reason === 'past_due') return pill('amber', 'Pagamento atrasado');
  if (a.reason === 'manual') return pill('teal', a.mode === 'full' ? 'Liberada manualmente' : 'Somente leitura (manual)');
  return pill('gray', a.reason === 'trial_ended' ? 'Teste encerrado' : 'Assinatura inativa');
}
function kpi(label, value, ic, sub, tone = '') {
  return h('div', { class: `card kpi ${tone}` }, h('div', { class: 'kpi-top' }, h('span', null, label), h('span', { class: 'kpi-ic' }, icon(ic, 16))),
    h('div', { class: 'kpi-val' }, value), sub ? h('div', { class: 'kpi-sub' }, sub) : null);
}
const table = (heads, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, heads.map((t) => h('th', null, t)))), h('tbody', null, rows)));
const card = (title, body, tools) => h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, title), tools || null), body);

// ---------------- Acesso ----------------
function authBox(form) {
  root.replaceChildren(h('div', { class: 'auth' },
    h('div', { class: 'auth-art' },
      brandLogo('Administração da plataforma', { size: 56 }),
      h('div', null, h('h1', null, 'Painel do dono da plataforma.'),
        h('p', null, 'Métricas, clínicas, assinaturas, chaves de API e contatos. Por política de privacidade, este painel não dá acesso a prontuários nem a dados de pacientes.')),
      h('small', { style: { color: '#7fa79c' } }, 'Acesso restrito. Todas as ações ficam registradas.')),
    h('div', { class: 'auth-form' }, form)));
}
function loginScreen() {
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username' });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Entrar');
  authBox(h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true;
    try {
      const r = await post(A('/login'), { email: email.value, password: pw.value });
      if (r.needs2fa) return twoFactorScreen(r.ticket);
      await boot();
    } catch (err) { toast(err.message, 'error'); btn.disabled = false; pw.select(); }
  } }, h('div', null, h('h2', null, 'Administração'), h('p', null, 'Entre com a sua conta de administrador da plataforma.')),
  h('label', { class: 'field' }, h('span', null, 'E-mail'), email), h('label', { class: 'field' }, h('span', null, 'Senha'), pw), btn,
  h('p', { class: 'auth-switch', style: { marginTop: '10px' } }, h('a', { href: '#/esqueci-senha', onclick: (e) => { e.preventDefault(); forgotScreen(email.value); } }, 'Esqueci minha senha')),
  h('p', { class: 'auth-switch' }, h('a', { href: '/app' }, '← Ir para o sistema das clínicas'))));
  setTimeout(() => email.focus(), 50);
}
// segunda etapa: código do app autenticador (ou código de recuperação)
function twoFactorScreen(ticket) {
  const code = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', maxLength: 12, style: { fontSize: '22px', letterSpacing: '.2em', textAlign: 'center' } });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Confirmar');
  let recovery = false;
  const label = h('span', null, 'Código de 6 dígitos do app autenticador');
  const switchLink = h('a', { href: '#', onclick: (e) => {
    e.preventDefault(); recovery = !recovery;
    label.textContent = recovery ? 'Código de recuperação (ex.: abcd-efgh)' : 'Código de 6 dígitos do app autenticador';
    switchLink.textContent = recovery ? 'Usar o app autenticador' : 'Perdi o celular: usar um código de recuperação';
    code.value = ''; code.inputMode = recovery ? 'text' : 'numeric'; code.style.letterSpacing = recovery ? '.05em' : '.2em'; code.focus();
  } }, 'Perdi o celular: usar um código de recuperação');
  authBox(h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true;
    try {
      const r = await post(A('/login/2fa'), { ticket, code: code.value });
      if (r.via === 'codigo_recuperacao') toast(`Código de recuperação usado. Restam ${r.recovery_left}.`, r.recovery_left <= 2 ? 'error' : 'ok');
      await boot();
    } catch (err) {
      toast(err.message, 'error'); btn.disabled = false; code.select();
      if (/acabou|de novo com e-mail/.test(err.message)) setTimeout(loginScreen, 1200);
    }
  } }, h('div', null, h('h2', null, 'Verificação em duas etapas'), h('p', null, 'Abra o app autenticador no celular e digite o código da Fision Admin.')),
  h('label', { class: 'field' }, label, code), btn,
  h('p', { class: 'auth-switch' }, switchLink),
  h('p', { class: 'auth-switch' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); loginScreen(); } }, '← Voltar'))));
  setTimeout(() => code.focus(), 50);
}

// esqueci minha senha (administrador)
function forgotScreen(prefill = '') {
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username', value: prefill });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Enviar link');
  const box = h('div');
  authBox(h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true;
    try { const r = await post(A('/password/forgot'), { email: email.value }); box.replaceChildren(h('div', { class: 'notice info' }, icon('check'), h('span', null, r.message))); btn.hidden = true; email.disabled = true; }
    catch (err) { toast(err.message, 'error'); btn.disabled = false; }
  } }, h('div', null, h('h2', null, 'Esqueci minha senha'), h('p', null, 'Informe o e-mail da sua conta de administrador. Enviaremos um link para criar uma nova senha.')),
  h('label', { class: 'field' }, h('span', null, 'E-mail'), email), btn, box,
  h('p', { class: 'auth-switch' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); history.replaceState(null, '', '#/'); loginScreen(); } }, '← Voltar para o login'))));
  setTimeout(() => email.focus(), 50);
}
async function resetScreen(token) {
  history.replaceState(null, '', '#/redefinir-senha');
  const back = () => { history.replaceState(null, '', '#/'); loginScreen(); };
  let info;
  try { info = await post(A('/password/check'), { token }); }
  catch (err) {
    authBox(h('div', { class: 'auth-box stack' }, h('div', null, h('h2', null, 'Link inválido')), h('div', { class: 'notice' }, icon('alert'), h('span', null, err.message)),
      h('button', { class: 'btn primary', onclick: () => forgotScreen() }, 'Pedir um novo link'), h('p', { class: 'auth-switch' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); back(); } }, '← Voltar para o login'))));
    return;
  }
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' }); const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Salvar nova senha');
  authBox(h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault();
    if (pw.value !== pw2.value) return toast('As duas senhas não são iguais', 'error');
    btn.disabled = true;
    try { await post(A('/password/reset'), { token, password: pw.value }); back(); toast('Senha alterada. Entre com a nova senha.'); }
    catch (err) { toast(err.message, 'error'); btn.disabled = false; }
  } }, h('div', null, h('h2', null, 'Criar nova senha'), h('p', null, `Administrador: ${info.email}`)),
  h('input', { type: 'email', autocomplete: 'username', value: info.email || '', hidden: true, readOnly: true }),
  h('label', { class: 'field' }, h('span', null, 'Nova senha'), pw, h('small', { class: 'help' }, 'Mínimo de 12 caracteres, com letras e números.')),
  h('label', { class: 'field' }, h('span', null, 'Repita a nova senha'), pw2), btn,
  h('small', { class: 'help' }, 'Todas as sessões abertas serão encerradas. A verificação em duas etapas, se ativa, continua valendo.')));
  setTimeout(() => pw.focus(), 50);
}

function setupScreen(enabled) {
  const f = { token: h('input', { class: 'input', type: 'password', autocomplete: 'off' }), name: h('input', { class: 'input' }), email: h('input', { class: 'input', type: 'email', autocomplete: 'username' }),
    password: h('input', { class: 'input', type: 'password', autocomplete: 'new-password' }), password2: h('input', { class: 'input', type: 'password', autocomplete: 'new-password' }) };
  authBox(h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault();
    if (f.password.value !== f.password2.value) return toast('As senhas não conferem', 'error');
    try { await post(A('/setup'), { token: f.token.value, name: f.name.value, email: f.email.value, password: f.password.value }); toast('Administrador criado'); await boot(); } catch (err) { toast(err.message, 'error'); }
  } }, h('div', null, h('h2', null, 'Primeiro acesso'), h('p', null, 'Crie a conta do administrador da plataforma.')),
  enabled ? null : h('div', { class: 'notice' }, icon('alert'), 'Cadastre a variável ADMIN_SETUP_TOKEN na Vercel e faça um novo deploy para liberar este passo.'),
  h('label', { class: 'field' }, h('span', null, 'Código de configuração (ADMIN_SETUP_TOKEN)'), f.token),
  h('label', { class: 'field' }, h('span', null, 'Seu nome'), f.name), h('label', { class: 'field' }, h('span', null, 'E-mail'), f.email),
  h('label', { class: 'field' }, h('span', null, 'Senha'), f.password, h('small', { class: 'help' }, 'Mínimo de 12 caracteres, com letras e números.')),
  h('label', { class: 'field' }, h('span', null, 'Confirmar senha'), f.password2),
  h('button', { class: 'btn primary', type: 'submit', disabled: !enabled }, 'Criar administrador e entrar')));
}

// ---------------- Layout ----------------
const NAV = [['dashboard', 'Dashboard', 'dashboard'], ['suporte', 'Conversas', 'send', 'Suporte'], ['opinioes', 'Sugestões e opiniões', 'file', 'Suporte'], ['whatsapp', 'WhatsApp da Fision', 'phone'], ['clinicas', 'Clínicas', 'users'], ['financeiro', 'Financeiro', 'wallet'], ['recebimentos', 'Recebimentos e taxas', 'receipt'], ['usuarios', 'Usuários e marketing', 'phone'], ['apis', 'APIs e integrações', 'settings'], ['emails', 'E-mails', 'file'], ['campanhas', 'Campanhas', 'trending'], ['afiliados', 'Afiliados', 'send'], ['cupons', 'Cupons', 'receipt'], ['planos', 'Planos', 'wallet'], ['admins', 'Equipe e cargos', 'shield'], ['auditoria', 'Registro de ações', 'history'], ['conta', 'Minha conta', 'settings']];
// o que cada pessoa pode abrir: administrador (acesso total) vê tudo; funcionário só o que o cargo libera
const PERM_OF = { opinioes: 'suporte' }; // páginas que usam a permissão de outra área
const can = (p) => !!me && (me.full || p === 'conta' || (p === 'clinicas' ? me.permissions.some((k) => k === 'clinicas' || k === 'clinicas_editar') : p !== 'admins' && me.permissions.includes(PERM_OF[p] || p)));
const homePage = () => NAV.map(([p]) => p).find(can) || 'conta';
function buildShell() {
  // itens com grupo (4º campo) aparecem como submenu, abaixo do título do grupo
  let lastGroup = null;
  const nav = h('nav', { class: 'nav' }, NAV.filter(([p]) => can(p)).flatMap(([p, l, ic, group]) => {
    const out = [];
    if (group && group !== lastGroup) out.push(h('div', { class: 'nav-group' }, icon(group === 'Suporte' ? 'send' : ic), h('span', { class: 'grow' }, group)));
    lastGroup = group || null;
    out.push(h('a', { href: `#/${p}`, 'data-path': p, class: group ? 'sub' : null, onclick: () => app.classList.remove('menu-open') }, group ? null : icon(ic), h('span', { class: 'grow' }, l)));
    return out;
  }));
  const content = h('main', { class: 'content', tabindex: '-1' });
  const initials = me.name.split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase();
  const app = h('div', { class: 'app' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, brandLogo('Administração', { size: 36 })),
      nav,
      h('div', { class: 'side-foot' }, h('div', { class: 'avatar' }, initials), h('div', { class: 'who' }, h('b', null, me.name), h('small', null, me.full ? 'Admin da plataforma' : (me.role_name || 'Equipe'))),
        h('button', { class: 'icon-btn', title: 'Sair', 'aria-label': 'Sair', onclick: async () => { try { await post(A('/logout')); } catch { /* ignora */ } me = null; shell = null; loginScreen(); } }, icon('logout')))),
    h('div', { class: 'main' },
      h('header', { class: 'topbar' }, h('button', { class: 'icon-btn', 'aria-label': 'Abrir menu', onclick: () => app.classList.toggle('menu-open') }, icon('menu', 22)), h('b', null, 'Administração')),
      h('div', { class: 'billing-banner admin-banner' }, icon('shield', 16), h('span', null, 'Área da plataforma: dados de conta e assinatura apenas. Prontuários e cadastros de pacientes não são acessíveis aqui.')),
      me.totp_enabled ? null : h('div', { class: 'billing-banner warn' }, icon('alert', 16), h('span', null, h('b', null, 'Proteja sua conta: '), 'a verificação em duas etapas é obrigatória. Ative abaixo para liberar o painel.')),
      content));
  root.replaceChildren(app);
  shell = { nav, content };
  const supLink = nav.querySelector('a[data-path="suporte"]');
  if (!supLink) { clearInterval(window.__supNav); window.__supNavRefresh = () => {}; return; }
  const supBadge = h('span', { class: 'nav-badge', hidden: true }); supLink.append(supBadge);
  const pollSup = async () => {
    if (!me || !me.totp_enabled || document.hidden) return;
    try { const n = (await get(A('/support/unread'))).unread; supBadge.hidden = !n; supBadge.textContent = n > 99 ? '99+' : String(n); } catch { /* sessão expirada */ }
  };
  pollSup(); clearInterval(window.__supNav); window.__supNav = setInterval(pollSup, 30000);
  window.__supNavRefresh = pollSup;
}

const PAGES = { dashboard, suporte, opinioes, whatsapp, clinicas, financeiro, recebimentos, usuarios, apis, emails, campanhas, afiliados, cupons, planos, admins, auditoria, conta };
let seq = 0;
async function router() {
  if (!me) return;
  if (!shell) buildShell();
  const page = location.hash.replace(/^#\/?/, '').split('?')[0] || homePage();
  shell.nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.path === page));
  const fn = PAGES[page]; const c = shell.content; const my = ++seq;
  if (!me.totp_enabled) {
    c.replaceChildren(loading());
    try {
      const card2fa = await securityCard();
      if (my === seq) c.replaceChildren(h('div', null, head('Ative a verificação em duas etapas', 'Obrigatória para todos os administradores da plataforma. Depois de ativar, o painel é liberado.'), card2fa));
    } catch (e) { if (my === seq) c.replaceChildren(h('div', { class: 'notice' }, icon('alert'), e.message || 'Erro ao carregar')); }
    return;
  }
  if (!fn) { c.replaceChildren(empty('Página não encontrada.')); return; }
  if (!can(page)) { c.replaceChildren(h('div', { class: 'notice' }, icon('shield'), h('div', null, 'O seu cargo não tem acesso a esta área. ', h('a', { href: `#/${homePage()}` }, 'Ir para o início'), '.'))); return; }
  c.replaceChildren(loading());
  const view = h('div');
  try { await fn(view); if (my === seq) { c.replaceChildren(view); window.scrollTo(0, 0); } }
  catch (e) { if (my === seq) c.replaceChildren(h('div', { class: 'notice' }, icon('alert'), e.message || 'Erro ao carregar')); }
}
window.addEventListener('hashchange', router);
window.addEventListener('fisio:logout', () => { if (me) { me = null; shell = null; toast('Sessão encerrada. Entre novamente.', 'error'); loginScreen(); } });
const head = (title, sub, tools) => h('div', { class: 'page-head' }, h('div', null, h('h1', null, title), sub ? h('p', null, sub) : null), tools || null);
const refresh = () => router();

// ---------------- Dashboard ----------------
async function dashboard(view) {
  const d = await get(A('/dashboard'));
  const mrrText = !d.billing_enabled ? 'Stripe não configurado' : d.mrr?.error ? 'Erro ao consultar Stripe'
    : Object.keys(d.mrr || {}).length ? Object.entries(d.mrr).map(([c, v]) => money2(v, c)).join(' + ') : money2(0);
  view.append(head('Dashboard', 'Visão geral da plataforma'),
    h('div', { class: 'kpis' },
      kpi('Clínicas', d.count.total, 'users', `${d.users} usuário(s) no total`),
      kpi('Em teste grátis', d.count.trial, 'clock', d.count.trial_ending_3d ? `${d.count.trial_ending_3d} terminam em até 3 dias` : 'nenhum terminando nos próximos dias', 'blue'),
      kpi('Assinantes', d.count.paying, 'check', d.conversion !== null ? `conversão de teste: ${d.conversion}%` : 'sem testes encerrados ainda', 'good'),
      kpi('Receita mensal recorrente', mrrText, 'wallet', 'MRR das assinaturas ativas (Stripe)', 'good'),
      kpi('Pagamento atrasado', d.count.past_due, 'alert', 'Stripe tentando cobrar novamente', d.count.past_due ? 'warn' : ''),
      kpi('Sem assinatura', d.count.readonly, 'eye', `${d.count.blocked} suspensa(s) manualmente`, d.count.readonly ? 'warn' : ''),
      kpi('Aceitam marketing', d.marketing_opt_in, 'phone', 'contatos com consentimento', 'blue')),
    h('div', { class: 'grid g2' },
      card('Novas clínicas — últimos 30 dias', h('div', { class: 'card-body' }, barChart(d.signups_30d.map((s) => ({ label: s.day.slice(8), value: s.n })), { height: 190 }))),
      card('Cadastros recentes', d.recent.length ? table(['Clínica', 'Responsável', 'Perfil', 'Criada', 'Situação'], d.recent.map((c) =>
        h('tr', null, h('td', null, h('b', null, c.name)), h('td', null, c.owner_email), h('td', { class: 'nowrap' }, perfilPill(c.perfil)), h('td', { class: 'nowrap' }, fmtDay(c.created_at)), h('td', null, accessPill(c.access, c)))))
        : empty('Nenhuma clínica cadastrada ainda.'), h('a', { class: 'btn sm', href: '#/clinicas' }, 'Ver todas'))),
    activationCard(d.activation));
}
// funil de ativação: de cada 100 cadastros dos últimos 30 dias, quantos chegaram a cada passo
function activationCard(a) {
  if (!a || !a.order?.length) return null;
  const pct = (n) => (a.total ? Math.round((n / a.total) * 100) : 0);
  const bar = (label, n, tone) => h('div', { class: 'funnel-row' },
    h('div', { class: 'funnel-label' }, label),
    h('div', { class: 'funnel-track' }, h('div', { class: `funnel-fill ${tone || ''}`, style: { width: `${Math.max(pct(n), n ? 2 : 0)}%` } })),
    h('div', { class: 'funnel-val' }, h('b', null, n), h('small', null, ` ${pct(n)}%`)));
  return h('div', { style: { marginTop: '16px' } }, card('Ativação — cadastros dos últimos 30 dias', h('div', { class: 'card-body' },
    a.total ? h('div', { class: 'funnel' },
      bar('Criaram a conta', a.total),
      a.order.map((k) => bar(a.labels[k] || k, a.steps[k] || 0)),
      bar(`Ativaram (${a.min} passos ou mais)`, a.activated, 'good'),
      bar('Assinaram', a.paid, 'good'))
      : empty('Nenhum cadastro nos últimos 30 dias.'),
    perfilTable(a.by_perfil),
    h('small', { class: 'help' }, 'Os passos são os do checklist "Primeiros passos" que aparece no início do sistema para o administrador da clínica. A conta conta como ativada ao concluir 3 passos; nessa hora o evento "AtivouConta" vai para o Pixel do Meta e o "ativou_conta" para o Google Analytics.'))));
}

// perfil escolhido no cadastro ("O que você é?" da /comece ou campo do cadastro)
const PERFIL_LABEL = { autonomo: 'Autônomo', clinica: 'Clínica com equipe', sem: 'Não informado' };
const perfilPill = (v) => (v ? pill(v === 'clinica' ? 'blue' : 'green', PERFIL_LABEL[v]) : h('small', { style: { color: 'var(--muted)' } }, '—'));

// cadastros dos últimos 30 dias por perfil: quantos ativaram e quantos assinaram
function perfilTable(bp) {
  const keys = ['autonomo', 'clinica', 'sem'].filter((k) => bp?.[k]?.total);
  if (!keys.length) return null;
  const pc = (n, t) => (t ? `${n} (${Math.round((n / t) * 100)}%)` : '0');
  return h('div', { style: { marginTop: '14px' } }, h('b', null, 'Por perfil'),
    table(['Perfil', 'Cadastros', 'Ativaram', 'Assinaram'], keys.map((k) => h('tr', null,
      h('td', null, perfilPill(k === 'sem' ? null : k), k === 'sem' ? h('span', null, ' Não informado') : null),
      h('td', { class: 'right' }, bp[k].total), h('td', { class: 'right' }, pc(bp[k].activated, bp[k].total)), h('td', { class: 'right' }, pc(bp[k].paid, bp[k].total))))));
}

// ---------------- Clínicas ----------------
async function clinicas(view) {
  const list = await get(A('/clinics?stats=1'));
  const search = h('input', { class: 'input', placeholder: 'Buscar por nome ou e-mail', style: { maxWidth: '280px' } });
  const status = h('select', { class: 'input', style: { width: 'auto' } }, [['', 'Todas'], ['trial', 'Em teste'], ['subscription', 'Assinantes'], ['past_due', 'Pagamento atrasado'], ['readonly', 'Sem assinatura'], ['blocked', 'Suspensas']].map(([v, l]) => h('option', { value: v }, l)));
  const perfil = h('select', { class: 'input', style: { width: 'auto' } }, [['', 'Todos os perfis'], ['autonomo', 'Autônomo'], ['clinica', 'Clínica com equipe'], ['sem', 'Perfil não informado']].map(([v, l]) => h('option', { value: v }, l)));
  const wrap = h('div');
  const match = (c) => {
    const t = search.value.trim().toLowerCase(); const s = status.value; const a = c.access;
    if (t && !`${c.name} ${c.owner_email}`.toLowerCase().includes(t)) return false;
    if (perfil.value && (c.perfil || 'sem') !== perfil.value) return false;
    if (!s) return true;
    if (s === 'blocked') return a.mode === 'blocked';
    if (s === 'readonly') return a.mode === 'readonly';
    return a.reason === s;
  };
  const render = () => {
    const rows = list.filter(match);
    wrap.replaceChildren(rows.length ? table(['Clínica', 'Responsável', 'Perfil', 'Situação', 'Teste até', 'Primeiros passos', 'Usuários', 'Pacientes', 'Atend. 30d', 'Último acesso', ''], rows.map((c) => h('tr', null,
      h('td', null, h('b', null, c.name), h('div', null, h('small', null, `#${c.id} · desde ${fmtDay(c.created_at)}`))), h('td', null, c.owner_email), h('td', { class: 'nowrap' }, perfilPill(c.perfil)), h('td', null, accessPill(c.access, c)),
      h('td', { class: 'nowrap' }, fmtDay(c.trial_ends_at)),
      h('td', { class: 'nowrap', title: c.onboarding.length ? `Feito: ${c.onboarding.join(', ')}` : 'Nenhum passo feito' }, `${c.onboarding.length}/5`, c.activated_at ? h('span', { style: { marginLeft: '6px' } }, pill('green', 'ativou')) : null),
      h('td', { class: 'right' }, c.stats?.users ?? '—'), h('td', { class: 'right' }, c.stats?.patients ?? '—'),
      h('td', { class: 'right' }, c.stats?.appts_30d ?? '—'), h('td', { class: 'nowrap' }, c.stats?.last_login ? fmtDT(c.stats.last_login.replace(' ', 'T')) : '—'),
      h('td', { class: 'actions' }, me.full || me.permissions.includes('clinicas_editar') ? h('button', { class: 'btn sm', onclick: () => manage(c) }, 'Gerenciar') : null)))) : empty('Nenhuma clínica encontrada.'));
  };
  const manage = (c) => {
    const days = h('input', { class: 'input', type: 'number', min: 1, max: 365, value: 7, style: { width: '90px' } });
    const access = h('select', { class: 'input' }, [['', 'Automático (pela assinatura/teste)'], ['full', 'Liberar acesso total'], ['readonly', 'Somente leitura'], ['blocked', 'Suspender acesso']].map(([v, l]) => h('option', { value: v, selected: (c.manual_access || '') === v }, l)));
    const nameIn = h('input', { class: 'input', value: c.name, maxlength: 160 });
    const perfilIn = h('select', { class: 'input' }, [['', 'Não informado'], ['autonomo', 'Fisioterapeuta autônomo'], ['clinica', 'Clínica com equipe']].map(([v, l]) => h('option', { value: v, selected: (c.perfil || '') === v }, l)));
    const phoneIn = phoneField({ value: c.stats?.phone || '' });
    const m = modal({ title: c.name, body: h('div', { class: 'stack' },
      h('div', { class: 'field' }, h('span', null, 'Dados da clínica'), h('div', { class: 'grid g2' },
        h('label', { class: 'field' }, h('span', null, 'Nome'), nameIn), h('label', { class: 'field' }, h('span', null, 'Telefone'), phoneIn.el),
        h('label', { class: 'field' }, h('span', null, 'Perfil'), perfilIn)),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => {
          const body = { name: nameIn.value, perfil: perfilIn.value };
          if (phoneIn.value() || c.stats?.phone) {
            if (!phoneIn.valid()) { phoneIn.focus(); return toast('Confira o telefone: número incompleto para o país escolhido', 'error'); }
            body.phone = phoneIn.value();
          }
          try { await put(A(`/clinics/${c.id}`), body); toast('Dados da clínica salvos'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
        } }, 'Salvar dados'))),
      h('div', { class: 'notice info' }, icon('shield'), h('div', null, 'Responsável: ', h('b', null, c.owner_email), ` · Pagamento: ${c.billing_provider === 'mercadopago' ? `Mercado Pago (${c.mp_preapproval_id})` : c.stripe_customer_id ? `Stripe (${c.stripe_customer_id})` : 'nenhum'} · Assinatura: ${c.subscription_status || 'nenhuma'}`)),
      h('div', { class: 'field' }, h('span', null, 'Estender o teste grátis'), h('div', { class: 'row' }, days, h('span', null, 'dias'), h('button', { class: 'btn', onclick: async () => {
        try { await put(A(`/clinics/${c.id}`), { extend_trial_days: Number(days.value) }); toast('Teste estendido'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Estender'))),
      h('label', { class: 'field' }, h('span', null, 'Acesso'), access, h('small', { class: 'help' }, 'Suspender encerra as sessões abertas da clínica. "Automático" volta a seguir o teste grátis e a assinatura.'))),
    actions: [h('button', { class: 'btn danger', style: { marginRight: 'auto' }, onclick: () => removeClinic(c, m) }, icon('trash', 15), 'Excluir clínica'), h('button', { class: 'btn primary', onclick: async () => {
      if (access.value === 'blocked' && !(await confirmDialog(`Suspender o acesso de "${c.name}"? Todos os usuários da clínica serão desconectados.`, { danger: true, okLabel: 'Suspender' }))) return;
      try { await put(A(`/clinics/${c.id}`), { manual_access: access.value }); toast('Acesso atualizado'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, 'Salvar acesso')] });
  };
  const removeClinic = (c, parent) => {
    const typed = h('input', { class: 'input', placeholder: c.name, autocomplete: 'off' });
    const go = h('button', { class: 'btn danger', disabled: true }, 'Excluir definitivamente');
    typed.oninput = () => { go.disabled = typed.value.trim() !== c.name; };
    const m = modal({ title: 'Excluir clínica', body: h('div', { class: 'stack' },
      h('div', { class: 'notice warn' }, icon('alert'), h('div', null, 'Isto apaga ', h('b', null, c.name), ' de forma definitiva: usuários, pacientes, prontuários, agenda, financeiro e arquivos. ', h('b', null, 'Não dá para desfazer.'), ' Se a clínica tem assinatura ativa, cancele antes no Stripe ou no Mercado Pago.')),
      h('label', { class: 'field' }, h('span', null, 'Para confirmar, digite o nome da clínica'), typed)),
    actions: [go] });
    go.onclick = async () => {
      go.disabled = true;
      try { await del(A(`/clinics/${c.id}`), { confirm_name: typed.value.trim() }); toast('Clínica excluída'); m.close(); parent.close(); refresh(); } catch (e) { toast(e.message, 'error'); go.disabled = false; }
    };
    setTimeout(() => typed.focus(), 50);
  };
  search.oninput = render; status.onchange = render; perfil.onchange = render;
  view.append(head('Clínicas', `${list.length} clínica(s) cadastrada(s). Contagens agregadas apenas — sem acesso a dados de pacientes.`),
    card('Lista de clínicas', wrap, h('div', { class: 'row' }, search, status, perfil)));
  render();
}

// ---------------- WhatsApp da Fision (número da plataforma) ----------------
async function whatsapp(view) {
  const d = await get(A('/whatsapp'));
  const tones = { open: ['green', 'Conectado'], connecting: ['amber', 'Aguardando QR'], close: ['gray', 'Desconectado'], caiu: ['red', 'Conexão caiu'] };
  view.append(head('WhatsApp da Fision', 'O número oficial da Fision: boas-vindas a cada cadastro, agenda do dia para quem pedir e lembretes e campanhas para quem aceitou receber.'));
  if (!d.configured) {
    view.append(h('div', { class: 'notice' }, icon('alert'), h('div', null, 'Primeiro cadastre o servidor da Evolution API (EVOLUTION_URL e EVOLUTION_API_KEY) em ', h('a', { href: '#/apis' }, 'APIs e integrações'), '.')));
    return;
  }
  const s30 = d.sent_30d || {};
  view.append(h('div', { class: 'kpis' },
    kpi('Conexão', (tones[d.state] || tones.close)[1], 'phone', d.phone ? `+${d.phone}` : 'nenhum número conectado', d.state === 'open' ? 'good' : 'warn'),
    kpi('Aceitaram novidades', d.counts.marketing, 'check', `de ${d.counts.total} com WhatsApp cadastrado`, 'good'),
    kpi('Agenda do dia ativada', d.counts.agenda, 'calendar', 'fisioterapeutas que pediram'),
    kpi('Enviadas em 30 dias', (s30.boas_vindas || 0) + (s30.acompanhamento || 0) + (s30.agenda || 0) + (s30.lembretes || 0) + (s30.campanhas || 0), 'send', `boas-vindas ${s30.boas_vindas || 0} · 3º dia ${s30.acompanhamento || 0} · agenda ${s30.agenda || 0} · lembretes ${s30.lembretes || 0} · campanhas ${s30.campanhas || 0}`)));

  // conexão (QR Code)
  const connBody = h('div', { class: 'card-body stack' });
  let poll = null;
  const stopPoll = () => { clearInterval(poll); poll = null; };
  const showQr = (r) => {
    if (r.state === 'open') { stopPoll(); toast('WhatsApp da Fision conectado'); refresh(); return; }
    connBody.replaceChildren(h('p', null, 'No celular do número da Fision: WhatsApp → Aparelhos conectados → Conectar um aparelho, e aponte para o código abaixo. O código muda a cada ~40 segundos.'),
      r.qr ? h('img', { src: r.qr, alt: 'QR Code do WhatsApp', style: { width: '260px', height: '260px', background: '#fff', borderRadius: '12px', padding: '8px' } }) : h('p', null, 'Gerando o QR Code…'),
      r.pairingCode ? h('p', null, 'Ou use o código de pareamento: ', h('b', null, r.pairingCode)) : null,
      h('div', null, h('button', { class: 'btn', onclick: () => { stopPoll(); refresh(); } }, 'Cancelar')));
  };
  const connect = async (btn) => {
    btn.disabled = true;
    try {
      const r = await post(A('/whatsapp/connect'));
      showQr(r);
      if (r.state !== 'open') poll = setInterval(async () => { if (!location.hash.startsWith('#/whatsapp')) return stopPoll(); try { showQr(await get(A('/whatsapp/qr'))); } catch { /* tenta de novo */ } }, 4000);
    } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
  };
  const testPhone = phoneField({});
  const testBtn = h('button', { class: 'btn' }, icon('send', 15), 'Enviar teste');
  testBtn.onclick = async () => {
    if (!testPhone.valid()) return toast('Informe o número completo', 'error');
    testBtn.disabled = true;
    try { await post(A('/whatsapp/test'), { phone: testPhone.value() }); toast('Mensagem de teste enviada'); } catch (e) { toast(e.message, 'error'); }
    testBtn.disabled = false;
  };
  if (d.state === 'open') {
    connBody.append(h('div', { class: 'notice ok' }, icon('check'), h('div', null, 'Conectado ao número ', h('b', null, `+${d.phone || '—'}`), d.connected_at ? ` desde ${fmtTs(d.connected_at)}` : '', '.')),
      h('div', { class: 'field' }, h('span', null, 'Enviar uma mensagem de teste'), h('div', { class: 'row', style: { flexWrap: 'wrap' } }, h('div', { style: { flex: '1', minWidth: '240px' } }, testPhone.el), testBtn)),
      h('div', null, h('button', { class: 'btn ghost', onclick: async () => {
        if (!(await confirmDialog('Desconectar o WhatsApp da Fision? Boas-vindas, agenda do dia, lembretes e campanhas param até conectar de novo.', { danger: true, okLabel: 'Desconectar' }))) return;
        try { await post(A('/whatsapp/disconnect')); toast('Desconectado'); refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Desconectar')));
  } else {
    const b = h('button', { class: 'btn primary' }, icon('phone', 15), d.state === 'connecting' ? 'Mostrar o QR Code' : d.state === 'caiu' ? 'Reconectar (ler o QR Code)' : 'Conectar o número da Fision');
    b.onclick = () => connect(b);
    if (d.state === 'caiu') connBody.append(h('div', { class: 'notice' }, icon('alert'), h('div', null, h('b', null, 'A conexão caiu no servidor da Evolution. '),
      'O número ', h('b', null, `+${d.phone || '—'}`), ' parou de enviar e de receber mensagens. Clique em "Reconectar" e leia o QR Code com o celular da Fision (WhatsApp → Aparelhos conectados). Antes, remova o aparelho antigo da lista, se ele ainda aparecer lá.')));
    connBody.append(h('p', null, 'Use um número exclusivo da Fision (de preferência WhatsApp Business). Ele vai mandar as mensagens automáticas e as campanhas para os fisioterapeutas.'),
      h('div', { class: 'notice' }, icon('alert'), h('div', null, 'O WhatsApp pode bloquear números que enviam muitas mensagens para quem não conhece o número. Por isso as mensagens saem uma a uma, com intervalo, e campanhas vão só para quem aceitou receber.')),
      h('div', null, b));
  }
  view.append(card('Conexão', connBody));

  // recebimento de mensagens (aviso da Evolution → Suporte → Conversas)
  if (d.state === 'open') {
    const recvBody = h('div', { class: 'card-body stack' }, loading());
    const fix = h('button', { class: 'btn primary' }, icon('settings', 15), 'Reconfigurar recebimento de mensagens');
    fix.onclick = async () => {
      fix.disabled = true;
      try { await post(A('/whatsapp/webhook/fix')); toast('Recebimento reconfigurado. Mande uma mensagem de teste para o número da Fision.'); await loadRecv(); }
      catch (e) { toast(e.message, 'error'); }
      fix.disabled = false;
    };
    // configuração à mão na própria Evolution (quando o servidor na frente dela recusa o "Reconfigurar")
    const manual = h('button', { class: 'btn' }, icon('copy', 15), 'Configurar direto na Evolution');
    manual.onclick = async () => {
      if (!await confirmDialog('Vamos gerar um endereço novo para você colar na Evolution. O endereço anterior deixa de funcionar, então configure o novo logo em seguida.', { title: 'Gerar o endereço do aviso?', okLabel: 'Gerar endereço' })) return;
      let r;
      try { r = await post(A('/whatsapp/webhook/manual')); } catch (e) { toast(e.message, 'error'); return; }
      const copy = (txt, what) => h('button', { class: 'btn sm', onclick: async () => { try { await navigator.clipboard.writeText(txt); toast(`${what} copiado`); } catch { toast('Não foi possível copiar', 'error'); } } }, 'Copiar');
      const line = (label, val, what) => h('div', null, h('div', null, h('b', null, label)), h('div', { class: 'row', style: { alignItems: 'center', gap: '8px' } }, h('code', { style: { wordBreak: 'break-all', flex: 1 } }, val), copy(val, what)));
      const curl = `curl -X POST "http://localhost:8080/webhook/set/${r.instance}" \\\n  -H "apikey: SUA_CHAVE_DA_EVOLUTION" -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ webhook: { enabled: true, url: r.url, byEvents: false, base64: false, events: r.events } })}'`;
      const m = modal({ title: 'Configurar o aviso direto na Evolution', body: h('div', { class: 'stack' },
        h('div', { class: 'notice' }, icon('alert'), h('div', null, 'Este endereço tem um código secreto: não compartilhe. Ele só aparece agora; se perder, gere outro.')),
        line('Instância', r.instance, 'Nome da instância'),
        line('URL do webhook', r.url, 'Endereço'),
        line('Eventos', r.events.join(', '), 'Lista de eventos'),
        h('p', { style: { margin: 0 } }, h('b', null, 'Pelo painel da Evolution (Manager): '), 'abra a instância → Eventos → Webhook. Ligue "Enabled", cole a URL, deixe "Webhook by events" e "Base64" desligados, marque MESSAGES_UPSERT e CONNECTION_UPDATE e salve.'),
        h('p', { style: { margin: 0 } }, h('b', null, 'Ou pelo terminal da VPS, direto na Evolution '), '(troque a porta, se não for 8080, e a chave):'),
        h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '8px' } }, h('pre', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', flex: 1, margin: 0, fontSize: '12px' } }, curl), copy(curl, 'Comando')),
        h('p', { style: { margin: 0 } }, 'Depois, mande uma mensagem para o número da Fision: ela deve aparecer em Suporte → Conversas, e o "Último aviso recebido" desta tela é atualizado.')),
        actions: [h('button', { class: 'btn primary', onclick: () => { m.close(); loadRecv(); } }, 'Pronto')] });
    };
    const loadRecv = async () => {
      let w;
      try { w = await get(A('/whatsapp/webhook')); } catch (e) { recvBody.replaceChildren(h('div', { class: 'notice' }, icon('alert'), e.message)); return; }
      const c = w.check;
      const problems = [];
      if (c?.error) problems.push(`Não foi possível consultar a Evolution: ${c.error}`);
      else if (c && !c.unsupported) {
        if (!c.found) problems.push('A Evolution não tem nenhum endereço de aviso configurado para este número.');
        else {
          if (!c.enabled) problems.push('O aviso está desligado na Evolution.');
          if (!c.right_address) problems.push(`O aviso aponta para outro endereço (${c.host || 'desconhecido'}), não para ${w.expected_host} com o código atual.`);
          if (!c.messages) problems.push('O aviso não inclui as mensagens recebidas (evento MESSAGES_UPSERT).');
        }
      }
      if (w.last_bad_hook_at && (!w.last_hook_at || new Date(w.last_bad_hook_at) > new Date(w.last_hook_at))) problems.push(`Chegaram avisos com um código antigo (último em ${fmtTs(w.last_bad_hook_at)}): eles são ignorados.`);
      recvBody.replaceChildren(
        h('p', { style: { margin: 0 } }, 'As mensagens que chegam no número da Fision aparecem em ', h('a', { href: '#/suporte' }, 'Suporte → Conversas'), ' (só para administradores com acesso total).'),
        h('p', { style: { margin: 0 } }, h('b', null, 'Último aviso recebido do WhatsApp: '), w.last_hook_at ? `${fmtTs(w.last_hook_at)}${w.last_hook_event ? ` (${w.last_hook_event})` : ''}` : 'nenhum desde esta atualização'),
        problems.length ? h('div', { class: 'notice' }, icon('alert'), h('div', null, h('b', null, 'Encontramos um problema: '), problems.map((p) => h('div', null, p)), h('div', null, 'Clique em "Reconfigurar recebimento de mensagens" (não precisa ler o QR Code de novo). Se der erro, use "Configurar direto na Evolution".')))
          : c?.unsupported ? h('div', { class: 'notice' }, icon('alert'), h('div', null, 'O servidor do WhatsApp não permite consultar o aviso daqui. Se as mensagens que chegam não aparecerem em Conversas, clique em "Reconfigurar recebimento de mensagens" e mande um teste para o número da Fision.'))
          : c && !c.error ? h('div', { class: 'notice ok' }, icon('check'), h('div', null, 'O aviso está configurado para este sistema. Se as mensagens não aparecerem, reconfigure mesmo assim e mande um teste.')) : null,
        h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, fix, manual));
    };
    view.append(h('div', { style: { height: '16px' } }), card('Recebimento de mensagens', recvBody));
    loadRecv();
  }

  // mensagens automáticas
  const st = d.settings;
  const vars = (list) => h('small', { class: 'help' }, 'Variáveis: ', list.map((v) => h('code', { style: { marginRight: '6px' } }, `{${v}}`)));
  const block = (title, when, cfg, list) => {
    const on = h('input', { type: 'checkbox', checked: cfg.on });
    const text = h('textarea', { class: 'input', rows: 5, maxlength: 1500, value: cfg.text });
    text.value = cfg.text;
    return { on, text, el: h('div', { class: 'wa-block' }, h('label', { class: 'terms-check', style: { color: 'var(--text)', fontWeight: 600 } }, on, h('span', null, title)), h('small', { class: 'muted' }, when), text, vars(list)) };
  };
  const W = block('Boas-vindas a cada novo cadastro', 'Sai logo depois do cadastro para o WhatsApp informado (mensagem de serviço, para todos).', st.welcome, ['nome', 'clinica', 'dias', 'link']);
  const CK = block('Acompanhamento no 3º dia de teste', 'Pergunta como está sendo usar o sistema e oferece suporte. Sai uma vez, entre 9h e 20h, para quem está no teste grátis (não vai para quem respondeu SAIR).', st.checkin, ['nome', 'clinica', 'dias', 'link']);
  const AT = block('Ajuda com os primeiros passos (1º ao 3º dia de teste)', 'Para quem ainda não ativou a conta (menos de 3 dos 5 primeiros passos): diz quantos passos faltam e oferece ajuda. Sai uma vez, entre 9h e 20h, a partir de 20 horas depois do cadastro (não vai para quem respondeu SAIR).', st.activation, ['nome', 'clinica', 'feitos', 'proximo', 'link']);
  const G = block('Agenda do dia', 'Todo dia de manhã, para quem ativou em Configurações → Minha conta. Só sai se houver atendimentos.', st.agenda, ['nome', 'data', 'agenda', 'total', 'clinica']);
  const AU = Object.fromEntries(Object.entries(st.auto).map(([k, cfg]) => [k, block(`Lembrete: ${d.auto_labels[k]}`, 'Só para quem aceitou receber novidades. Sai entre 9h e 20h, no máximo 1 lembrete por dia, com "responda SAIR" no final.', cfg, k === 'inactive' ? ['nome', 'clinica', 'dias', 'link'] : k === 'feedback_offer' ? ['nome', 'clinica', 'desconto', 'link'] : ['nome', 'clinica', 'link'])]));
  const saveMsgs = h('button', { class: 'btn primary' }, 'Salvar mensagens');
  saveMsgs.onclick = async () => {
    saveMsgs.disabled = true;
    try {
      await put(A('/whatsapp/settings'), { welcome: { on: W.on.checked, text: W.text.value }, checkin: { on: CK.on.checked, text: CK.text.value }, activation: { on: AT.on.checked, text: AT.text.value }, agenda: { on: G.on.checked, text: G.text.value },
        auto: Object.fromEntries(Object.entries(AU).map(([k, b]) => [k, { on: b.on.checked, text: b.text.value }])) });
      toast('Mensagens salvas');
    } catch (e) { toast(e.message, 'error'); }
    saveMsgs.disabled = false;
  };
  view.append(h('div', { style: { height: '16px' } }), card('Mensagens automáticas', h('div', { class: 'card-body stack' }, W.el, AT.el, CK.el, G.el, ...Object.values(AU).map((b) => b.el), h('div', null, saveMsgs))));

  // campanhas
  const cName = h('input', { class: 'input', maxlength: 120, placeholder: 'Ex.: Novidade: chat de suporte' });
  const cAud = h('select', { class: 'input' }, Object.entries(d.audiences).map(([k, l]) => h('option', { value: k }, l)));
  const cText = h('textarea', { class: 'input', rows: 5, maxlength: 1500, placeholder: 'Oi, {nome}! …' });
  // anexo (vídeo, imagem ou PDF): enviado em partes e guardado na Fision
  const mediaList = await get(A('/whatsapp/media')).catch(() => []);
  const mediaName = Object.fromEntries(mediaList.map((m) => [m.id, m.name]));
  let att = null;
  const attBox = h('div', { class: 'row', style: { gap: '10px', alignItems: 'center', flexWrap: 'wrap' } });
  const attMode = h('select', { class: 'input', style: { maxWidth: '520px' } },
    h('option', { value: 'arquivo' }, 'Como arquivo: o vídeo chega direto na conversa'),
    h('option', { value: 'link' }, 'Como link: a mensagem leva um link que abre o vídeo'));
  // o servidor na frente da Evolution libera o envio de arquivos? (consultado uma vez, ao escolher "arquivo")
  const mediaNote = h('div');
  let mediaOk; // undefined: ainda não consultado
  const checkMedia = async () => {
    if (attMode.value !== 'arquivo') return mediaNote.replaceChildren();
    if (mediaOk === undefined) {
      mediaNote.replaceChildren(h('small', { class: 'help' }, 'Verificando se o servidor do WhatsApp libera o envio de arquivos…'));
      try { mediaOk = (await get(A('/whatsapp/media-support'))).supported; } catch { mediaOk = null; }
    }
    if (attMode.value !== 'arquivo') return mediaNote.replaceChildren();
    mediaNote.replaceChildren(mediaOk === true ? h('div', { class: 'notice info' }, icon('check'), h('div', null, 'O servidor do WhatsApp libera o envio de arquivos. O vídeo vai direto na conversa.'))
      : mediaOk === false ? h('div', { class: 'notice' }, icon('alert'), h('div', null, h('b', null, 'O servidor do WhatsApp ainda bloqueia o envio de arquivos. '),
        'Enquanto a rota POST /message/sendMedia não for liberada no servidor que fica na frente da Evolution, a campanha com arquivo pausa sem enviar para ninguém. Libere a rota no servidor ou escolha "Como link".'))
        : h('div', { class: 'notice' }, icon('alert'), h('div', null, 'Não deu para confirmar se o servidor do WhatsApp libera o envio de arquivos. Confira se o WhatsApp da Fision está conectado.')));
  };
  attMode.onchange = checkMedia;
  const attModeRow = h('label', { class: 'field', hidden: true }, h('span', null, 'Como enviar o anexo'), attMode, mediaNote);
  const kb = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
  const drawAtt = (progress) => {
    attModeRow.hidden = !att;
    if (progress != null) return attBox.replaceChildren(h('div', { class: 'progress', style: { flex: '1', minWidth: '200px' } }, h('div', { class: 'progress-fill', style: { width: `${progress}%` } })), h('small', null, `Enviando… ${progress}%`));
    if (!att) return attBox.replaceChildren(attPick);
    attBox.replaceChildren(icon('file', 16), h('b', null, att.name), h('small', { class: 'muted' }, kb(att.size)),
      h('a', { href: `/v/${att.token}`, target: '_blank', rel: 'noopener', class: 'btn sm ghost' }, icon('eye', 14), 'Ver'),
      h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { att = null; drawAtt(); } }, 'Tirar anexo'));
  };
  const readPart = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
  const attPick = h('button', { class: 'btn', type: 'button' }, icon('download', 15), 'Anexar vídeo, imagem ou PDF');
  attPick.onclick = () => {
    const input = h('input', { type: 'file', accept: 'video/mp4,image/jpeg,image/png,application/pdf' });
    input.onchange = async () => {
      const f = input.files?.[0]; if (!f) return;
      const mime = f.type || (/\.mp4$/i.test(f.name) ? 'video/mp4' : /\.pdf$/i.test(f.name) ? 'application/pdf' : '');
      if (!['video/mp4', 'image/jpeg', 'image/png', 'application/pdf'].includes(mime)) return toast('Use um vídeo MP4, uma imagem JPG ou PNG, ou um PDF.', 'error');
      if (f.size > 16 * 1024 * 1024) return toast('O arquivo pode ter até 16 MB (limite do WhatsApp para vídeos).', 'error');
      try {
        drawAtt(0);
        const st = await post(A('/whatsapp/media'), { name: f.name, mime, size: f.size });
        for (let n = 0; n < st.parts; n++) {
          const data = await readPart(f.slice(n * st.part_size, Math.min(f.size, (n + 1) * st.part_size)));
          let tries = 0;
          for (;;) { try { await put(A(`/whatsapp/media/${st.id}/parts/${n}`), { data }); break; } catch (e) { if (++tries >= 3) throw e; } }
          drawAtt(Math.round(((n + 1) / st.parts) * 100));
        }
        att = await post(A(`/whatsapp/media/${st.id}/finish`));
        mediaName[att.id] = att.name;
        toast('Arquivo anexado'); drawAtt(); checkMedia();
      } catch (e) { toast(e.message, 'error'); att = null; drawAtt(); }
    };
    input.click();
  };
  drawAtt();
  const cSave = h('button', { class: 'btn primary' }, 'Salvar campanha');
  cSave.onclick = async () => {
    cSave.disabled = true;
    try { await post(A('/whatsapp/campaigns'), { name: cName.value, audience: cAud.value, text: cText.value, media_id: att?.id || null, media_mode: att ? attMode.value : null }); toast('Campanha salva. Confira e envie na lista abaixo.'); refresh(); }
    catch (e) { toast(e.message, 'error'); cSave.disabled = false; }
  };
  const ST = { rascunho: ['gray', 'Rascunho'], enviando: ['amber', 'Enviando'], pausada: ['blue', 'Pausada'], enviada: ['green', 'Enviada'] };
  const sendLoop = async (c) => {
    const pv = await get(A(`/whatsapp/campaigns/${c.id}/preview`));
    if (!pv.total) return toast('Ninguém neste público aceitou receber mensagens da Fision pelo WhatsApp.', 'error');
    const anexo = pv.media ? `\n\nAnexo: ${pv.media.name} (${pv.media.mode === 'arquivo' ? 'vai como arquivo dentro do WhatsApp' : 'vai como link'})` : '';
    const ok = await confirmDialog(`Enviar "${c.name}" para ${pv.total} pessoa(s)? Exemplo da mensagem:\n\n${pv.sample}${anexo}`, { okLabel: 'Enviar agora' });
    if (!ok) return;
    const bar = h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: { width: '0%' } }));
    const label = h('p', null, 'Enviando… mantenha esta página aberta. Se fechar, o envio continua na próxima rotina automática.');
    const m = modal({ title: `Enviando: ${c.name}`, body: h('div', { class: 'stack' }, label, bar), actions: [h('button', { class: 'btn', onclick: () => { stopped = true; m.close(); } }, 'Fechar')] });
    let stopped = false;
    while (!stopped) {
      let r;
      try { r = await post(A(`/whatsapp/campaigns/${c.id}/send`)); } catch (e) { toast(e.message, 'error'); break; }
      const pct = r.total ? Math.round(((r.sent + r.failed) / r.total) * 100) : 100;
      bar.firstChild.style.width = `${pct}%`;
      label.textContent = `${r.sent} enviada(s)${r.failed ? `, ${r.failed} falha(s)` : ''} de ${r.total}.`;
      if (r.done) { toast('Campanha enviada'); break; }
    }
    if (!stopped) setTimeout(() => { m.close(); refresh(); }, 1200);
  };
  const campRows = d.campaigns.map((c) => h('tr', null,
    h('td', null, h('b', null, c.name), h('div', null, h('small', { class: 'muted' }, c.text.slice(0, 90))),
      c.media_id ? h('div', null, h('small', null, `📎 ${mediaName[c.media_id] || 'anexo'} · ${c.media_mode === 'arquivo' ? 'como arquivo' : 'como link'}`)) : null), h('td', null, d.audiences[c.audience] || c.audience),
    h('td', null, pill(...(ST[c.status] || ['gray', c.status]))), h('td', { class: 'right nowrap' }, c.total ? `${c.sent}/${c.total}${c.failed ? ` (${c.failed} falha)` : ''}` : '—'),
    h('td', { class: 'nowrap' }, fmtTs(c.finished_at || c.started_at || c.created_at)),
    h('td', { class: 'actions nowrap' },
      c.status !== 'enviada' ? h('button', { class: 'btn sm primary', onclick: () => sendLoop(c) }, c.status === 'rascunho' ? 'Enviar' : 'Continuar') : null, ' ',
      c.status === 'enviando' ? h('button', { class: 'btn sm', onclick: async () => { await post(A(`/whatsapp/campaigns/${c.id}/pause`)); refresh(); } }, 'Pausar') : null, ' ',
      c.status !== 'enviando' ? h('button', { class: 'btn sm ghost', onclick: async () => { if (await confirmDialog(`Excluir a campanha "${c.name}"?`, { danger: true, okLabel: 'Excluir' })) { try { await del(A(`/whatsapp/campaigns/${c.id}`)); refresh(); } catch (e) { toast(e.message, 'error'); } } } }, 'Excluir') : null)));
  view.append(h('div', { style: { height: '16px' } }), card('Campanhas de remarketing', h('div', { class: 'card-body stack' },
    h('div', { class: 'notice info' }, icon('shield'), h('div', null, 'Só vão para quem aceitou receber novidades da Fision pelo WhatsApp (no cadastro ou em Minha conta). Toda mensagem termina com "responda SAIR", e quem responde sai na hora.')),
    h('div', { class: 'grid g2' }, h('label', { class: 'field' }, h('span', null, 'Nome da campanha (só para você)'), cName), h('label', { class: 'field' }, h('span', null, 'Para quem'), cAud)),
    h('label', { class: 'field' }, h('span', null, 'Mensagem'), cText, vars(['nome', 'clinica', 'link'])),
    h('div', { class: 'field' }, h('span', null, 'Anexo (opcional)'), attBox, h('small', { class: 'help' }, 'Vídeo MP4 (até 16 MB), imagem JPG/PNG ou PDF (até 3 MB). A mensagem acima vira a legenda.')),
    attModeRow,
    h('div', null, cSave),
    d.campaigns.length ? table(['Campanha', 'Público', 'Situação', 'Enviadas', 'Data', ''], campRows) : empty('Nenhuma campanha ainda.'))));

  // contatos
  const contacts = await get(A('/whatsapp/contacts'));
  view.append(h('div', { style: { height: '16px' } }), card(`Contatos (${contacts.length})`, contacts.length ? table(['Pessoa', 'Clínica', 'WhatsApp', 'Novidades', 'Agenda do dia'], contacts.map((c) => h('tr', null,
    h('td', null, c.name || '—'), h('td', null, c.clinic_name), h('td', { class: 'nowrap' }, c.phone),
    h('td', null, c.marketing ? pill('green', `Aceitou${c.marketing_at ? ` em ${fmtDay(c.marketing_at)}` : ''}`) : c.marketing_revoked_at ? pill('gray', `Saiu em ${fmtDay(c.marketing_revoked_at)}`) : pill('gray', 'Não aceitou')),
    h('td', null, c.agenda ? pill('blue', 'Ativada') : '—')))) : empty('Ninguém cadastrou WhatsApp ainda.')));
}

// ---------------- Sugestões e opiniões (submenu de Suporte) ----------------
const FB_KIND = { sugestao: 'Sugestão (menu Sugestões)', oferta: 'Pesquisa do cupom (6º dia)', teste: 'Como está sendo (teste)', nps: 'Nota 0 a 10', perdido: 'Por que não assinou' };
const FB_LABEL = { 1: '😞 1 · Muito ruim', 2: '😕 2 · Ruim', 3: '😐 3 · Regular', 4: '🙂 4 · Bom', 5: '😀 5 · Ótimo', '-': '—', bom: '😀 Gostando', medio: '😐 Mais ou menos', ruim: '😕 Não gostando', preco: 'Preço', funcao: 'Faltou função', tempo: 'Sem tempo de testar', outro_sistema: 'Usa outro sistema', outro: 'Outro motivo' };
async function opinioes(view) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const ymdLocal = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const from = h('input', { class: 'input', type: 'date', value: q.get('de') || ymdLocal(new Date(Date.now() - 30 * 86400e3)), style: { width: 'auto' } });
  const to = h('input', { class: 'input', type: 'date', value: q.get('ate') || ymdLocal(new Date()), style: { width: 'auto' } });
  const kind = h('select', { class: 'input', style: { width: 'auto' } }, [['', 'Todos os tipos'], ...Object.entries(FB_KIND)].map(([v, l]) => h('option', { value: v, selected: v === (q.get('tipo') || '') }, l)));
  const search = h('input', { class: 'input', placeholder: 'Buscar por clínica, pessoa ou texto', style: { minWidth: '220px', flex: '1' } });
  const quick = (days) => h('button', { type: 'button', class: 'btn sm ghost', onclick: () => {
    to.value = ymdLocal(new Date()); from.value = days ? ymdLocal(new Date(Date.now() - (days - 1) * 86400e3)) : ''; load();
  } }, days === 1 ? 'Hoje' : days ? `${days} dias` : 'Tudo');
  const csvBtn = h('button', { class: 'btn' }, icon('download', 16), 'Baixar CSV');
  const kpis = h('div', { class: 'kpis' });
  const listBox = h('div');
  let data = { items: [] };
  const rows = () => {
    const s = search.value.trim().toLowerCase();
    return data.items.filter((f) => !s || `${f.clinic_name || ''} ${f.user_name || ''} ${f.comment || ''}`.toLowerCase().includes(s));
  };
  const render = () => {
    const list = rows();
    const by = (k) => list.filter((f) => f.kind === k).length;
    const rated = list.filter((f) => ['sugestao', 'oferta'].includes(f.kind) && /^[1-5]$/.test(f.score)).map((f) => Number(f.score));
    kpis.replaceChildren(
      kpi('Sugestões', by('sugestao'), 'send', 'pelo menu Sugestões'),
      kpi('Pesquisas do cupom', by('oferta'), 'receipt', 'respondidas no 6º dia'),
      kpi('Nota média', rated.length ? (rated.reduce((a, n) => a + n, 0) / rated.length).toFixed(1).replace('.', ',') : '—', 'activity', rated.length ? `de 5 · ${rated.length} nota(s)` : 'sem notas no período'),
      kpi('NPS', data.nps === null || data.nps === undefined ? '—' : data.nps, 'trending', data.nps_answers ? `${data.nps_answers} resposta(s) de 0 a 10` : 'sem respostas no período'));
    listBox.replaceChildren(list.length ? table(['Data', 'Clínica', 'Pessoa', 'Tipo', 'Nota / resposta', 'Comentário'], list.map((f) => h('tr', null,
      h('td', { class: 'nowrap' }, fmtTs(f.created_at)), h('td', null, f.clinic_name || '—'), h('td', null, f.user_name || '—'), h('td', null, FB_KIND[f.kind] || f.kind),
      h('td', { class: 'nowrap' }, h('b', null, FB_LABEL[f.score] || f.score)), h('td', { style: { whiteSpace: 'pre-line', minWidth: '260px' } }, f.comment || '—'))))
      : empty('Nenhuma sugestão ou opinião neste período.'));
    csvBtn.disabled = !list.length;
  };
  const load = async () => {
    if (from.value && to.value && from.value > to.value) return toast('A data inicial é depois da final', 'error');
    const p = new URLSearchParams();
    if (from.value) p.set('de', from.value); if (to.value) p.set('ate', to.value); if (kind.value) p.set('tipo', kind.value);
    history.replaceState(null, '', `#/opinioes?${p}`);
    listBox.replaceChildren(loading());
    try { data = await get(A(`/feedback?${p}`)); render(); } catch (e) { listBox.replaceChildren(h('div', { class: 'notice' }, icon('alert'), e.message)); }
  };
  from.onchange = load; to.onchange = load; kind.onchange = load; search.oninput = render;
  csvBtn.onclick = () => {
    const list = rows();
    const lines = [['Data', 'Clínica', 'Pessoa', 'Tipo', 'Nota / resposta', 'Comentário'].map(csvCell).join(';'),
      ...list.map((f) => [fmtTs(f.created_at), f.clinic_name || '', f.user_name || '', FB_KIND[f.kind] || f.kind, FB_LABEL[f.score] || f.score, f.comment || ''].map(csvCell).join(';'))];
    const tag = `${from.value || 'inicio'}-a-${to.value || 'hoje'}`;
    downloadFile(`sugestoes-e-opinioes-${tag}.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  };
  view.append(head('Sugestões e opiniões', 'O que as clínicas mandam pelo menu Sugestões, as respostas da pesquisa do cupom (6º dia) e as opiniões dos e-mails da jornada.', csvBtn),
    kpis,
    h('div', { class: 'card', style: { marginBottom: '16px' } }, h('div', { class: 'card-body row', style: { flexWrap: 'wrap', gap: '8px', alignItems: 'center' } },
      h('span', null, 'De'), from, h('span', null, 'até'), to, quick(1), quick(7), quick(30), quick(0), kind, search)),
    card('Respostas', listBox));
  await load();
}

// ---------------- Suporte (chat com as clínicas) ----------------
const SUP_ST = { aberto: ['amber', 'Aguardando suporte'], respondido: ['blue', 'Aguardando cliente'], resolvido: ['green', 'Resolvido'] };
const supTime = (d) => { const t = new Date(d); return new Date().toDateString() === t.toDateString() ? t.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : t.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
async function suporte(view) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const waOn = !!me.full; // conversas do WhatsApp: só administrador com acesso total
  let filter = q.get('f') ?? 'ativos'; let canal = waOn ? (q.get('c') || 'todos') : 'sistema';
  let selected = q.get('id') ? (/^[sw]\d+$/.test(q.get('id')) ? q.get('id') : `s${q.get('id')}`) : null;
  let data = null; let wa = null; let lastId = 0;
  const listBox = h('div', { class: 'sp-list' });
  const convo = h('div', { class: 'sp-convo' });
  const search = h('input', { class: 'input', placeholder: 'Buscar por clínica, pessoa, número ou assunto' });
  const tabs = h('div', { class: 'sp-tabs' });
  const chans = h('div', { class: 'sp-tabs sp-chans' });
  const counts = h('div', { class: 'kpis' });
  const newBtn = waOn ? h('button', { class: 'btn primary', onclick: () => newChat() }, icon('phone', 16), 'Nova conversa no WhatsApp') : null;
  view.append(head('Conversas', waOn ? 'Chat de suporte do sistema (bolinha "Suporte") e mensagens do WhatsApp da Fision, num lugar só. Responda por aqui: a pessoa recebe no mesmo canal.' : 'Conversas abertas pela bolinha "Suporte" dentro do sistema. Responda por aqui: a pessoa vê a resposta no chat.', newBtn), counts,
    h('div', { class: 'sp-wrap card' }, h('div', { class: 'sp-side' }, h('div', { class: 'sp-side-top' }, waOn ? chans : null, tabs, search), listBox), convo));
  view.append(h('p', { class: 'help', style: { marginTop: '12px' } }, 'As sugestões das clínicas e as respostas das pesquisas ficam em ', h('a', { href: '#/opinioes' }, 'Suporte → Sugestões e opiniões'), '.'));

  const fmtPhone = (d) => { const s = String(d || ''); const m = s.match(/^55(\d{2})(\d{4,5})(\d{4})$/); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : s ? `+${s}` : ''; };
  const CH = { sistema: ['blue', 'Sistema'], whatsapp: ['green', 'WhatsApp'] };
  const items = () => {
    const sys = (data?.tickets || []).map((t) => ({ key: `s${t.id}`, channel: 'sistema', title: t.clinic_name || 'Clínica excluída', who: `${t.user_name || '—'} · ${t.subject}`,
      status: t.status, unread: t.unread, preview: t.preview, last: t.last_message_at, find: `${t.clinic_name} ${t.user_name} ${t.user_email} ${t.subject}` }));
    const ws = (wa?.chats || []).map((c) => ({ key: `w${c.id}`, channel: 'whatsapp', title: c.name || fmtPhone(c.phone) || 'Contato do WhatsApp', who: [fmtPhone(c.phone), c.clinic_name || 'sem clínica cadastrada'].filter(Boolean).join(' · '),
      status: c.status, unread: c.unread, preview: c.preview, last: c.last_message_at, find: `${c.name} ${c.phone} ${c.clinic_name}` }));
    return [...sys, ...ws].sort((a, b) => (a.status === 'resolvido') - (b.status === 'resolvido') || new Date(b.last) - new Date(a.last));
  };
  const matches = (t) => {
    if (canal !== 'todos' && t.channel !== canal) return false;
    if (filter === 'ativos' && t.status === 'resolvido') return false;
    if (['aberto', 'respondido', 'resolvido'].includes(filter) && t.status !== filter) return false;
    const s = search.value.trim().toLowerCase();
    return !s || String(t.find).toLowerCase().includes(s);
  };
  const renderList = () => {
    const pick = (o) => (canal === 'sistema' ? data.count[o] : canal === 'whatsapp' ? (wa?.count[o] || 0) : data.count[o] + (wa?.count[o] || 0));
    const c = { aberto: pick('aberto'), respondido: pick('respondido'), resolvido: pick('resolvido'), unread: pick('unread') };
    counts.replaceChildren(
      kpi('Aguardando suporte', c.aberto, 'alert', 'precisam de resposta', c.aberto ? 'warn' : ''),
      kpi('Aguardando cliente', c.respondido, 'clock', 'já respondidas', 'blue'),
      kpi('Resolvidas', c.resolvido, 'check', 'conversas encerradas', 'good'),
      kpi('Mensagens não lidas', c.unread, 'send', canal === 'whatsapp' ? 'no WhatsApp' : canal === 'sistema' ? 'no chat do sistema' : 'sistema + WhatsApp', c.unread ? 'warn' : ''));
    if (waOn) {
      const un = (k) => (k === 'sistema' ? data.count.unread : k === 'whatsapp' ? (wa?.count.unread || 0) : data.count.unread + (wa?.count.unread || 0));
      chans.replaceChildren(...[['todos', 'Todos os canais'], ['sistema', 'Sistema'], ['whatsapp', 'WhatsApp']].map(([k, l]) => h('button', { type: 'button', class: `sp-tab${canal === k ? ' on' : ''}`, onclick: () => { canal = k; renderList(); } },
        l, un(k) ? h('span', { class: 'nav-badge' }, un(k)) : null)));
    }
    tabs.replaceChildren(...[['ativos', `Em andamento (${c.aberto + c.respondido})`], ['aberto', `Aguardando suporte (${c.aberto})`], ['respondido', 'Aguardando cliente'], ['resolvido', 'Resolvidas'], ['todos', 'Todas']]
      .map(([k, l]) => h('button', { type: 'button', class: `sp-tab${filter === k ? ' on' : ''}`, onclick: () => { filter = k; renderList(); } }, l)));
    const rows = items().filter(matches);
    listBox.replaceChildren(rows.length ? h('ul', null, rows.map((t) => h('li', null, h('button', { type: 'button', class: `sp-item${t.key === selected ? ' on' : ''}${t.unread ? ' unread' : ''}`, onclick: () => open(t.key) },
      h('div', { class: 'sp-item-top' }, h('b', null, t.title), h('small', null, supTime(t.last))),
      h('div', { class: 'sp-item-who' }, t.who),
      h('div', { class: 'sp-item-sub' }, pill(...CH[t.channel]), pill(...(SUP_ST[t.status] || ['gray', t.status])), t.unread ? h('span', { class: 'nav-badge' }, t.unread) : null),
      t.preview ? h('p', null, t.preview.slice(0, 110)) : null)))) : empty('Nenhuma conversa aqui.'));
  };
  search.oninput = renderList;

  let msgsEl = null;
  const addMsgs = (msgs, isWa) => {
    const atEnd = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 80;
    for (const m of msgs) {
      if (m.id <= lastId) continue; lastId = m.id;
      const mine = isWa ? m.direction === 'out' : m.author === 'suporte';
      const who = isWa ? (mine ? (m.author_name || 'Fision') : (m.author_name || 'Contato')) : (mine ? `${m.author_name || 'Suporte'} (suporte)` : m.author_name || 'Cliente');
      msgsEl.append(h('div', { class: `sup-msg ${mine ? 'me' : 'them'}${isWa && mine && /^Automática/.test(m.author_name || '') ? ' auto' : ''}` },
        h('small', { class: 'sup-who' }, who), h('div', { class: 'sup-bubble' }, m.body), h('small', { class: 'sup-time' }, supTime(m.created_at))));
    }
    if (msgs.length && (atEnd || msgs.some((m) => (isWa ? m.direction === 'out' : m.author === 'suporte')))) msgsEl.scrollTop = msgsEl.scrollHeight;
  };
  const replyBox = (onSend) => {
    const input = h('textarea', { class: 'input', rows: 3, maxlength: 4000, placeholder: 'Escreva a resposta… (Enter envia, Shift+Enter quebra a linha)' });
    const go = async (resolve) => { const body = input.value.trim(); if (!body) return input.focus(); if (await onSend(body, resolve)) input.value = ''; };
    input.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(false); } };
    const el = h('div', { class: 'sp-reply' }, input, h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
      h('button', { class: 'btn', type: 'button', onclick: () => go(true) }, icon('check', 15), 'Enviar e resolver'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => go(false) }, icon('send', 15), 'Enviar')));
    return { el, input };
  };
  const statusSel = (cur, onChange) => {
    const s = h('select', { class: 'input', style: { width: 'auto' } }, Object.entries(SUP_ST).map(([k, [, l]]) => h('option', { value: k, selected: k === cur }, l)));
    s.onchange = () => onChange(s.value); return s;
  };
  async function open(key) {
    selected = key; lastId = 0; renderList();
    history.replaceState(null, '', `#/suporte?f=${filter}${waOn ? `&c=${canal}` : ''}&id=${key}`);
    convo.replaceChildren(loading());
    const isWa = key[0] === 'w'; const id = Number(key.slice(1));
    let r;
    try { r = await get(A(isWa ? `/wa-chats/${id}` : `/support/${id}`)); } catch (e) { convo.replaceChildren(h('div', { class: 'notice' }, icon('alert'), e.message)); return; }
    if (selected !== key) return;
    const it = isWa ? wa?.chats.find((x) => x.id === id) : data.tickets.find((x) => x.id === id); if (it?.unread) { it.unread = 0; renderList(); }
    window.__supNavRefresh?.();
    msgsEl = h('div', { class: 'sup-msgs sp-msgs' });
    if (!isWa) {
      const ticket = r.ticket;
      const status = statusSel(ticket.status, async (v) => { try { await put(A(`/support/${id}`), { status: v }); toast('Situação atualizada'); await reload(); } catch (e) { toast(e.message, 'error'); } });
      const rb = replyBox(async (body, resolve) => {
        try { const m = await post(A(`/support/${id}/messages`), { body, resolve }); addMsgs([m], false); toast(resolve ? 'Resposta enviada e conversa resolvida' : 'Resposta enviada'); await reload(); status.value = resolve ? 'resolvido' : 'respondido'; return true; }
        catch (e) { toast(e.message, 'error'); return false; }
      });
      convo.replaceChildren(...[
        h('div', { class: 'sp-convo-head' },
          h('div', null, h('h3', null, pill(...CH.sistema), ' ', ticket.subject),
            h('div', { class: 'sp-meta' }, h('span', null, icon('users', 14), h('b', null, ticket.user_name || '—'), ticket.user_email ? ` · ${ticket.user_email}` : ''),
              h('span', null, icon('dashboard', 14), ticket.clinic_name || 'Clínica excluída', ticket.clinic_id ? ` (#${ticket.clinic_id})` : ''),
              h('span', null, icon('clock', 14), `Aberta em ${fmtTs(ticket.created_at)}`))),
          status),
        r.others.length ? h('div', { class: 'sp-others' }, h('small', null, 'Outras conversas desta clínica: '),
          r.others.map((o) => h('button', { type: 'button', class: 'sp-chip', onclick: () => open(`s${o.id}`) }, `${o.subject} · ${fmtDay(o.created_at)}`))) : null,
        msgsEl, rb.el].filter(Boolean));
      addMsgs(r.messages, false); msgsEl.scrollTop = msgsEl.scrollHeight; rb.input.focus();
      return;
    }
    const chat = r.chat;
    const status = statusSel(chat.status, async (v) => { try { await put(A(`/wa-chats/${id}`), { status: v }); toast('Situação atualizada'); await reload(); } catch (e) { toast(e.message, 'error'); } });
    const rb = replyBox(async (body, resolve) => {
      try { const m = await post(A(`/wa-chats/${id}/messages`), { body, resolve }); if (m.id) addMsgs([m], true); toast(resolve ? 'Enviada pelo WhatsApp e conversa resolvida' : 'Enviada pelo WhatsApp'); await reload(); status.value = resolve ? 'resolvido' : 'respondido'; return true; }
      catch (e) { toast(e.message, 'error'); return false; }
    });
    convo.replaceChildren(...[
      h('div', { class: 'sp-convo-head' },
        h('div', null, h('h3', null, pill(...CH.whatsapp), ' ', chat.name || fmtPhone(chat.phone) || 'Contato do WhatsApp'),
          h('div', { class: 'sp-meta' }, h('span', null, icon('phone', 14), chat.phone ? h('b', null, fmtPhone(chat.phone)) : 'número não informado pelo WhatsApp'),
            h('span', null, icon('dashboard', 14), chat.clinic_name ? `${chat.clinic_name} (#${chat.clinic_id})` : 'Sem clínica cadastrada com este número'),
            h('span', null, icon('clock', 14), `Desde ${fmtTs(chat.created_at)}`))),
        status),
      wa && !wa.connected ? h('div', { class: 'notice', style: { margin: '0 16px' } }, icon('alert'), h('div', null, 'O WhatsApp da Fision está desconectado: dá para ler o histórico, mas não para responder. ', h('a', { href: '#/whatsapp' }, 'Conectar'))) : null,
      msgsEl, rb.el].filter(Boolean));
    addMsgs(r.messages, true); msgsEl.scrollTop = msgsEl.scrollHeight; rb.input.focus();
  }
  function newChat() {
    const phone = h('input', { class: 'input', inputmode: 'tel', placeholder: '(11) 98765-4321' });
    const text = h('textarea', { class: 'input', rows: 4, maxlength: 4000, placeholder: 'Mensagem' });
    const go = h('button', { class: 'btn primary' }, icon('send', 15), 'Enviar');
    const m = modal({ title: 'Nova conversa no WhatsApp', body: h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', null, 'Número'), phone, h('small', { class: 'help' }, 'Com DDD. Para fora do Brasil, comece com + e o código do país.')),
      h('label', { class: 'field' }, h('span', null, 'Mensagem'), text),
      h('small', { class: 'help' }, 'Sai pelo WhatsApp da Fision. Use para atendimento: mensagens em massa para quem não pediu podem bloquear o número.')),
    actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Voltar'), go] });
    go.onclick = async () => {
      go.disabled = true;
      try { const r = await post(A('/wa-chats'), { phone: phone.value, body: text.value }); m.close(); toast('Mensagem enviada'); if (canal === 'sistema') canal = 'todos'; await reload(); open(`w${r.id}`); }
      catch (e) { toast(e.message, 'error'); go.disabled = false; }
    };
  }
  async function reload() {
    const [d, w] = await Promise.all([get(A('/support')), waOn ? get(A('/wa-chats')).catch(() => null) : null]);
    data = d; wa = w; renderList();
  }
  const tick = async () => {
    if (!location.hash.startsWith('#/suporte')) { clearInterval(timer); return; }
    if (document.hidden) return;
    try {
      await reload();
      if (selected && msgsEl && msgsEl.isConnected) {
        const isWa = selected[0] === 'w';
        const r = await get(A(isWa ? `/wa-chats/${selected.slice(1)}?after=${lastId}` : `/support/${selected.slice(1)}?after=${lastId}`));
        addMsgs(r.messages, isWa); window.__supNavRefresh?.();
      }
    } catch { /* tenta de novo no próximo ciclo */ }
  };
  await reload();
  if (selected) open(selected); else convo.replaceChildren(h('div', { class: 'sp-placeholder' }, icon('send', 28), h('p', null, 'Escolha uma conversa à esquerda para ver as mensagens e responder.')));
  clearInterval(window.__supTimer); const timer = setInterval(tick, 8000); window.__supTimer = timer;
}

// ---------------- Afiliados (Indique e ganhe) ----------------
// ---------------- Cupons de desconto ----------------
// ---------------- Planos da assinatura ----------------
async function planos(view) {
  const d = await get(A('/plans'));
  const F = d.features;
  const today = new Date(); const minDate = new Date(today.getTime() + d.notice_days * 86400e3).toISOString().slice(0, 10);
  const planName = (id) => d.plans.find((p) => p.id === id)?.name || `#${id}`;
  const form = (p = {}) => {
    const f = {
      name: h('input', { class: 'input', value: p.name || '', maxlength: 40, placeholder: 'Ex.: Autônomo' }),
      price: h('input', { class: 'input', value: p.price != null ? String(p.price).replace('.', ',') : '', placeholder: 'Ex.: 69,90', inputmode: 'decimal' }),
      max_pros: h('input', { class: 'input', type: 'number', min: 1, value: p.max_pros ?? '', placeholder: 'Sem limite' }),
      description: h('input', { class: 'input', value: p.description || '', maxlength: 300, placeholder: 'Ex.: Para quem atende sozinho' }),
      sort: h('input', { class: 'input', type: 'number', value: p.sort ?? d.plans.length + 1 }),
      active: h('input', { type: 'checkbox', checked: p.active ?? true }),
      highlight: h('input', { type: 'checkbox', checked: !!p.highlight }),
    };
    const feats = Object.fromEntries(Object.keys(F).map((k) => [k, h('input', { type: 'checkbox', checked: p.id ? p.features.includes(k) : true })]));
    const body = h('div', { class: 'stack' },
      h('div', { class: 'form-grid cols-2' },
        h('label', { class: 'field' }, h('span', null, 'Nome do plano'), f.name),
        h('label', { class: 'field' }, h('span', null, 'Preço mensal (R$)'), f.price, p.id ? h('small', { class: 'help' }, 'Mudar o preço vale para novas assinaturas. Para quem já assina, use "Mudar plano dos assinantes".') : null),
        h('label', { class: 'field' }, h('span', null, 'Limite de profissionais'), f.max_pros, h('small', { class: 'help' }, 'Administradores e fisioterapeutas ativos. A recepção não conta. Vazio = sem limite.')),
        h('label', { class: 'field' }, h('span', null, 'Ordem na tela'), f.sort)),
      h('label', { class: 'field' }, h('span', null, 'Descrição curta'), f.description),
      h('div', { class: 'field' }, h('span', null, 'Recursos incluídos'),
        h('small', { class: 'help' }, 'Agenda, pacientes, prontuário, financeiro e recibos estão em todos os planos.'),
        h('div', { class: 'stack', style: { gap: '6px', marginTop: '6px' } }, Object.entries(F).map(([k, label]) => h('label', { class: 'terms-check' }, feats[k], h('span', null, label))))),
      h('label', { class: 'terms-check' }, f.highlight, h('span', null, 'Destacar como "Mais escolhido"')),
      h('label', { class: 'terms-check' }, f.active, h('span', null, 'Ativo (aparece para as clínicas escolherem)')));
    const save = h('button', { class: 'btn primary' }, p.id ? 'Salvar' : 'Criar plano');
    const m = modal({ title: p.id ? `Plano ${p.name}` : 'Novo plano', body, actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Voltar'), save] });
    save.onclick = async () => {
      save.disabled = true;
      const v = { name: f.name.value, price: f.price.value, max_pros: f.max_pros.value === '' ? null : f.max_pros.value, description: f.description.value, sort: f.sort.value,
        active: f.active.checked, highlight: f.highlight.checked, features: Object.keys(F).filter((k) => feats[k].checked) };
      try {
        if (p.id) await put(A(`/plans/${p.id}`), v); else await post(A('/plans'), v);
        toast(p.id ? 'Plano atualizado' : 'Plano criado'); m.close(); refresh();
      } catch (e) { toast(e.message, 'error'); save.disabled = false; }
    };
  };
  const remove = async (p) => {
    if (!(await confirmDialog(`Excluir o plano ${p.name}?`, { danger: true, okLabel: 'Excluir' }))) return;
    try { await del(A(`/plans/${p.id}`)); toast('Plano excluído'); refresh(); } catch (e) { toast(e.message, 'error'); }
  };
  // agenda a mudança dos assinantes (com aviso por e-mail e no sistema)
  const migrate = (from = 'sem_plano') => {
    const active = d.plans.filter((p) => p.active);
    if (!active.length) return toast('Crie e ative um plano primeiro', 'error');
    const fromSel = h('select', { class: 'input' }, h('option', { value: 'sem_plano', selected: from === 'sem_plano' }, `Assinantes sem plano (preço antigo) — ${d.legacy_subscribers}`),
      d.plans.map((p) => h('option', { value: p.id, selected: from === p.id }, `Plano ${p.name} — ${p.subscribers} assinante(s)`)));
    const toSel = h('select', { class: 'input' }, active.map((p) => h('option', { value: p.id }, `${p.name} — ${money2(p.price)}/mês`)));
    const at = h('input', { class: 'input', type: 'date', min: minDate, value: minDate });
    const body = h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', null, 'Quem muda'), fromSel),
      h('label', { class: 'field' }, h('span', null, 'Para o plano'), toSel),
      h('label', { class: 'field' }, h('span', null, 'A partir de'), at, h('small', { class: 'help' }, `No mínimo ${d.notice_days} dias a partir de hoje.`)),
      h('div', { class: 'notice' }, icon('alert'), h('div', null, 'Cada clínica recebe na hora um e-mail ("Mudança de plano ou preço") e vê o aviso em Configurações → Assinatura. Na data, o valor novo é aplicado no Stripe ou no Mercado Pago e os recursos passam a ser os do plano. Até lá, a clínica pode escolher outro plano ou cancelar.')));
    const go = h('button', { class: 'btn primary' }, 'Agendar e avisar');
    const m = modal({ title: 'Mudar plano dos assinantes', body, actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Voltar'), go] });
    go.onclick = async () => {
      go.disabled = true;
      try { const r = await post(A('/plans/migrate'), { from: fromSel.value === 'sem_plano' ? 'sem_plano' : Number(fromSel.value), to: Number(toSel.value), at: at.value }); toast(`${r.scheduled} clínica(s) avisada(s)`); m.close(); refresh(); }
      catch (e) { toast(e.message, 'error'); go.disabled = false; }
    };
  };
  const cancelPending = async (r) => {
    if (!(await confirmDialog(`Cancelar a mudança para o plano ${planName(r.plan_id)} em ${fmtDay(r.at)}? As ${r.clinics} clínica(s) continuam como estão. Elas já receberam o e-mail de aviso.`, { danger: true, okLabel: 'Cancelar mudança' }))) return;
    try { await post(A('/plans/cancel-migration'), { plan_id: r.plan_id }); toast('Mudança cancelada'); refresh(); } catch (e) { toast(e.message, 'error'); }
  };
  const featTxt = (p) => (p.features.length === Object.keys(F).length ? 'Todos os recursos' : p.features.length ? p.features.map((k) => F[k]).join(' · ') : 'Só o básico');
  view.append(head('Planos', 'Planos da assinatura: preço mensal, limite de profissionais e recursos. As clínicas escolhem em Configurações → Assinatura. No teste grátis tudo fica liberado.',
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => migrate() }, icon('trending', 16), 'Mudar plano dos assinantes'), h('button', { class: 'btn primary', onclick: () => form() }, icon('plus', 16), 'Novo plano'))),
  !d.plans.some((p) => p.active) ? h('div', { class: 'notice info' }, icon('clock'), 'Sem plano ativo, a assinatura continua como antes: um preço só (configurado em APIs e integrações) e todos os recursos liberados.') : null,
  d.legacy_subscribers ? h('div', { class: 'notice' }, icon('alert'), h('div', null, `${d.legacy_subscribers} clínica(s) assinam no preço antigo, sem plano (todos os recursos liberados). Use "Mudar plano dos assinantes" para passá-las a um plano, com aviso de ${d.notice_days} dias.`)) : null,
  d.pending.length ? card('Mudanças agendadas', table(['Para o plano', 'A partir de', 'Clínicas', ''], d.pending.map((r) => h('tr', null,
    h('td', null, h('b', null, planName(r.plan_id))), h('td', { class: 'nowrap' }, fmtDay(r.at)), h('td', { class: 'right' }, r.clinics),
    h('td', { class: 'actions' }, h('button', { class: 'btn sm ghost', onclick: () => cancelPending(r) }, 'Cancelar')))))) : null,
  h('div', { style: { height: '16px' } }),
  card('Planos', d.plans.length ? table(['Plano', 'Preço', 'Profissionais', 'Recursos', 'Assinantes', 'Situação', ''], d.plans.map((p) => h('tr', null,
    h('td', null, h('b', null, p.name), p.highlight ? h('span', { style: { marginLeft: '6px' } }, pill('purple', 'Mais escolhido')) : null, p.description ? h('div', null, h('small', { class: 'muted' }, p.description)) : null),
    h('td', { class: 'nowrap' }, `${money2(p.price)}/mês`), h('td', { class: 'right' }, p.max_pros ?? 'Sem limite'),
    h('td', { style: { maxWidth: '320px', fontSize: '12.5px' } }, featTxt(p)), h('td', { class: 'right' }, p.subscribers),
    h('td', null, p.active ? pill('green', 'Ativo') : pill('gray', 'Inativo')),
    h('td', { class: 'actions' }, h('button', { class: 'btn sm', onclick: () => form(p) }, 'Editar'),
      p.subscribers ? h('button', { class: 'btn sm ghost', onclick: () => migrate(p.id) }, 'Mudar assinantes') : h('button', { class: 'btn sm ghost', onclick: () => remove(p) }, 'Excluir')))))
    : empty('Nenhum plano criado ainda.', h('button', { class: 'btn primary', onclick: () => form() }, 'Criar o primeiro plano'))));
}

async function cupons(view) {
  const d = await get(A('/coupons'));
  const monthsTxt = (m) => (m === 0 ? 'todas as mensalidades' : m === 1 ? '1ª mensalidade' : `${m} primeiras mensalidades`);
  const KIND = { livre: ['blue', 'Código'], opiniao: ['purple', 'Opinião (6º dia)'] };
  const form = (c = {}) => {
    const f = {
      code: h('input', { class: 'input', value: c.code || '', maxlength: 30, placeholder: 'Ex.: BEMVINDO20', disabled: !!c.id, style: { textTransform: 'uppercase' } }),
      percent: h('input', { class: 'input', type: 'number', min: 1, max: 100, value: c.percent ?? 20 }),
      months: h('select', { class: 'input' }, [[1, 'Só a 1ª mensalidade'], [2, '2 primeiras mensalidades'], [3, '3 primeiras mensalidades'], [6, '6 primeiras mensalidades'], [12, '12 primeiras mensalidades'], [0, 'Todas as mensalidades (para sempre)']]
        .map(([v, l]) => h('option', { value: v, selected: (c.months ?? 1) === v }, l))),
      max_uses: h('input', { class: 'input', type: 'number', min: 1, value: c.max_uses ?? '', placeholder: 'Sem limite' }),
      expires_at: h('input', { class: 'input', type: 'date', value: c.expires_at || '' }),
      note: h('input', { class: 'input', value: c.note || '', maxlength: 200, placeholder: 'Ex.: parceria com o conselho regional' }),
      kind: h('select', { class: 'input' }, [['livre', 'Código que a clínica digita'], ['opiniao', 'Cupom da opinião (liberado no 6º dia ao responder a pesquisa)']].map(([v, l]) => h('option', { value: v, selected: (c.kind || 'livre') === v }, l))),
      active: h('input', { type: 'checkbox', checked: c.active ?? true }),
    };
    const body = h('div', { class: 'stack' },
      h('div', { class: 'form-grid cols-2' },
        h('label', { class: 'field' }, h('span', null, 'Código'), f.code, c.id ? h('small', { class: 'help' }, 'O código não muda depois de criado.') : null),
        h('label', { class: 'field' }, h('span', null, 'Desconto (%)'), f.percent),
        h('label', { class: 'field' }, h('span', null, 'Vale em'), f.months),
        h('label', { class: 'field' }, h('span', null, 'Limite de usos'), f.max_uses),
        h('label', { class: 'field' }, h('span', null, 'Válido até'), f.expires_at, h('small', { class: 'help' }, 'Vazio = sem data para acabar.')),
        h('label', { class: 'field' }, h('span', null, 'Tipo'), f.kind)),
      h('label', { class: 'field' }, h('span', null, 'Anotação interna'), f.note),
      h('label', { class: 'terms-check' }, f.active, h('span', null, 'Ativo (desmarque para pausar o cupom)')),
      h('small', { class: 'help' }, 'Só pode haver um cupom da opinião ativo: ao ativar outro, o anterior é pausado. Quem já ganhou um cupom continua com ele.'));
    const save = h('button', { class: 'btn primary' }, c.id ? 'Salvar' : 'Criar cupom');
    const m = modal({ title: c.id ? `Cupom ${c.code}` : 'Novo cupom', body, actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Voltar'), save] });
    save.onclick = async () => {
      save.disabled = true;
      const v = { percent: f.percent.value, months: f.months.value, max_uses: f.max_uses.value, expires_at: f.expires_at.value, note: f.note.value, kind: f.kind.value, active: f.active.checked };
      try {
        if (c.id) await put(A(`/coupons/${c.id}`), v); else await post(A('/coupons'), { ...v, code: f.code.value });
        toast(c.id ? 'Cupom atualizado' : 'Cupom criado'); m.close(); refresh();
      } catch (e) { toast(e.message, 'error'); save.disabled = false; }
    };
  };
  const toggle = async (c) => { try { await put(A(`/coupons/${c.id}`), { active: !c.active }); toast(c.active ? 'Cupom pausado' : 'Cupom ativado'); refresh(); } catch (e) { toast(e.message, 'error'); } };
  const remove = async (c) => {
    if (!(await confirmDialog(`Excluir o cupom ${c.code}? Clínicas que já tinham aplicado o cupom deixam de ter o desconto.`, { danger: true, okLabel: 'Excluir' }))) return;
    try { await del(A(`/coupons/${c.id}`)); toast('Cupom excluído'); refresh(); } catch (e) { toast(e.message, 'error'); }
  };
  const offer = d.coupons.find((c) => c.kind === 'opiniao' && c.active);
  const st = d.stats;
  view.append(head('Cupons', 'Descontos na assinatura da Fision. A clínica digita o código em Configurações → Assinatura; o cupom da opinião é liberado sozinho para quem responde a pesquisa no teste grátis.',
    h('button', { class: 'btn primary', onclick: () => form() }, icon('plus', 16), 'Novo cupom')),
  h('div', { class: 'kpis' },
    kpi('Cupom da opinião', offer ? `${offer.percent}%` : 'Desligado', 'send', offer ? `${offer.code} · ${monthsTxt(offer.months)}` : 'ative um cupom do tipo opinião', offer ? 'good' : 'warn'),
    kpi('Pesquisas respondidas', st.answered, 'users', 'clínicas que ganharam o cupom da opinião'),
    kpi('Assinaram com o cupom', st.converted, 'wallet', st.answered ? `${Math.round((st.converted / st.answered) * 100)}% de quem respondeu` : 'ainda sem respostas', st.converted ? 'good' : ''),
    kpi('Sugestões recebidas', st.suggestions, 'file', 'veja em Suporte → Opiniões')),
  card('Como funciona o cupom da opinião', h('div', { class: 'card-body stack' },
    h('p', { style: { margin: 0 } }, `No ${d.offer_from_day}º dia de conta, quem está no teste grátis e ainda não assinou recebe o convite: um aviso no topo do sistema, um e-mail e uma mensagem no WhatsApp da Fision (para quem aceitou receber). Ao responder a pesquisa em "Sugestões" (nota, o que gosta e o que melhorar), o cupom é aplicado sozinho na assinatura da clínica.`),
    h('small', { class: 'help' }, 'O e-mail e a mensagem de WhatsApp podem ser editados em E-mails ("Opinião com desconto") e em WhatsApp da Fision. Para desligar a campanha, pause o cupom da opinião.'))),
  h('div', { style: { height: '16px' } }),
  card('Cupons', d.coupons.length ? table(['Código', 'Desconto', 'Tipo', 'Usos', 'Aplicados (não pagos)', 'Validade', 'Situação', ''], d.coupons.map((c) => h('tr', null,
    h('td', null, h('code', null, c.code), c.note ? h('div', null, h('small', { class: 'muted' }, c.note)) : null),
    h('td', { class: 'nowrap' }, h('b', null, `${c.percent}%`), h('div', null, h('small', null, monthsTxt(c.months)))),
    h('td', null, pill(...(KIND[c.kind] || ['gray', c.kind]))),
    h('td', { class: 'right' }, c.max_uses ? `${c.uses} / ${c.max_uses}` : c.uses),
    h('td', { class: 'right' }, c.pending),
    h('td', { class: 'nowrap' }, c.expires_at ? fmtDay(`${c.expires_at}T12:00:00`) : 'Sem prazo'),
    h('td', null, c.active ? pill('green', 'Ativo') : pill('gray', 'Pausado')),
    h('td', { class: 'actions nowrap' }, h('button', { class: 'btn sm', onclick: () => form(c) }, 'Editar'), ' ',
      h('button', { class: 'btn sm ghost', onclick: () => toggle(c) }, c.active ? 'Pausar' : 'Ativar'), ' ',
      c.uses ? null : h('button', { class: 'btn sm ghost', title: 'Excluir', onclick: () => remove(c) }, icon('trash', 14)))))) : empty('Nenhum cupom criado.')));
}

async function afiliados(view) {
  const d = await get(A('/affiliates'));
  const pct = (n) => `${String(Number(n || 0).toFixed(2)).replace(/\.?0+$/, '').replace('.', ',')}%`;
  const rateIn = h('input', { class: 'input', type: 'text', inputmode: 'decimal', value: d.rate ? String(d.rate).replace('.', ',') : '', placeholder: 'Ex.: 30', style: { width: '110px' } });
  const saveRate = h('button', { class: 'btn primary' }, 'Salvar taxa');
  saveRate.onclick = async () => {
    saveRate.disabled = true;
    try { const r = await put(A('/affiliate-rate'), { rate: rateIn.value }); toast(r.rate ? `Taxa padrão: ${pct(r.rate)}` : 'Programa de afiliados desligado'); refresh(); } catch (e) { toast(e.message, 'error'); saveRate.disabled = false; }
  };
  const tot = d.commissions.reduce((a, m) => { if (m.status === 'pendente') a.p += m.amount; if (m.status === 'paga') a.g += m.amount; return a; }, { p: 0, g: 0 });
  const ex = d.price && d.rate ? `${d.plan_name ? `No plano ${d.plan_name} (${money2(d.price)}), o mais barato` : `Com a assinatura a ${money2(d.price)}`}, cada indicação que assinar rende ${money2((d.price * d.rate) / 100)} ao afiliado.` : '';

  const editAff = (a) => {
    const own = h('input', { class: 'input', type: 'text', inputmode: 'decimal', value: a.rate === null ? '' : String(a.rate).replace('.', ','), placeholder: `Padrão (${pct(d.rate)})`, style: { width: '160px' } });
    const active = h('input', { type: 'checkbox', checked: a.active });
    const m = modal({ title: a.clinic_name, body: h('div', { class: 'stack' },
      h('div', { class: 'notice info' }, icon('shield'), h('div', null, 'Responsável: ', h('b', null, a.owner_email), h('br'), 'Link: ', h('code', null, a.link), h('br'), 'Chave Pix: ', a.pix_key ? h('b', null, a.pix_key) : 'não informada')),
      h('label', { class: 'field' }, h('span', null, 'Taxa própria deste afiliado (%)'), own, h('small', { class: 'help' }, 'Deixe vazio para usar a taxa padrão do programa. Vale para as próximas comissões.')),
      h('label', { class: 'terms-check' }, active, h('span', null, 'Link ativo (desmarque para pausar: novos cadastros e pagamentos deixam de gerar comissão)'))),
    actions: [h('button', { class: 'btn primary', onclick: async () => {
      try { await put(A(`/affiliates/${a.clinic_id}`), { rate: own.value, active: active.checked }); toast('Afiliado atualizado'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, 'Salvar')] });
  };
  const ST = { pendente: ['amber', 'A pagar'], paga: ['green', 'Paga'], cancelada: ['gray', 'Cancelada'] };
  const setStatus = async (c, status) => {
    if (status === 'cancelada' && !(await confirmDialog(`Cancelar a comissão de ${money2(c.amount)} de "${c.affiliate_name}"?`, { danger: true, okLabel: 'Cancelar comissão' }))) return;
    if (status === 'paga' && !(await confirmDialog(`Confirmar que você pagou ${money2(c.amount)} para "${c.affiliate_name}"${c.pix_key ? ` (Pix: ${c.pix_key})` : ''}?`, { okLabel: 'Marcar como paga' }))) return;
    try { await put(A(`/commissions/${c.id}`), { status }); toast('Comissão atualizada'); refresh(); } catch (e) { toast(e.message, 'error'); }
  };
  const only = h('select', { class: 'input', style: { width: 'auto' } }, [['', 'Todas'], ['pendente', 'A pagar'], ['paga', 'Pagas'], ['cancelada', 'Canceladas']].map(([v, l]) => h('option', { value: v }, l)));
  const commWrap = h('div');
  const renderComm = () => {
    const rows = d.commissions.filter((c) => !only.value || c.status === only.value);
    commWrap.replaceChildren(rows.length ? table(['Data', 'Afiliado', 'Clínica indicada', '1º pagamento', 'Taxa', 'Comissão', 'Situação', ''], rows.map((c) => h('tr', null,
      h('td', { class: 'nowrap' }, fmtDay(c.created_at)), h('td', null, c.affiliate_name || '—', c.pix_key ? h('div', null, h('small', { class: 'muted' }, `Pix: ${c.pix_key}`)) : null),
      h('td', null, c.referred_name || '—'), h('td', { class: 'right nowrap' }, money2(c.payment_value)), h('td', { class: 'right' }, pct(c.rate)),
      h('td', { class: 'right nowrap' }, h('b', null, money2(c.amount))), h('td', null, pill(...(ST[c.status] || ['gray', c.status])), c.paid_at ? h('div', null, h('small', null, fmtDay(c.paid_at))) : null),
      h('td', { class: 'actions nowrap' }, c.status === 'pendente' ? [h('button', { class: 'btn sm primary', onclick: () => setStatus(c, 'paga') }, 'Marcar paga'), ' ', h('button', { class: 'btn sm ghost', onclick: () => setStatus(c, 'cancelada') }, 'Cancelar')]
        : h('button', { class: 'btn sm ghost', onclick: () => setStatus(c, 'pendente') }, 'Voltar para a pagar'))))) : empty('Nenhuma comissão ainda.'));
  };
  only.onchange = renderComm;

  view.append(head('Afiliados', 'Clínicas que indicam a Fision pelo link de convite (Configurações → Indique e ganhe) e as comissões do 1º pagamento de cada indicação.'),
    h('div', { class: 'kpis' },
      kpi('Taxa padrão', d.rate ? pct(d.rate) : 'Desligado', 'send', d.rate ? 'sobre o 1º pagamento' : 'defina uma taxa para ligar o programa', d.rate ? 'good' : 'warn'),
      kpi('Afiliados', d.affiliates.length, 'users', `${d.affiliates.reduce((a, x) => a + x.signups, 0)} cadastro(s) por indicação`),
      kpi('A pagar', money2(tot.p), 'wallet', 'comissões pendentes', tot.p ? 'warn' : ''),
      kpi('Já pago', money2(tot.g), 'receipt', 'total pago aos afiliados', 'good')),
    card('Taxa do programa', h('div', { class: 'card-body stack' },
      h('p', null, 'Porcentagem que o afiliado ganha sobre o ', h('b', null, 'primeiro pagamento'), ' de cada clínica que criar a conta pelo link dele e assinar. Renovações não geram nova comissão. Deixe vazio para desligar o programa (a aba some das clínicas).'),
      h('div', { class: 'row' }, rateIn, h('span', null, '%'), saveRate), ex ? h('small', { class: 'help' }, ex) : null)),
    h('div', { style: { height: '16px' } }),
    card('Afiliados', d.affiliates.length ? table(['Clínica', 'Código', 'Taxa', 'Cadastros', 'Assinaram', 'A pagar', 'Pago', 'Situação', ''], d.affiliates.map((a) => h('tr', null,
      h('td', null, h('b', null, a.clinic_name), h('div', null, h('small', null, a.owner_email))), h('td', null, h('code', null, a.code)),
      h('td', { class: 'right' }, pct(a.effective_rate), a.rate !== null ? h('div', null, h('small', null, 'própria')) : null),
      h('td', { class: 'right' }, a.signups), h('td', { class: 'right' }, a.subscribed), h('td', { class: 'right nowrap' }, money2(a.pending)), h('td', { class: 'right nowrap' }, money2(a.paid)),
      h('td', null, a.active ? pill('green', 'Ativo') : pill('gray', 'Pausado')),
      h('td', { class: 'actions' }, h('button', { class: 'btn sm', onclick: () => editAff(a) }, 'Gerenciar'))))) : empty('Nenhuma clínica gerou link de convite ainda.')),
    h('div', { style: { height: '16px' } }),
    card('Comissões', commWrap, only));
  renderComm();
}

// ---------------- Financeiro ----------------
async function financeiro(view) {
  const f = await get(A('/finance'));
  view.append(head('Financeiro', 'Assinaturas no Stripe e no Mercado Pago', f.billing_enabled ? h('button', { class: 'btn', onclick: async (e) => { e.currentTarget.disabled = true; await get(A('/finance?refresh=1')); refresh(); } }, icon('history', 15), 'Atualizar') : null));
  if (!f.billing_enabled) {
    view.append(h('div', { class: 'notice info' }, icon('wallet'), h('div', null, 'Nenhuma forma de pagamento configurada. Cadastre as chaves do Stripe ou do Mercado Pago em ', h('a', { href: '#/apis' }, 'APIs e integrações'), '.')));
    return;
  }
  if (f.mp_enabled) view.append(mpFinance(f.mercadopago));
  if (!f.stripe_enabled) return;
  view.append(h('h2', { style: { margin: '8px 0 12px' } }, 'Stripe'));
  const mrr = Object.entries(f.mrr || {});
  const cur = mrr[0]?.[0] || 'BRL';
  const last = f.revenue_by_month[f.revenue_by_month.length - 1];
  view.append(h('div', { class: 'kpis' },
    kpi('MRR', mrr.length ? mrr.map(([c, v]) => money2(v, c)).join(' + ') : money2(0), 'wallet', 'receita mensal recorrente', 'good'),
    kpi('Assinaturas ativas', (f.subscriptions.active || 0), 'check', `${f.subscriptions.past_due || 0} com pagamento atrasado`),
    kpi('Canceladas', (f.subscriptions.canceled || 0), 'x', 'desde o início'),
    kpi('Recebido no último mês', last ? money2(last[cur] || 0, cur) : money2(0, cur), 'trending', last ? last.month.split('-').reverse().join('/') : '—', 'blue')),
  h('div', { class: 'grid g2' },
    card('Receita por mês (faturas pagas, 12 meses)', h('div', { class: 'card-body' }, f.revenue_by_month.length ? barChart(f.revenue_by_month.map((r) => ({ label: r.month.slice(5) + '/' + r.month.slice(2, 4), value: r[cur] || 0 })), { height: 200, format: (v) => money2(v, cur).replace(/,00$/, '') }) : empty('Nenhuma fatura paga ainda.'))),
    card('Últimas faturas pagas', f.recent_invoices.length ? table(['Data', 'Clínica', 'Valor', ''], f.recent_invoices.map((i) => h('tr', null,
      h('td', { class: 'nowrap' }, fmtDay(i.created)), h('td', null, i.clinic), h('td', { class: 'right nowrap' }, money2(i.amount, i.currency)),
      h('td', { class: 'actions' }, i.url ? h('a', { class: 'btn sm', href: i.url, target: '_blank', rel: 'noopener noreferrer' }, 'Fatura') : null)))) : empty('Nenhuma fatura ainda.'))),
  h('p', null, h('small', null, `Dados consultados no Stripe em ${fmtTs(f.fetched_at)} (atualizados a cada 5 minutos).`)));
}

function mpFinance(m) {
  const box = h('div', { style: { marginBottom: '24px' } }, h('h2', { style: { margin: '0 0 12px' } }, 'Mercado Pago'));
  if (!m || m.error) { box.append(h('div', { class: 'notice' }, icon('alert'), `Erro ao consultar o Mercado Pago: ${m?.error || 'sem resposta'}`)); return box; }
  const mrr = Object.entries(m.mrr || {});
  const MP_ST = { authorized: ['green', 'Ativa'], paused: ['amber', 'Pausada'] };
  box.append(h('div', { class: 'kpis' },
    kpi('MRR (Mercado Pago)', mrr.length ? mrr.map(([c, v]) => money2(v, c)).join(' + ') : money2(0), 'wallet', 'assinaturas ativas', 'good'),
    kpi('Ativas', m.subscriptions.authorized, 'check', `${m.subscriptions.paused} pausada(s)`),
    kpi('Canceladas', m.subscriptions.cancelled, 'x', 'desde o início'),
    kpi('Pendentes', m.subscriptions.pending, 'clock', 'iniciaram e não pagaram', 'blue')),
  card('Assinaturas ativas no Mercado Pago', m.active_list.length ? table(['Clínica', 'Situação', 'Valor', 'Próxima cobrança'], m.active_list.map((s) => h('tr', null,
    h('td', null, s.clinic), h('td', null, pill(...(MP_ST[s.status] || ['gray', s.status]))), h('td', { class: 'right nowrap' }, money2(s.amount, s.currency)),
    h('td', { class: 'nowrap' }, s.next_payment_date ? fmtDay(s.next_payment_date) : '—')))) : empty('Nenhuma assinatura ativa ainda.')),
  h('p', null, h('small', null, `Consultado no Mercado Pago em ${fmtTs(m.fetched_at)} (atualizado a cada 5 minutos).`)));
  return box;
}

// ---------------- Recebimentos das clínicas pelo Mercado Pago (taxas da plataforma) ----------------
let recvMonths = 12;
async function recebimentos(view) {
  const r = await get(A(`/receivables?months=${recvMonths}`));
  const M = { pix: 'Pix', cartao_credito: 'Cartão de crédito', cartao_debito: 'Cartão de débito', transferencia: 'Saldo / outro' };
  const period = h('select', { class: 'input', style: { width: 'auto' }, onchange: (e) => { recvMonths = Number(e.target.value); refresh(); } },
    [[1, 'Último mês'], [3, 'Últimos 3 meses'], [6, 'Últimos 6 meses'], [12, 'Últimos 12 meses'], [60, 'Tudo (5 anos)']].map(([v, l]) => h('option', { value: v, selected: v === recvMonths }, l)));
  const csv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Data', 'Clínica', 'Valor pago', 'Taxa da plataforma', 'Tarifa Mercado Pago', 'Forma', 'Pagamento MP'].map(esc).join(';'),
      ...r.recent.map((p) => [fmtTs(p.approved_at), p.clinic, p.amount.toFixed(2).replace('.', ','), p.fee.toFixed(2).replace('.', ','), p.mp_fee == null ? '' : p.mp_fee.toFixed(2).replace('.', ','), M[p.method] || p.method || '', p.mp_payment_id].map(esc).join(';'))];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `recebimentos-mercado-pago-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  const t = r.totals;
  view.append(head('Recebimentos e taxas', 'Pagamentos que os pacientes fizeram às clínicas pelo link do Mercado Pago e a taxa da plataforma em cada um. Sem dados de pacientes.',
    h('div', { class: 'row' }, period, h('button', { class: 'btn', disabled: !r.recent.length, onclick: csv }, icon('download', 15), 'Exportar CSV'))));
  if (!r.configured) view.append(h('div', { class: 'notice info', style: { marginBottom: '14px' } }, icon('wallet'), h('div', null, 'Os recebimentos pelo app ainda não estão liberados: preencha o Client ID e o Client Secret em ', h('a', { href: '#/apis' }, 'APIs e integrações'), '.')));
  view.append(h('div', { class: 'kpis' },
    kpi('Taxas da plataforma', money2(t.fee), 'wallet', `taxa atual: ${String(r.fee_pct).replace('.', ',')}%`, 'good'),
    kpi('Volume recebido pelas clínicas', money2(t.gross), 'trending', `${t.n} pagamento(s)`, 'blue'),
    kpi('Tarifas do Mercado Pago', money2(t.mp_fee), 'receipt', t.mp_fee_unknown ? `${t.mp_fee_unknown} pagamento(s) sem a tarifa informada` : 'pagas pelas clínicas'),
    kpi('Clínicas conectadas', r.accounts.length, 'users', `${r.by_clinic.length} recebeu(ram) no período`)),
  h('div', { class: 'grid g2' },
    card('Taxas da plataforma por mês', h('div', { class: 'card-body' }, r.by_month.length ? barChart(r.by_month.map((m) => ({ label: `${m.month.slice(5)}/${m.month.slice(2, 4)}`, value: m.fee })), { height: 200, format: (v) => money2(v) }) : empty('Nenhum pagamento no período.'))),
    card('Por clínica', r.by_clinic.length ? table(['Clínica', 'Pagamentos', 'Volume', 'Taxa da plataforma', 'Último'], r.by_clinic.map((c) => h('tr', null,
      h('td', null, c.name), h('td', { class: 'right' }, c.n), h('td', { class: 'right nowrap' }, money2(c.gross)), h('td', { class: 'right nowrap' }, h('b', null, money2(c.fee))), h('td', { class: 'nowrap' }, fmtDay(c.last))))) : empty('Nenhum pagamento no período.'))),
  card('Pagamentos', r.recent.length ? table(['Data', 'Clínica', 'Valor', 'Taxa da plataforma', 'Tarifa MP', 'Forma', 'Nº no Mercado Pago'], r.recent.map((p) => h('tr', null,
    h('td', { class: 'nowrap' }, fmtTs(p.approved_at)), h('td', null, p.clinic), h('td', { class: 'right nowrap' }, money2(p.amount)), h('td', { class: 'right nowrap' }, money2(p.fee)),
    h('td', { class: 'right nowrap' }, p.mp_fee == null ? '—' : money2(p.mp_fee)), h('td', null, M[p.method] || p.method || '—'), h('td', null, h('small', { class: 'muted' }, p.mp_payment_id))))) : empty('Nenhum pagamento no período.')),
  card('Clínicas com Mercado Pago conectado', r.accounts.length ? table(['Clínica', 'Conta do Mercado Pago', 'Conectada em', ''], r.accounts.map((a) => h('tr', null,
    h('td', null, a.clinic), h('td', null, a.nickname || '—', a.email ? h('div', null, h('small', { class: 'muted' }, a.email)) : null), h('td', { class: 'nowrap' }, fmtTs(a.connected_at)),
    h('td', null, a.live_mode === false ? pill('amber', 'conta de teste') : null)))) : empty('Nenhuma clínica conectou o Mercado Pago ainda.')),
  h('p', null, h('small', { class: 'muted' }, 'A taxa da plataforma de cada pagamento é a informada pelo próprio Mercado Pago; pagamentos anteriores a este relatório usam a taxa calculada no link. Estornos feitos no Mercado Pago não são descontados aqui.')));
}

// ---------------- Usuários e marketing ----------------
async function usuarios(view) {
  const list = await get(A('/users'));
  const search = h('input', { class: 'input', placeholder: 'Buscar por nome, e-mail ou clínica', style: { maxWidth: '280px' } });
  const only = h('select', { class: 'input', style: { width: 'auto' } }, [['', 'Todos'], ['mk', 'Aceitam marketing'], ['owner', 'Responsáveis das clínicas']].map(([v, l]) => h('option', { value: v }, l)));
  const wrap = h('div');
  const ROLE = { admin: 'Administrador', fisio: 'Fisioterapeuta', recepcao: 'Recepção' };
  const render = () => {
    const t = search.value.trim().toLowerCase();
    const rows = list.filter((u) => (!t || `${u.name} ${u.email} ${u.clinic}`.toLowerCase().includes(t)) && (only.value !== 'mk' || u.marketing) && (only.value !== 'owner' || u.owner));
    wrap.replaceChildren(rows.length ? table(['Nome', 'E-mail', 'Clínica', 'Perfil', 'Último acesso', 'Marketing', 'E-mail'], rows.map((u) => h('tr', null,
      h('td', null, h('b', null, u.name), u.owner ? h('div', null, h('small', null, 'Responsável pela conta')) : null), h('td', null, u.email), h('td', null, u.clinic),
      h('td', null, ROLE[u.role] || u.role, u.active ? null : h('div', null, pill('gray', 'inativo'))), h('td', { class: 'nowrap' }, u.last_login ? fmtDT(u.last_login.replace(' ', 'T')) : 'Nunca'),
      h('td', null, u.marketing ? pill('green', `Sim · ${fmtDay(u.consent_at)}`) : pill('gray', 'Não')),
      h('td', null, u.email_verified ? pill('green', 'Confirmado') : pill('amber', 'Pendente'))))) : empty('Nenhum usuário encontrado.'));
  };
  const exportCsv = async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const rows = await get(A('/marketing/export'));
      if (!rows.length) { toast('Nenhum contato aceitou receber marketing ainda.', 'error'); return; }
      const lines = [['E-mail', 'Nome', 'Clínica', 'Consentimento em', 'Link de descadastro'].map(csvCell).join(';'),
        ...rows.map((r) => [r.email, r.name, r.clinic, fmtTs(r.consent_at), r.unsubscribe_url].map(csvCell).join(';'))];
      downloadFile(`contatos-marketing-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
      toast(`${rows.length} contato(s) exportado(s)`);
    } catch (err) { toast(err.message, 'error'); } finally { b.disabled = false; }
  };
  search.oninput = render; only.onchange = render;
  const mkCount = list.filter((u) => u.marketing).length;
  view.append(head('Usuários e marketing', `${list.length} usuário(s) em todas as clínicas · ${mkCount} aceitam receber marketing`,
    h('button', { class: 'btn primary', onclick: exportCsv }, icon('download', 15), 'Exportar contatos de marketing (CSV)')),
  h('div', { class: 'notice info', style: { marginBottom: '16px' } }, icon('shield'), h('div', null, h('b', null, 'LGPD: '), 'a exportação traz apenas quem marcou "quero receber novidades" (no cadastro ou em Minha conta), com o link de descadastro de cada pessoa — inclua esse link em todo e-mail de marketing. Quem não aceitou só pode receber avisos sobre a própria conta.')),
  card('Usuários', wrap, h('div', { class: 'row' }, search, only)));
  render();
}

// ---------------- Envio de e-mail: situação, teste de conexão e envio de teste ----------------
function connectionCard(mail, withHelp) {
  const to = h('input', { class: 'input', type: 'email', value: me?.email || '', style: { maxWidth: '260px' }, 'aria-label': 'Enviar teste para' });
  const verifyBtn = h('button', { class: 'btn', disabled: !mail.provider }, icon('shield', 15), 'Testar conexão');
  const testBtn = h('button', { class: 'btn', disabled: !mail.provider }, icon('check', 15), 'Enviar e-mail de teste');
  const result = h('div');
  const busy = (on, label) => { verifyBtn.disabled = testBtn.disabled = on; if (on) result.replaceChildren(h('small', { class: 'muted' }, label)); };
  verifyBtn.onclick = async () => {
    busy(true, 'Conectando ao servidor…');
    try {
      const r = await post(A('/email/verify'));
      result.replaceChildren(h('div', { class: 'notice info' }, icon('check'), h('div', null,
        h('b', null, `Conexão OK (${(r.ms / 1000).toFixed(1).replace('.', ',')} s) — nenhum e-mail foi enviado.`),
        h('ul', { style: { margin: '6px 0 0', paddingLeft: '18px' } }, r.steps.map((x) => h('li', null, x))),
        r.warning ? h('div', { style: { marginTop: '6px' } }, h('b', null, 'Atenção: '), r.warning) : null)));
    } catch (e) { result.replaceChildren(h('div', { class: 'notice' }, icon('alert'), h('span', null, h('b', null, 'Falha na conexão. '), e.message))); }
    busy(false);
  };
  testBtn.onclick = async () => {
    busy(true, 'Enviando…');
    try {
      const r = await post(A('/email/test'), { to: to.value });
      result.replaceChildren(h('div', { class: 'notice info' }, icon('check'), h('span', null, `Enviado via ${r.provider === 'smtp' ? 'SMTP' : 'Resend'}. Confira a caixa de entrada (e o spam) de ${to.value}.`, r.response ? h('small', { style: { display: 'block' } }, `Resposta do servidor: ${r.response}`) : null)));
    } catch (e) { result.replaceChildren(h('div', { class: 'notice' }, icon('alert'), h('span', null, e.message))); }
    busy(false);
  };
  return card('Envio de e-mails', h('div', { class: 'card-body stack' },
    h('p', { style: { margin: 0 } }, h('b', null, 'Situação: '), mail.provider
      ? [pill('green', mail.provider === 'smtp' ? 'SMTP' : 'Resend'), ' ', mail.detail || '', mail.from ? h('div', null, h('small', { class: 'muted' }, `Remetente: ${mail.from}`)) : h('div', null, h('small', { class: 'muted' }, 'Falta configurar o remetente (EMAIL_FROM).'))]
      : [pill('gray', 'não configurado'), ' Preencha o servidor SMTP em ', h('a', { href: '#/apis' }, 'APIs e integrações'), ' (ou a chave do Resend).']),
    withHelp ? h('small', { class: 'help' }, 'Gmail/Google Workspace: smtp.gmail.com, porta 587, STARTTLS, com uma "senha de app". Outlook/Microsoft 365: smtp.office365.com, 587, STARTTLS. Hostinger/Locaweb/KingHost: use os dados do seu provedor.') : null,
    h('small', { class: 'help' }, '"Testar conexão" confere servidor, porta, criptografia e login sem enviar nada. "Enviar e-mail de teste" manda uma mensagem de verdade.'),
    h('div', { class: 'row' }, verifyBtn, to, testBtn), result));
}

// ---------------- E-mails: modelos ----------------
async function emails(view) {
  const [mail, list, logRows] = await Promise.all([get(A('/email/status')), get(A('/email/templates')), get(A('/email/log?limit=60'))]);
  const NAMES = Object.fromEntries(list.map((t) => [t.key, t.name]));
  const toggle = (t) => {
    if (!t.optional) return h('small', { class: 'muted' }, 'Sempre ativo');
    const box = h('input', { type: 'checkbox', checked: t.enabled, 'aria-label': `Enviar automaticamente: ${t.name}` });
    box.onchange = async () => {
      box.disabled = true;
      try { await put(A(`/email/templates/${t.key}/enabled`), { enabled: box.checked }); toast(box.checked ? 'E-mail ligado' : 'E-mail desligado'); t.enabled = box.checked; }
      catch (e) { toast(e.message, 'error'); box.checked = !box.checked; }
      box.disabled = false;
    };
    return h('label', { class: 'switch-row' }, box, h('span', null, 'Ligado'));
  };
  const groupTable = (group, desc) => card(group, h('div', null,
    desc ? h('div', { class: 'card-body', style: { paddingBottom: 0 } }, h('small', { class: 'muted' }, desc)) : null,
    table(['Modelo', 'Quando é enviado', 'Assunto', 'Texto', 'Envio', ''], list.filter((t) => t.group === group).map((t) => h('tr', null,
      h('td', null, h('b', null, t.name)), h('td', null, h('small', null, t.when)), h('td', null, t.subject),
      h('td', { class: 'nowrap' }, t.customized ? [pill('blue', 'Personalizado'), h('div', null, h('small', { class: 'muted' }, `${fmtTs(t.updated_at)} · ${t.updated_by || ''}`))] : pill('gray', 'Padrão')),
      h('td', { class: 'nowrap' }, toggle(t)),
      h('td', { class: 'actions' }, h('button', { class: 'btn sm', onclick: () => editTemplate(t) }, icon('edit', 14), 'Editar')))))));
  const runBtn = h('button', { class: 'btn sm' }, icon('history', 14), 'Rodar envios automáticos agora');
  runBtn.onclick = async () => {
    runBtn.disabled = true;
    try {
      const r = await post(A('/email/run-daily'));
      toast(`${r.clinicas} clínica(s) verificada(s): ${r.enviados} e-mail(s) enviado(s)${r.falhas ? `, ${r.falhas} falha(s)` : ''}`, r.falhas ? 'error' : 'ok');
      refresh();
    } catch (e) { toast(e.message, 'error'); runBtn.disabled = false; }
  };
  const ST = { enviado: ['green', 'Enviado'], falhou: ['red', 'Falhou'], enviando: ['amber', 'Enviando'] };
  view.append(head('E-mails', 'Conexão com o servidor de e-mail, os textos dos e-mails e o histórico de envios'), connectionCard(mail, false),
    groupTable('Ciclo do cliente', 'Enviados automaticamente para os administradores de cada clínica — uma única vez por situação. Os avisos de teste grátis e as boas-vindas saem na rotina diária (todo dia de manhã); os de assinatura saem assim que o pagamento muda.'),
    groupTable('Conta e acesso', 'E-mails essenciais de cadastro e senha: podem ter o texto alterado, mas não podem ser desligados.'),
    groupTable('Agendamento online', 'Avisos da página pública de agendamento: para a clínica (novo pedido) e para o paciente (recebido, confirmado, não confirmado).'),
    groupTable('Assinatura digital', 'Link de assinatura para o paciente e aviso para a clínica quando o documento é assinado.'),
    groupTable('Portal do paciente', 'Link pessoal do paciente para acompanhar consultas, exercícios, pagamentos e o diário de dor.'),
    groupTable('Pagamentos pelo app', 'Link do Mercado Pago para o paciente pagar e aviso para a clínica quando o pagamento é aprovado.'),
    groupTable('Administradores da plataforma', 'Enviados aos administradores deste painel (/admin).'),
    card('Histórico de envios', logRows.length ? table(['Data', 'E-mail', 'Para', 'Clínica', 'Situação'], logRows.map((r) => h('tr', null,
      h('td', { class: 'nowrap' }, fmtTs(r.created_at)), h('td', null, NAMES[r.template] || r.template), h('td', null, r.recipient), h('td', null, r.clinic || '—'),
      h('td', null, pill(...(ST[r.status] || ['gray', r.status])), r.error ? h('div', null, h('small', { class: 'muted' }, r.error)) : null))))
      : empty('Nenhum e-mail enviado ainda.'), runBtn),
    h('p', null, h('small', { class: 'muted' }, 'Use as variáveis entre chaves duplas, como {{nome}}; elas são trocadas pelos dados de cada pessoa no envio. O histórico guarda só para quem e quando foi enviado — nunca o conteúdo — por 180 dias.')));
}

function editTemplate(t) {
  const subject = h('input', { class: 'input', value: t.subject, maxLength: 200 });
  const body = h('textarea', { class: 'input', rows: 11, style: { fontFamily: 'inherit' } }); body.value = t.body;
  const button = h('input', { class: 'input', value: t.button || '', maxLength: 60 });
  const prev = h('div', { class: 'mail-preview' });
  const err = h('div');
  let last = null;
  const values = () => ({ subject: subject.value, body: body.value, button: button.value, enabled: t.enabled });
  const insertVar = (v) => {
    const el = document.activeElement === subject ? subject : body;
    const tag = `{{${v}}}`; const a = el.selectionStart ?? el.value.length; const b = el.selectionEnd ?? a;
    el.value = el.value.slice(0, a) + tag + el.value.slice(b); el.focus(); el.selectionStart = el.selectionEnd = a + tag.length; refreshPreview();
  };
  const refreshPreview = debounceLocal(async () => {
    try {
      const r = await post(A(`/email/templates/${t.key}/preview`), values()); last = r; err.replaceChildren();
      prev.replaceChildren(
        h('div', { class: 'mail-subject' }, h('small', null, 'Assunto'), h('b', null, r.subject)),
        h('div', { class: 'mail-card' }, h('div', { class: 'mail-brand' }, 'fision', h('i', null, '.')),
          r.paragraphs.map((p) => h('p', null, ...p.split('\n').flatMap((line, i) => (i ? [h('br'), line] : [line])))),
          r.button ? h('span', { class: 'mail-btn' }, r.button) : null));
    } catch (e) { err.replaceChildren(h('div', { class: 'notice' }, icon('alert'), h('span', null, e.message))); }
  }, 350);
  [subject, body, button].forEach((el) => el.addEventListener('input', refreshPreview));
  const to = h('input', { class: 'input', type: 'email', value: me?.email || '', style: { maxWidth: '230px' }, 'aria-label': 'Enviar teste para' });
  const m = modal({ title: `Modelo: ${t.name}`, wide: true, body: h('div', { class: 'grid g2 tpl-edit' },
    h('div', { class: 'stack' },
      h('small', { class: 'help' }, t.when),
      h('label', { class: 'field' }, h('span', null, 'Assunto'), subject),
      h('label', { class: 'field' }, h('span', null, 'Texto (deixe uma linha em branco entre os parágrafos)'), body),
      t.link ? h('label', { class: 'field' }, h('span', null, 'Texto do botão (o link é colocado automaticamente)'), button) : null,
      h('div', null, h('small', { class: 'muted' }, 'Variáveis — clique para inserir:'),
        h('div', { class: 'row', style: { gap: '6px', marginTop: '6px' } }, Object.entries(t.vars).map(([v, label]) =>
          h('button', { type: 'button', class: 'btn sm ghost', title: label, onmousedown: (e) => e.preventDefault(), onclick: () => insertVar(v) }, `{{${v}}}`)))),
      err),
    h('div', { class: 'stack' }, h('small', { class: 'muted' }, 'Prévia (com dados de exemplo)'), prev,
      h('div', { class: 'row' }, to, h('button', { class: 'btn sm', onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { await post(A(`/email/templates/${t.key}/test`), { ...values(), to: to.value }); toast(`Teste enviado para ${to.value}`); } catch (er) { toast(er.message, 'error'); }
        b.disabled = false;
      } }, 'Enviar teste deste modelo')))),
  actions: [
    t.customized ? h('button', { class: 'btn ghost', style: { marginRight: 'auto' }, onclick: async () => {
      if (!(await confirmDialog('Voltar este modelo ao texto padrão do sistema?', { okLabel: 'Restaurar padrão' }))) return;
      try { await del(A(`/email/templates/${t.key}`)); toast('Modelo restaurado'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, 'Restaurar padrão') : null,
    h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'),
    h('button', { class: 'btn primary', onclick: async () => {
      try { await put(A(`/email/templates/${t.key}`), values()); toast('Modelo salvo'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, icon('check', 15), 'Salvar')] });
  refreshPreview();
}
function debounceLocal(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ---------------- Campanhas de e-mail marketing ----------------
async function campanhas(view) {
  const [list, meta] = await Promise.all([get(A('/campaigns')), get(A('/campaigns/meta'))]);
  const ST = { rascunho: ['gray', 'Rascunho'], enviando: ['amber', 'Enviando'], enviada: ['green', 'Enviada'] };
  const progress = (c) => {
    if (!c.stats) return '—';
    const st = c.stats;
    return h('span', null, `${st.sent} de ${st.total} enviados`, st.failed ? h('div', null, h('small', { style: { color: 'var(--red)' } }, `${st.failed} falha(s)`)) : null,
      st.skipped ? h('div', null, h('small', { class: 'muted' }, `${st.skipped} descadastrado(s) no meio`)) : null);
  };
  const actions = (c) => {
    const b = [];
    if (c.status === 'rascunho') {
      b.push(h('button', { class: 'btn sm', onclick: () => editCampaign(c, meta) }, icon('edit', 14), 'Editar'));
      b.push(h('button', { class: 'btn sm primary', onclick: () => sendCampaign(c, meta) }, 'Enviar'));
    }
    if (c.status === 'enviando') b.push(h('button', { class: 'btn sm primary', onclick: () => runSending(c, null) }, 'Continuar envio'));
    if (c.stats?.failed && c.status !== 'enviando') b.push(h('button', { class: 'btn sm', onclick: () => runSending(c, 'retry') }, 'Reenviar falhas'));
    if (c.status !== 'rascunho') b.push(h('button', { class: 'btn sm ghost', onclick: () => showSends(c) }, 'Ver envios'));
    b.push(h('button', { class: 'btn sm ghost', onclick: async () => { try { const r = await post(A(`/campaigns/${c.id}/duplicate`)); toast('Campanha duplicada'); refresh(); setTimeout(() => editCampaign({ ...c, id: r.id, name: `${c.name} (cópia)`, status: 'rascunho' }, meta), 300); } catch (e) { toast(e.message, 'error'); } } }, 'Duplicar'));
    if (c.status !== 'enviando') b.push(h('button', { class: 'icon-btn', title: 'Excluir', 'aria-label': 'Excluir campanha', onclick: async () => {
      if (!(await confirmDialog(`Excluir a campanha "${c.name}"?`, { danger: true, okLabel: 'Excluir' }))) return;
      try { await del(A(`/campaigns/${c.id}`)); toast('Campanha excluída'); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, icon('trash', 15)));
    return b;
  };
  view.append(head('Campanhas', 'E-mails de novidades e ofertas — só para quem aceitou receber', h('button', { class: 'btn primary', onclick: () => editCampaign(null, meta) }, icon('plus', 15), 'Nova campanha')),
    h('div', { class: 'kpis' }, meta.audiences.map((a) => kpi(a.label, a.count, 'users', 'contatos com aceite', a.key === 'todos' ? 'good' : ''))),
    card('Campanhas', list.length ? table(['Campanha', 'Público', 'Assunto', 'Situação', 'Envio', ''], list.map((c) => h('tr', null,
      h('td', null, h('b', null, c.name), h('div', null, h('small', { class: 'muted' }, `${fmtTs(c.started_at || c.created_at)} · ${c.created_by || ''}`))),
      h('td', null, c.audience_label), h('td', null, c.subject), h('td', null, pill(...(ST[c.status] || ['gray', c.status]))), h('td', { class: 'nowrap' }, progress(c)),
      h('td', { class: 'actions' }, actions(c))))) : empty('Nenhuma campanha ainda.', h('button', { class: 'btn primary', onclick: () => editCampaign(null, meta) }, 'Criar a primeira'))),
    h('p', null, h('small', { class: 'muted' }, 'LGPD: as campanhas só vão para quem marcou "quero receber novidades", sempre com o link de descadastro no rodapé (e o botão "cancelar inscrição" do Gmail/Outlook). Quem se descadastra durante o envio não recebe.')));
}

function editCampaign(c, meta) {
  const v = c || { name: '', audience: 'todos', subject: '', body: 'Olá, {{nome}}!\n\n', button: 'Abrir a Fision', button_url: '' };
  const name = h('input', { class: 'input', value: v.name, maxLength: 120, placeholder: 'ex.: Novidade — biblioteca de exercícios' });
  const audience = h('select', { class: 'input' }, meta.audiences.map((a) => h('option', { value: a.key, selected: a.key === v.audience }, `${a.label} (${a.count})`)));
  const subject = h('input', { class: 'input', value: v.subject, maxLength: 200 });
  const body = h('textarea', { class: 'input', rows: 10 }); body.value = v.body;
  const button = h('input', { class: 'input', value: v.button || '', maxLength: 60, placeholder: 'Deixe em branco para não ter botão' });
  const url = h('input', { class: 'input', type: 'url', value: v.button_url || '', placeholder: 'https://… (em branco = abre o sistema)' });
  const prev = h('div', { class: 'mail-preview' }); const err = h('div');
  const values = () => ({ name: name.value, audience: audience.value, subject: subject.value, body: body.value, button: button.value, button_url: url.value });
  const refreshPreview = debounceLocal(async () => {
    try {
      const r = await post(A('/campaigns/preview'), values()); err.replaceChildren();
      prev.replaceChildren(h('div', { class: 'mail-subject' }, h('small', null, 'Assunto'), h('b', null, r.subject)),
        h('div', { class: 'mail-card' }, h('div', { class: 'mail-brand' }, 'fision', h('i', null, '.')),
          r.paragraphs.map((p) => h('p', null, ...p.split('\n').flatMap((line, i) => (i ? [h('br'), line] : [line])))), r.button ? h('span', { class: 'mail-btn' }, r.button) : null),
        h('small', { class: 'muted', style: { display: 'block', marginTop: '8px' } }, 'Rodapé automático: "Você recebe este e-mail porque aceitou receber novidades… descadastrar".'));
    } catch (e) { err.replaceChildren(h('div', { class: 'notice' }, icon('alert'), h('span', null, e.message))); }
  }, 400);
  [name, subject, body, button, url].forEach((el) => el.addEventListener('input', refreshPreview));
  const ins = (vname) => { const tag = `{{${vname}}}`; const el = document.activeElement === subject ? subject : body; const a = el.selectionStart ?? el.value.length;
    el.value = el.value.slice(0, a) + tag + el.value.slice(el.selectionEnd ?? a); el.focus(); el.selectionStart = el.selectionEnd = a + tag.length; refreshPreview(); };
  const to = h('input', { class: 'input', type: 'email', value: me?.email || '', style: { maxWidth: '220px' } });
  const save = async () => {
    if (c?.id) await put(A(`/campaigns/${c.id}`), values()); else c = { ...values(), id: (await post(A('/campaigns'), values())).id, status: 'rascunho' };
    return c;
  };
  const m = modal({ title: c?.id ? 'Editar campanha' : 'Nova campanha', wide: true, body: h('div', { class: 'grid g2 tpl-edit' },
    h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', null, 'Nome da campanha (só você vê)'), name),
      h('label', { class: 'field' }, h('span', null, 'Para quem'), audience, h('small', { class: 'help' }, 'Só contatos que aceitaram receber novidades. O número é de hoje; a lista é fechada na hora do envio.')),
      h('label', { class: 'field' }, h('span', null, 'Assunto'), subject),
      h('label', { class: 'field' }, h('span', null, 'Texto (linha em branco separa parágrafos)'), body),
      h('div', { class: 'grid g2' }, h('label', { class: 'field' }, h('span', null, 'Texto do botão'), button), h('label', { class: 'field' }, h('span', null, 'Link do botão'), url)),
      h('div', null, h('small', { class: 'muted' }, 'Variáveis: '), Object.entries(meta.vars).map(([k, label]) => h('button', { type: 'button', class: 'btn sm ghost', title: label, onmousedown: (e) => e.preventDefault(), onclick: () => ins(k) }, `{{${k}}}`))),
      err),
    h('div', { class: 'stack' }, h('small', { class: 'muted' }, 'Prévia (com dados de exemplo)'), prev,
      h('div', { class: 'row' }, to, h('button', { class: 'btn sm', onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { await post(A('/campaigns/test'), { ...values(), to: to.value }); toast(`Teste enviado para ${to.value}`); } catch (er) { toast(er.message, 'error'); }
        b.disabled = false;
      } }, 'Enviar teste para mim')))),
  actions: [
    h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'),
    h('button', { class: 'btn', onclick: async () => { try { await save(); toast('Rascunho salvo'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); } } }, 'Salvar rascunho'),
    h('button', { class: 'btn primary', onclick: async () => { try { const saved = await save(); m.close(); sendCampaign(saved, meta); } catch (e) { toast(e.message, 'error'); } } }, 'Salvar e enviar…')] });
  refreshPreview();
}

async function sendCampaign(c, meta) {
  const aud = meta.audiences.find((a) => a.key === c.audience);
  if (!(await confirmDialog(`Enviar "${c.name}" agora para ${aud?.count ?? '?'} contato(s) — ${aud?.label || c.audience}?\n\nDepois de enviada, a campanha não pode ser alterada.`, { okLabel: 'Enviar agora' }))) return;
  runSending(c, 'send');
}
// envia em lotes e mostra o andamento (fechar a janela não perde nada: a rotina diária continua)
function runSending(c, mode) {
  const bar = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
  const label = h('p', { style: { margin: 0 } }, 'Preparando…');
  let stop = false;
  const m = modal({ title: `Enviando: ${c.name}`, body: h('div', { class: 'stack' }, bar, label,
    h('small', { class: 'help' }, 'Pode fechar esta janela: o envio continua depois (pelo botão "Continuar envio" ou sozinho na rotina diária).')),
  onClose: () => { stop = true; refresh(); } });
  (async () => {
    let path = mode === 'send' ? `/campaigns/${c.id}/send` : mode === 'retry' ? `/campaigns/${c.id}/retry` : `/campaigns/${c.id}/continue`;
    try {
      while (!stop) {
        const r = await post(A(path));
        const done = r.sent + r.failed + (r.skipped || 0);
        bar.firstChild.style.width = `${r.total ? Math.round((done / r.total) * 100) : 100}%`;
        label.textContent = `${r.sent} de ${r.total} enviados${r.failed ? ` · ${r.failed} falha(s)` : ''}${r.skipped ? ` · ${r.skipped} descadastrado(s)` : ''}`;
        if (r.done) { label.textContent += ' — concluído.'; toast('Campanha enviada'); break; }
        path = `/campaigns/${c.id}/continue`;
      }
    } catch (e) { label.replaceChildren(h('span', { style: { color: 'var(--red)' } }, e.message)); }
  })();
}
async function showSends(c) {
  const rows = await get(A(`/campaigns/${c.id}/sends`));
  const ST = { enviado: ['green', 'Enviado'], falhou: ['red', 'Falhou'], pendente: ['gray', 'Na fila'], enviando: ['amber', 'Enviando'], pulado: ['gray', 'Descadastrado'] };
  modal({ title: `Envios: ${c.name}`, wide: true, body: rows.length ? table(['Contato', 'Clínica', 'Situação', 'Quando'], rows.map((r) => h('tr', null,
    h('td', null, r.name || '—', h('div', null, h('small', { class: 'muted' }, r.email))), h('td', null, r.clinic_name || '—'),
    h('td', null, pill(...(ST[r.status] || ['gray', r.status])), r.error ? h('div', null, h('small', { class: 'muted' }, r.error)) : null),
    h('td', { class: 'nowrap' }, fmtTs(r.sent_at))))) : empty('Nenhum envio.') });
}

// ---------------- APIs e integrações ----------------
async function apis(view) {
  const [fields, mail] = await Promise.all([get(A('/config')), get(A('/email/status'))]);
  const groups = {};
  for (const f of fields) (groups[f.group] ||= []).push(f);
  const edit = (f) => {
    const input = f.options
      ? h('select', { class: 'input' }, h('option', { value: '' }, 'Selecione…'), f.options.map(([v, l]) => h('option', { value: v, selected: f.display === v }, l)))
      : h('input', { class: 'input', type: f.secret ? 'password' : 'text', autocomplete: f.secret ? 'new-password' : 'off', placeholder: f.secret ? 'Cole o novo valor' : '', value: f.secret ? '' : f.display || '' });
    const m = modal({ title: f.label, body: h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', null, f.key), input,
      h('small', { class: 'help' }, f.secret ? 'O valor é guardado cifrado e nunca é exibido de novo por inteiro.' : 'Deixe em branco e salve para remover o valor do painel.')),
    f.source === 'variável de ambiente' ? h('div', { class: 'notice info' }, icon('settings'), 'Hoje este valor vem de uma variável de ambiente da Vercel. Um valor salvo aqui passa a ter prioridade.') : null),
    actions: [
      f.source === 'painel' ? h('button', { class: 'btn ghost', style: { marginRight: 'auto' }, onclick: async () => { try { await put(A('/config'), { key: f.key, value: '' }); toast('Valor removido do painel'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); } } }, 'Remover') : null,
      h('button', { class: 'btn primary', onclick: async () => { try { await put(A('/config'), { key: f.key, value: input.value }); toast('Configuração salva'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); } } }, 'Salvar')] });
  };
  const mailCard = connectionCard(mail, true);
  view.append(head('APIs e integrações', 'Chaves e parâmetros usados pela plataforma'), mailCard,
    h('div', { class: 'notice info', style: { marginBottom: '16px' } }, icon('shield'), h('div', null, 'As chaves ficam cifradas no banco de dados (com uma subchave da MASTER_KEY) e não aparecem na tela nem no registro de ações. Webhooks: Stripe → ', h('code', null, `${location.origin}/api/stripe/webhook`), ' · Mercado Pago (evento "Planos e assinaturas") → ', h('code', null, `${location.origin}/api/mercadopago/webhook`), '.')),
    h('div', { class: 'stack' }, Object.entries(groups).map(([g, fs]) => card(g, table(['Configuração', 'Valor atual', 'Origem', 'Atualizado', ''], fs.map((f) => h('tr', null,
      h('td', null, h('b', null, f.label), h('div', null, h('small', null, f.key))), h('td', null, f.display ? h('code', null, f.display) : pill('gray', 'não configurado')),
      h('td', null, f.source || '—'), h('td', { class: 'nowrap' }, f.updated_at ? h('span', null, fmtTs(f.updated_at), h('div', null, h('small', null, f.updated_by || ''))) : '—'),
      h('td', { class: 'actions' }, h('button', { class: 'btn sm', onclick: () => edit(f) }, f.display ? 'Alterar' : 'Configurar')))))))));
}

// ---------------- Administradores ----------------
// ---------- Minha segurança: verificação em duas etapas ----------
function recoveryBox(codes) {
  const txt = codes.join('\n');
  return h('div', { class: 'stack' },
    h('div', { class: 'notice' }, icon('alert'), h('span', null, h('b', null, 'Guarde estes códigos agora. '), 'Eles não serão mostrados de novo. Cada um funciona uma vez, para entrar se você perder o celular.')),
    h('div', { class: 'recovery-codes' }, codes.map((c) => h('code', null, c))),
    h('div', { class: 'row' },
      h('button', { class: 'btn sm', onclick: async () => { try { await navigator.clipboard.writeText(txt); toast('Códigos copiados'); } catch { toast('Não foi possível copiar', 'error'); } } }, 'Copiar'),
      h('button', { class: 'btn sm', onclick: () => downloadFile('fisiogestao-admin-codigos-recuperacao.txt', `Códigos de recuperação — Fision Admin (${me.email})\nCada código funciona uma vez.\n\n${txt}\n`) }, 'Baixar .txt')));
}
async function securityCard() {
  const st = await get(A('/2fa'));
  const askPassword = (title, then) => {
    const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
    const m = modal({ title, body: h('label', { class: 'field' }, h('span', null, 'Confirme sua senha'), pw),
      actions: [h('button', { class: 'btn primary', onclick: async () => { try { await then(pw.value, m); } catch (e) { toast(e.message, 'error'); } } }, 'Continuar')] });
  };
  const enable = () => askPassword('Ativar verificação em duas etapas', async (password, m0) => {
    const r = await post(A('/2fa/setup'), { password }); m0.close();
    const qr = h('div', { class: 'qr-box', html: qrSvg(r.otpauth, 5) });
    const code = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, style: { fontSize: '20px', letterSpacing: '.2em', textAlign: 'center', maxWidth: '180px' } });
    const body = h('div', { class: 'stack' },
      h('ol', { style: { margin: 0, paddingLeft: '18px' } },
        h('li', null, 'Instale um app autenticador no celular (Google Authenticator, Microsoft Authenticator, Authy ou outro).'),
        h('li', null, 'No app, toque em "+" e escaneie o QR Code abaixo.'),
        h('li', null, 'Digite o código de 6 dígitos que aparecer no app.')),
      qr,
      h('small', { class: 'help' }, 'Não consegue escanear? Digite esta chave no app: ', h('code', null, r.secret)),
      h('label', { class: 'field' }, h('span', null, 'Código do app'), code));
    const m = modal({ title: 'Ativar verificação em duas etapas', body, actions: [h('button', { class: 'btn primary', onclick: async () => {
      try {
        const out = await post(A('/2fa/enable'), { code: code.value });
        m.close(); me.totp_enabled = true; shell = null;
        const m2 = modal({ title: 'Verificação em duas etapas ativada', body: recoveryBox(out.recovery_codes),
          actions: [h('button', { class: 'btn primary', onclick: () => { m2.close(); refresh(); } }, 'Já guardei os códigos')] });
      } catch (e) { toast(e.message, 'error'); code.select(); }
    } }, 'Ativar')] });
    setTimeout(() => code.focus(), 100);
  });
  const disable = () => {
    const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
    const code = h('input', { class: 'input', inputmode: 'numeric', maxLength: 6 });
    const m = modal({ title: 'Desativar verificação em duas etapas', body: h('div', { class: 'stack' },
      h('div', { class: 'notice' }, icon('alert'), 'Sem as duas etapas, quem descobrir sua senha consegue entrar no painel.'),
      h('label', { class: 'field' }, h('span', null, 'Sua senha'), pw), h('label', { class: 'field' }, h('span', null, 'Código atual do app'), code)),
    actions: [h('button', { class: 'btn danger', onclick: async () => {
      try { await post(A('/2fa/disable'), { password: pw.value, code: code.value }); m.close(); me.totp_enabled = false; shell = null; toast('Verificação em duas etapas desativada'); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, 'Desativar')] });
  };
  const regen = () => askPassword('Gerar novos códigos de recuperação', async (password, m0) => {
    const r = await post(A('/2fa/recovery'), { password }); m0.close();
    const m = modal({ title: 'Novos códigos de recuperação', body: h('div', { class: 'stack' }, h('small', { class: 'help' }, 'Os códigos anteriores deixaram de valer.'), recoveryBox(r.recovery_codes)),
      actions: [h('button', { class: 'btn primary', onclick: () => { m.close(); refresh(); } }, 'Já guardei os códigos')] });
  });
  return card('Minha segurança', h('div', { class: 'card-body stack' },
    h('p', { style: { margin: 0 } }, h('b', null, 'Verificação em duas etapas: '), st.enabled ? pill('green', 'Ativa') : pill('amber', 'Desativada'),
      st.enabled ? h('small', { class: 'muted' }, `  ·  ${st.recovery_left} código(s) de recuperação restante(s)`) : null),
    h('small', { class: 'help' }, 'Ao entrar, além da senha, o painel pede um código que muda a cada 30 segundos no app autenticador do seu celular.'),
    h('div', { class: 'row' }, st.enabled
      ? [h('button', { class: 'btn', onclick: regen }, 'Gerar novos códigos de recuperação'), h('button', { class: 'btn ghost', onclick: disable }, 'Desativar')]
      : h('button', { class: 'btn primary', onclick: enable }, icon('shield', 15), 'Ativar verificação em duas etapas'))));
}

function changeMyPassword() {
  const form = buildForm([{ key: 'current', label: 'Senha atual', type: 'password', required: true, autocomplete: 'current-password' },
    { key: 'password', label: 'Nova senha', type: 'password', required: true, autocomplete: 'new-password', help: 'Mínimo de 12 caracteres, com letras e números.' }], {}, { cols: 1 });
  const m = modal({ title: 'Alterar minha senha', body: form, actions: [h('button', { class: 'btn primary', onclick: async () => {
    if (!form.validate()) return; try { await put(A('/me/password'), form.getValues()); toast('Senha alterada'); m.close(); } catch (e) { toast(e.message, 'error'); }
  } }, 'Salvar')] });
}

// ---------------- Minha conta (todas as pessoas da equipe) ----------------
async function conta(view) {
  view.append(head('Minha conta', me.full ? 'Administrador com acesso total' : `Cargo: ${me.role_name || '—'}`, h('button', { class: 'btn', onclick: changeMyPassword }, 'Alterar minha senha')),
    await securityCard());
}

// ---------------- Equipe e cargos (só administradores com acesso total) ----------------
async function admins(view) {
  const [list, rd] = await Promise.all([get(A('/admins')), get(A('/roles'))]);
  const { roles, permissions } = rd;
  const permLabel = Object.fromEntries(permissions.map((p) => [p.key, p.label]));
  const roleOptions = [['admin', 'Administrador (acesso total)'], ...roles.map((r) => [String(r.id), r.name])];
  const roleSelect = (cur) => h('select', { class: 'input' }, roleOptions.map(([v, l]) => h('option', { value: v, selected: String(cur ?? 'admin') === v }, l)));

  // cadastro de pessoa: nome, e-mail, senha e cargo
  const addPerson = () => {
    const form = buildForm([{ key: 'name', label: 'Nome', required: true, span: true }, { key: 'email', label: 'E-mail (usado para entrar)', type: 'email', required: true, span: true },
      { key: 'password', label: 'Senha inicial', type: 'password', required: true, autocomplete: 'new-password', help: 'Mínimo de 12 caracteres, com letras e números. Passe para a pessoa por um canal seguro.', span: true }], {}, { cols: 1 });
    const sel = roleSelect(roles[0]?.id ?? 'admin');
    const hint = h('small', { class: 'help' });
    const paint = () => {
      const r = roles.find((x) => String(x.id) === sel.value);
      hint.textContent = r ? `Vai ver: ${r.permissions.map((k) => permLabel[k]).join(', ')}.` : 'Acesso total: vê tudo e pode cadastrar outras pessoas e cargos.';
    };
    sel.addEventListener('change', paint); paint();
    const m = modal({ title: 'Nova pessoa na equipe', body: h('div', { class: 'stack' }, form,
      h('label', { class: 'field' }, h('span', null, 'Cargo'), sel, hint),
      roles.length ? null : h('div', { class: 'notice info' }, icon('alert'), h('div', null, 'Ainda não há cargos. Crie um em "Cargos" para cadastrar funcionários com acesso limitado.')),
      h('small', { class: 'help' }, 'No primeiro acesso a pessoa precisará ativar a verificação em duas etapas (app autenticador no celular).')),
    actions: [h('button', { class: 'btn primary', onclick: async () => {
      if (!form.validate()) return;
      try { await post(A('/admins'), { ...form.getValues(), role_id: sel.value }); toast('Pessoa cadastrada'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, 'Cadastrar')] });
  };
  const editPerson = (a) => {
    const name = h('input', { class: 'input', value: a.name, maxlength: 120 });
    const sel = roleSelect(a.role_id);
    const pw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: 'deixe em branco para não mudar' });
    const m = modal({ title: a.name, body: h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', null, 'Nome'), name),
      h('label', { class: 'field' }, h('span', null, 'Cargo'), sel),
      h('label', { class: 'field' }, h('span', null, 'Nova senha'), pw, h('small', { class: 'help' }, 'Mínimo de 12 caracteres. A pessoa será desconectada.'))),
    actions: [h('button', { class: 'btn primary', onclick: async () => {
      const body = { name: name.value, role_id: sel.value };
      if (pw.value) body.password = pw.value;
      try { await put(A(`/admins/${a.id}`), body); toast('Alterações salvas'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, 'Salvar')] });
  };

  // cargo: nome + lista de funções (checklist)
  const editRole = (r) => {
    const name = h('input', { class: 'input', value: r?.name || '', maxlength: 80, placeholder: 'Ex.: Atendimento, Financeiro, Marketing' });
    const set = new Set(r?.permissions || []);
    const boxes = permissions.map((p) => h('label', { class: 'check role-perm' }, h('input', { type: 'checkbox', value: p.key, checked: set.has(p.key) }),
      h('span', null, h('b', null, p.label), h('small', null, p.help))));
    const all = h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { const on = boxes.some((b) => !b.firstChild.checked); boxes.forEach((b) => { b.firstChild.checked = on; }); } }, 'Marcar/desmarcar todas');
    const m = modal({ title: r ? `Cargo: ${r.name}` : 'Novo cargo', body: h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', null, 'Nome do cargo'), name),
      h('div', { class: 'field' }, h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', null, 'Funções do cargo (o que a pessoa pode ver e fazer)'), all),
        h('div', { class: 'role-perms' }, boxes)),
      h('small', { class: 'help' }, 'Cadastrar pessoas e mudar cargos fica sempre só com administradores de acesso total.')),
    actions: [
      r ? h('button', { class: 'btn danger', style: { marginRight: 'auto' }, onclick: async () => {
        if (!(await confirmDialog(`Excluir o cargo "${r.name}"?`, { danger: true, okLabel: 'Excluir' }))) return;
        try { await del(A(`/roles/${r.id}`)); toast('Cargo excluído'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, icon('trash', 15), 'Excluir') : null,
      h('button', { class: 'btn primary', onclick: async () => {
        const body = { name: name.value, permissions: boxes.filter((b) => b.firstChild.checked).map((b) => b.firstChild.value) };
        try { r ? await put(A(`/roles/${r.id}`), body) : await post(A('/roles'), body); toast('Cargo salvo'); m.close(); refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Salvar cargo')].filter(Boolean) });
    setTimeout(() => name.focus(), 50);
  };

  view.append(head('Equipe e cargos', 'Administradores e funcionários que acessam este painel', h('div', { class: 'row' },
    h('button', { class: 'btn', onclick: () => editRole(null) }, icon('plus', 15), 'Novo cargo'),
    h('button', { class: 'btn primary', onclick: addPerson }, icon('plus', 15), 'Nova pessoa'))),
    card('Pessoas', table(['Nome', 'E-mail', 'Cargo', 'Último acesso', 'Duas etapas', 'Situação', ''], list.map((a) => h('tr', null,
      h('td', null, h('b', null, a.name), a.id === me.id ? h('div', null, h('small', null, 'você')) : null), h('td', null, a.email),
      h('td', null, a.role_id ? pill('blue', a.role_name) : pill('green', 'Administrador')),
      h('td', { class: 'nowrap' }, fmtTs(a.last_login)), h('td', null, a.totp_enabled ? pill('green', 'Ativa') : pill('amber', 'Não')), h('td', null, a.active ? pill('green', 'Ativo') : pill('gray', 'Inativo')),
      h('td', { class: 'actions' }, a.id !== me.id ? h('button', { class: 'btn sm', onclick: () => editPerson(a) }, icon('edit', 14), 'Editar') : null,
        a.id !== me.id && a.totp_enabled ? h('button', { class: 'btn sm ghost', title: 'Para quando a pessoa perdeu o celular e os códigos', onclick: async () => {
        if (!(await confirmDialog(`Desligar a verificação em duas etapas de ${a.name}? Use só se a pessoa perdeu o celular e os códigos de recuperação. Ela poderá entrar só com a senha e deverá ativar de novo.`, { danger: true, okLabel: 'Desligar' }))) return;
        try { await put(A(`/admins/${a.id}`), { reset_2fa: true }); toast('Verificação em duas etapas desligada'); refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Zerar 2 etapas') : null, a.id !== me.id ? h('button', { class: 'btn sm ghost', onclick: async () => {
        if (a.active && !(await confirmDialog(`Desativar o acesso de ${a.name}?`, { danger: true, okLabel: 'Desativar' }))) return;
        try { await put(A(`/admins/${a.id}`), { active: !a.active }); refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, a.active ? 'Desativar' : 'Reativar') : null))))),
    card('Cargos', roles.length ? table(['Cargo', 'Funções', 'Pessoas', ''], roles.map((r) => h('tr', null,
      h('td', null, h('b', null, r.name)),
      h('td', null, h('div', { class: 'role-tags' }, r.permissions.map((k) => pill('gray', permLabel[k] || k)))),
      h('td', { class: 'right' }, r.members),
      h('td', { class: 'actions' }, h('button', { class: 'btn sm', onclick: () => editRole(r) }, icon('edit', 14), 'Editar')))))
      : empty('Nenhum cargo ainda. Crie cargos como "Atendimento" ou "Financeiro" e marque as funções de cada um.')));
}

// ---------------- Registro de ações ----------------
async function auditoria(view) {
  const list = await get(A('/audit'));
  const ACT = { login: 'Entrou', login_falhou: 'Login recusado', criou_admin_inicial: 'Criou o administrador inicial', criou_admin: 'Criou administrador', criou_funcionario: 'Cadastrou funcionário', criou_cargo: 'Criou cargo', alterou_cargo: 'Alterou cargo', excluiu_cargo: 'Excluiu cargo', alterou_admin: 'Alterou administrador',
    alterou_clinica: 'Alterou clínica', excluiu_clinica: 'Excluiu clínica', alterou_taxa_afiliados: 'Alterou a taxa de afiliados', alterou_afiliado: 'Alterou afiliado', alterou_comissao: 'Alterou comissão de afiliado', criou_cupom: 'Criou cupom', respondeu_whatsapp: 'Respondeu no WhatsApp', reconfigurou_aviso_whatsapp_fision: 'Reconfigurou o recebimento do WhatsApp da Fision', alterou_conversa_whatsapp: 'Alterou situação de conversa do WhatsApp', iniciou_conversa_whatsapp: 'Iniciou conversa no WhatsApp', alterou_cupom: 'Alterou cupom', excluiu_cupom: 'Excluiu cupom', respondeu_suporte: 'Respondeu no suporte', conectou_whatsapp_fision: 'Conectou o WhatsApp da Fision', desconectou_whatsapp_fision: 'Desconectou o WhatsApp da Fision', alterou_mensagens_whatsapp_fision: 'Alterou mensagens do WhatsApp da Fision', testou_whatsapp_fision: 'Testou o WhatsApp da Fision', criou_campanha_whatsapp: 'Criou campanha de WhatsApp', enviou_campanha_whatsapp: 'Enviou campanha de WhatsApp', pausou_campanha_whatsapp: 'Pausou campanha de WhatsApp', excluiu_campanha_whatsapp: 'Excluiu campanha de WhatsApp', alterou_suporte: 'Alterou situação do suporte', login_2fa_falhou: 'Código de duas etapas errado', ativou_2fa: 'Ativou duas etapas', desativou_2fa: 'Desativou duas etapas',
    gerou_codigos_recuperacao: 'Gerou códigos de recuperação', criou_campanha: 'Criou campanha', enviou_campanha: 'Enviou campanha', testou_campanha: 'Testou campanha', excluiu_campanha: 'Excluiu campanha', reenviou_falhas_campanha: 'Reenviou falhas da campanha', zerou_2fa_de_admin: 'Zerou duas etapas de outro admin', pediu_nova_senha_admin: 'Pediu nova senha', redefiniu_senha_admin: 'Redefiniu a senha', alterou_config: 'Alterou configuração', removeu_config: 'Removeu configuração', exportou_marketing: 'Exportou contatos de marketing' };
  view.append(head('Registro de ações', 'Últimas 500 ações na área administrativa'),
    card('Ações', list.length ? table(['Data/hora', 'Administrador', 'Ação', 'Alvo', 'Detalhes', 'IP'], list.map((l) => h('tr', null,
      h('td', { class: 'nowrap' }, fmtTs(l.ts)), h('td', null, l.admin_name || '—'), h('td', null, ACT[l.action] || l.action), h('td', null, l.target || '—'),
      h('td', { style: { fontSize: '12px', color: 'var(--muted)', maxWidth: '260px', wordBreak: 'break-all' } }, l.details || ''), h('td', { style: { fontSize: '12px' } }, l.ip || '')))) : empty('Nenhuma ação registrada.')));
}

// ---------------- Início ----------------
async function boot() {
  const route = location.hash.replace(/^#\/?/, '');
  if (route.startsWith('redefinir-senha?')) { const t = new URLSearchParams(route.split('?')[1]).get('t'); if (t) return resetScreen(t); }
  if (route === 'esqueci-senha') return forgotScreen();
  try {
    const st = await get(A('/status'));
    if (st.admin) { me = st.admin; shell = null; router(); return; }
    st.needsSetup ? setupScreen(st.setupEnabled) : loginScreen();
  } catch (e) { root.replaceChildren(h('div', { class: 'content' }, h('div', { class: 'notice' }, icon('alert'), e.message || 'Não foi possível conectar ao servidor.'))); }
}
boot();
