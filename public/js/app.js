import { tr, h, icon, toast, $, loading, LABELS, confirmDialog, brandLogo, langPicker } from './ui.js';
import { featureForRoute, hasFeature, lockedCard } from './pages/planlock.js';
import { get, post } from './api.js';
import { phoneField } from './phone.js';
import { mountSupport, unmountSupport } from './support.js';
import { opinionPage } from './pages/opinion.js';
import { suggestionsPage, offerLabel } from './pages/suggestions.js';
import { state, isClinical, go, getRoute, DEMO } from './state.js';
import { LANG, CURRENCY, setLang, chosenLang, onLang } from './i18n.js';
import { dashboardPage } from './pages/dashboard.js';
import { patientsPage, patientFormPage, patientPage } from './pages/patients.js';
import { recordsListPage, recordEditPage, recordViewPage } from './pages/records.js';
import { agendaPage } from './pages/agenda.js';
import { financePage } from './pages/finance.js';
import { reportsPage } from './pages/reports.js';
import { settingsPage } from './pages/settings.js';
import { exercisesPage, programEditPage } from './pages/exercises.js';
import { initPWA, installButton } from './pwa.js';

const root = $('#root');
// título da aba no idioma das telas
const setTitle = () => { document.title = LANG === 'pt' ? 'Fision — Gestão para fisioterapeutas' : 'Fision — Practice management for physiotherapists'; };
setTitle(); onLang(setTitle);

const NAV = [
  ['dashboard', 'Dashboard', 'dashboard'],
  ['pacientes', 'Pacientes', 'users'],
  ['anamnese', 'Anamnese', 'clipboard', true],
  ['avaliacoes', 'Avaliações', 'activity', true],
  ['planos', 'Planos de tratamento', 'target', true],
  ['evolucoes', 'Evoluções', 'trending', true],
  ['exercicios', 'Exercícios', 'target', true],
  ['agenda', 'Agenda', 'calendar'],
  ['financeiro', 'Financeiro', 'wallet'],
  ['relatorios', 'Relatórios', 'file'],
  ['sugestoes', 'Sugestões', 'send'],
  ['configuracoes', 'Configurações', 'settings'],
];

// ---------------- Autenticação ----------------
function authShell(form) {
  root.replaceChildren(h('div', { class: 'auth' },
    h('div', { class: 'auth-art' },
      brandLogo('Gestão para fisioterapeutas', { size: 56 }),
      h('div', null,
        h('h1', null, 'Organização, produtividade e evolução clínica ', h('em', null, 'para fisioterapeutas.')),
        h('p', null, 'Anamnese, avaliação, plano de tratamento, evolução das sessões, agenda e financeiro — com segurança e adequação à LGPD.'),
        h('ul', null, ['Registros clínicos criptografados', 'Controle de acesso por perfil', 'Registro de alterações e backups automáticos', 'Documentos prontos para impressão e PDF']
          .map((t) => h('li', null, icon('check', 16), t)))),
      h('small', { style: { color: '#7fa79c' } }, 'Dados de saúde são dados pessoais sensíveis (LGPD, art. 5º, II). Acesso restrito a profissionais autorizados.')),
    h('div', { class: 'auth-form' }, form, h('div', { class: 'auth-install' }, langPicker(), installButton('btn ghost sm')))));
}


function loginScreen() {
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username', required: true });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Entrar');
  const form = h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true;
    try { await post('/login', { email: email.value, password: pw.value }); await boot(); }
    catch (err) { toast(err.message, 'error'); btn.disabled = false; pw.select(); }
  } },
    h('div', null, h('h2', null, 'Entrar'), h('p', null, 'Acesse com seu e-mail e senha individuais.')),
    h('label', { class: 'field' }, h('span', null, 'E-mail'), email),
    h('label', { class: 'field' }, h('span', null, 'Senha'), pw),
    btn,
    DEMO ? null : h('p', { class: 'auth-switch', style: { marginTop: '10px' } }, h('a', { href: '#/esqueci-senha', onclick: (e) => { e.preventDefault(); forgotScreen(email.value); } }, 'Esqueci minha senha')),
    DEMO ? demoLogin(async (who) => { try { await post('/login', { email: `${who}@demo.fisio`, password: 'demo1234' }); await boot(); } catch (err) { toast(err.message, 'error'); } })
      : h('p', { class: 'auth-switch' }, 'Ainda não usa a Fision? ', h('a', { href: '#/criar-conta', onclick: (e) => { e.preventDefault(); signupScreen(); } }, `Crie sua conta — ${TRIAL_DAYS} dias grátis`)));
  authShell(form); if (!DEMO) setTimeout(() => email.focus(), 50);
}

// ---------------- Esqueci minha senha ----------------
function forgotScreen(prefill = '') {
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username', required: true, value: prefill });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Enviar link');
  const box = h('div', { class: 'stack' });
  const backLink = () => h('p', { class: 'auth-switch' }, h('a', { href: '#/', onclick: (e) => { e.preventDefault(); history.replaceState(null, '', '#/'); loginScreen(); } }, '← Voltar para o login'));
  const form = h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true;
    try {
      const r = await post('/password/forgot', { email: email.value });
      box.replaceChildren(h('div', { class: 'notice info' }, icon('check'), h('span', null, r.message)));
      btn.hidden = true; email.disabled = true;
    } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
  } },
    h('div', null, h('h2', null, 'Esqueci minha senha'), h('p', null, 'Informe o e-mail da sua conta. Enviaremos um link para você criar uma nova senha.')),
    h('label', { class: 'field' }, h('span', null, 'E-mail'), email),
    btn, box, backLink());
  history.replaceState(null, '', '#/esqueci-senha');
  authShell(form); setTimeout(() => email.focus(), 50);
}

async function resetScreen(token) {
  history.replaceState(null, '', '#/redefinir-senha'); // tira o código da barra de endereço
  const done = (msg) => { history.replaceState(null, '', '#/'); loginScreen(); if (msg) toast(msg); };
  let info;
  try { info = await post('/password/check', { token }); }
  catch (err) {
    authShell(h('div', { class: 'auth-box stack' }, h('div', null, h('h2', null, 'Link inválido')),
      h('div', { class: 'notice' }, icon('alert'), h('span', null, err.message)),
      h('button', { class: 'btn primary', onclick: () => forgotScreen() }, 'Pedir um novo link'),
      h('p', { class: 'auth-switch' }, h('a', { href: '#/', onclick: (e) => { e.preventDefault(); done(); } }, '← Voltar para o login'))));
    return;
  }
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minLength: 8 });
  const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Salvar nova senha');
  const form = h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault();
    if (pw.value !== pw2.value) { toast('As duas senhas não são iguais', 'error'); pw2.select(); return; }
    btn.disabled = true;
    try { await post('/password/reset', { token, password: pw.value }); done('Senha alterada. Entre com a nova senha.'); }
    catch (err) { toast(err.message, 'error'); btn.disabled = false; }
  } },
    h('div', null, h('h2', null, 'Criar nova senha'), h('p', null, `Conta: ${info.email}`)),
    h('input', { type: 'email', autocomplete: 'username', value: info.email, hidden: true, readOnly: true }),
    h('label', { class: 'field' }, h('span', null, 'Nova senha'), pw, h('small', { class: 'help' }, 'Pelo menos 8 caracteres, com letras e números.')),
    h('label', { class: 'field' }, h('span', null, 'Repita a nova senha'), pw2),
    btn,
    h('small', { class: 'help' }, 'Ao salvar, todas as sessões abertas com esta conta serão encerradas.'));
  authShell(form); setTimeout(() => pw.focus(), 50);
}

function demoLogin(enter) {
  const opt = (who, title, desc) => h('button', { type: 'button', class: 'demo-login', onclick: () => enter(who) }, h('b', null, title), h('small', null, desc));
  return h('div', { class: 'stack', style: { gap: '8px', marginTop: '6px' } },
    h('div', { class: 'demo-divider' }, h('span', null, 'Versão de demonstração — entre com um perfil')),
    opt('admin', 'Administradora · Dra. Helena Prado', 'Acesso total: prontuários, financeiro, usuários e auditoria'),
    opt('fisio', 'Fisioterapeuta · Dr. Bruno Tavares', 'Vê apenas os próprios pacientes'),
    opt('recepcao', 'Recepção · Patrícia Nunes', 'Cadastro, agenda e financeiro, sem dados clínicos'),
    h('small', null, 'Todos os dados são fictícios e ficam salvos só neste navegador. Senha dos três perfis: demo1234.'));
}

// convite de afiliado: /app?ref=codigo (as landing pages guardam o mesmo código ao abrir /?ref=codigo)
try {
  const m = location.search.match(/[?&]ref=([a-z0-9]{6,12})(?:&|$)/i);
  if (m) localStorage.setItem('fision_ref', JSON.stringify({ code: m[1].toLowerCase(), at: Date.now() }));
} catch { /* navegação privada */ }
// perfil escolhido na /comece ("O que você é?") ou no endereço (/app?perfil=clinica): já vem marcado no cadastro
try {
  const m = location.search.match(/[?&]perfil=(autonomo|clinica)(?:&|$)/);
  if (m) localStorage.setItem('fision_perfil', JSON.stringify({ v: m[1], at: Date.now() }));
} catch { /* navegação privada */ }
const chosenPerfil = () => {
  try { const r = JSON.parse(localStorage.getItem('fision_perfil') || 'null'); return r && ['autonomo', 'clinica'].includes(r.v) && Date.now() - r.at < 30 * 864e5 ? r.v : ''; } catch { return ''; }
};
const inviteCode = () => {
  try { const r = JSON.parse(localStorage.getItem('fision_ref') || 'null'); return r && Date.now() - r.at < 90 * 864e5 ? r.code : undefined; } catch { return undefined; }
};
let TRIAL_DAYS = 7; // atualizado com o valor configurado no /admin
let PRICE = 29.9; // preço mensal configurado no /admin (o mesmo da página /comece)
fetch('/api/public/plan').then((r) => r.json()).then((p) => { if (p.trial_days) TRIAL_DAYS = p.trial_days; if (p.price) PRICE = Number(p.price); }).catch(() => {});
// Cadastro: só o que é preciso para liberar o teste. O CREFITO fica para o Perfil (tela aberta logo depois).
function signupScreen() {
  const f = {
    clinic_name: h('input', { class: 'input', required: true, name: 'clinic_name', placeholder: 'Ex.: Clínica Movimento ou seu nome' }),
    name: h('input', { class: 'input', required: true, name: 'name', autocomplete: 'name' }),
    email: h('input', { class: 'input', type: 'email', name: 'email', autocomplete: 'username', required: true }),
    phone: phoneField({ required: true }),
    password: h('input', { class: 'input', type: 'password', name: 'password', autocomplete: 'new-password', required: true }),
    password2: h('input', { class: 'input', type: 'password', name: 'password2', autocomplete: 'new-password', required: true }),
    terms: h('input', { type: 'checkbox', name: 'terms' }),
    marketing: h('input', { type: 'checkbox' }),
    whatsapp: h('input', { type: 'checkbox' }),
    perfil: h('select', { class: 'input', name: 'perfil', required: true },
      h('option', { value: '' }, 'Escolha uma opção'),
      h('option', { value: 'autonomo' }, 'Fisioterapeuta autônomo (atendo sozinho)'),
      h('option', { value: 'clinica' }, 'Clínica com equipe (2 ou mais pessoas)')),
  };
  f.phone.input.name = 'phone';
  f.perfil.value = chosenPerfil();
  const btn = h('button', { class: 'btn primary', type: 'submit' }, `Começar teste grátis de ${TRIAL_DAYS} dias`);
  // Funil do cadastro (GA4): aberto → iniciado (1ª interação) → erros por campo (sem os valores) → teste ativado
  const track = (name, params = {}, opts) => window.fisionPixel?.track(name, { content_name: 'cadastro', ...params }, opts);
  track('SignupView');
  let started = false;
  const start = () => { if (!started) { started = true; track('SignupStart'); } };
  const fail = (field, type) => track('SignupError', { field, error_type: type });
  const form = h('form', { class: 'auth-box stack', onsubmit: async (e) => {
    e.preventDefault();
    if (!f.phone.valid()) { fail('phone', 'formato'); f.phone.focus(); return toast(f.phone.country().iso === 'BR' ? 'Informe o telefone com DDD (ex.: (11) 98765-4321)' : `Confira o telefone: o número de ${tr(f.phone.country().name)} está incompleto`, 'error'); }
    if (f.password.value !== f.password2.value) { fail('password2', 'diferente'); return toast('As senhas não conferem', 'error'); }
    if (!f.terms.checked) { fail('terms', 'nao_marcado'); return toast('Para continuar, aceite os Termos de Uso e a Política de Privacidade', 'error'); }
    btn.disabled = true;
    try {
      let timezone; try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* sem fuso */ }
      const r = await post('/signup', { perfil: f.perfil.value || undefined, clinic_name: f.clinic_name.value, name: f.name.value, phone: f.phone.value(), email: f.email.value, password: f.password.value, accept_terms: true, marketing_opt_in: f.marketing.checked, whatsapp_opt_in: f.whatsapp.checked, ref: inviteCode(), lang: LANG, timezone });
      // conta criada = teste ativado. Uma vez por conta, mesmo que a tela seja recarregada (sem dados pessoais)
      const once = `fision_trial_evt_${String(r.email || '').toLowerCase()}`;
      let sent = false; try { sent = !!localStorage.getItem(once); localStorage.setItem(once, '1'); } catch { /* navegação privada */ }
      if (!sent) {
        // mesmo id dos eventos que o servidor manda (API de Conversões): o Meta conta uma vez só
        const ev = r.meta_events || {};
        // valor = preço do plano que combina com o perfil (o mesmo que o servidor manda)
        const val = ev.value > 0 ? ev.value : 'plano';
        const cat = ev.perfil ? { content_category: ev.perfil, perfil: ev.perfil } : {};
        track('CompleteRegistration', { status: true, currency: CURRENCY, value: val, ...cat }, ev.registration ? { eventID: ev.registration } : undefined);
        window.fisionPixel?.track('StartTrial', { currency: CURRENCY, value: val, predicted_ltv: ev.value > 0 ? Math.round(ev.value * 1200) / 100 : 'plano', ...cat }, ev.trial ? { eventID: ev.trial } : undefined);
      }
      toast(r.verification_sent ? `Conta criada! Enviamos um link de confirmação para ${r.email}.` : 'Conta criada! Bem-vindo(a) à Fision.'); location.hash = '#/configuracoes/perfil'; await boot();
    } catch (err) {
      // erro do servidor: só o tipo (o texto e os valores digitados não vão para o GA4)
      const m = String(err.message || '');
      if (/já existe uma conta/i.test(m)) fail('email', 'ja_cadastrado');
      else if (/e-mail/i.test(m)) fail('email', 'formato');
      else if (/senha/i.test(m)) fail('password', 'senha_fraca');
      else if (/telefone/i.test(m)) fail('phone', 'formato');
      else if (/tentativas/i.test(m)) fail('servidor', 'limite_de_tentativas');
      else fail('servidor', err.status ? `http_${err.status}` : 'sem_conexao');
      toast(err.message, 'error'); btn.disabled = false;
    }
  } },
    h('div', null, h('h2', null, `Crie sua conta e comece seus ${TRIAL_DAYS} dias grátis`),
      h('p', null, LANG === 'pt' ? `Sem cartão. Depois, ${PRICE.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/mês se você decidir continuar.` : `${TRIAL_DAYS} dias grátis, sem cartão de crédito. Depois, assine para continuar registrando — seus dados ficam sempre disponíveis para consulta.`)),
    LANG === 'pt' ? h('label', { class: 'field' }, h('span', null, 'Como você atende?'), f.perfil) : null,
    h('label', { class: 'field' }, h('span', null, 'Nome da clínica ou consultório'), f.clinic_name, h('small', { class: 'help' }, 'Aparece nos documentos e nas mensagens aos pacientes. Se atende sozinho, use o seu nome.')),
    h('label', { class: 'field' }, h('span', null, 'Seu nome completo'), f.name),
    h('label', { class: 'field' }, h('span', null, 'E-mail (será seu login)'), f.email),
    h('label', { class: 'field' }, h('span', null, 'Telefone / WhatsApp'), f.phone.el, h('small', { class: 'help' }, 'Para a equipe da Fision falar com você durante o teste e enviar avisos da sua conta.')),
    h('label', { class: 'field' }, h('span', null, 'Senha'), f.password, h('small', { class: 'help' }, 'Mínimo de 8 caracteres, com letras e números.')),
    h('label', { class: 'field' }, h('span', null, 'Confirmar senha'), f.password2),
    h('label', { class: 'terms-check' }, f.terms, h('span', null, 'Li e aceito os ', h('a', { href: LANG === 'pt' ? '/termos.html' : '/en/terms.html', target: '_blank', rel: 'noopener' }, 'Termos de Uso'), ' e a ', h('a', { href: LANG === 'pt' ? '/privacidade.html' : '/en/privacy.html', target: '_blank', rel: 'noopener' }, 'Política de Privacidade'), '.')),
    h('label', { class: 'terms-check' }, f.marketing, h('span', null, 'Quero receber novidades, dicas e ofertas da Fision por e-mail (opcional — dá para cancelar a qualquer momento).')),
    LANG === 'pt' ? h('label', { class: 'terms-check' }, f.whatsapp, h('span', null, 'Quero receber novidades, lembretes e ofertas da Fision pelo WhatsApp (opcional — para sair, é só responder SAIR).')) : null, // o WhatsApp da Fision fala português
    btn,
    h('p', { class: 'auth-switch' }, 'Já tem conta? ', h('a', { href: '#/', onclick: (e) => { e.preventDefault(); loginScreen(); } }, 'Entrar')));
  // 1ª interação de verdade (o foco automático no primeiro campo não conta)
  form.addEventListener('input', start); form.addEventListener('change', start);
  // campo obrigatório vazio ou e-mail mal escrito (validação do próprio navegador)
  form.addEventListener('invalid', (e) => {
    const el = e.target; const v = el.validity || {};
    fail(el.name || 'campo', v.valueMissing ? 'vazio' : v.typeMismatch ? 'formato' : 'invalido');
  }, true);
  authShell(form); setTimeout(() => f.clinic_name.focus(), 50);
}

// Aviso de teste grátis / assinatura no topo do sistema
// Aviso de e-mail ainda não confirmado (com botão para reenviar o link)
function verifyBanner() {
  if (DEMO || !state.user || state.user.email_verified !== false) return null;
  const btn = h('button', { class: 'btn sm' }, 'Reenviar link');
  const bar = h('div', { class: 'billing-banner' }, icon('alert', 16),
    h('span', null, h('b', null, 'Confirme seu e-mail. '), `Enviamos um link de confirmação para ${state.user.email}. Não chegou? Confira o spam ou peça de novo.`), btn);
  btn.onclick = async () => {
    btn.disabled = true;
    try { const r = await post('/email/resend'); toast(`Link enviado para ${r.email}`); btn.textContent = tr('Enviado'); }
    catch (e) { toast(e.message, 'error'); btn.disabled = false; }
  };
  return bar;
}

// Link do e-mail de confirmação: #/confirmar-email?t=...
async function confirmEmailScreen(token) {
  history.replaceState(null, '', '#/confirmar-email'); // tira o código da barra de endereço
  let ok = false; let msg;
  try { const r = await post('/email/verify', { token }); ok = true; msg = `O e-mail ${r.email} foi confirmado. Obrigado!`; }
  catch (e) { msg = e.message; }
  let logged = false;
  try { await loadSession(); logged = true; } catch { /* sem sessão neste navegador */ }
  const go2 = () => { history.replaceState(null, '', '#/dashboard'); if (logged) { shell = null; router(); } else loginScreen(); };
  authShell(h('div', { class: 'auth-box stack' },
    h('div', null, h('h2', null, ok ? 'E-mail confirmado' : 'Não foi possível confirmar')),
    h('div', { class: `notice ${ok ? 'info' : ''}` }, icon(ok ? 'check' : 'alert'), h('span', null, msg)),
    h('button', { class: 'btn primary', onclick: go2 }, logged ? 'Ir para o sistema' : 'Entrar')));
}

function billingBanner() {
  const c = state.clinic; if (!c || DEMO) return null;
  const a = c.access; const admin = state.user.role === 'admin';
  const go2 = admin ? h('a', { class: 'btn sm', href: '#/configuracoes/assinatura' }, 'Assinar agora') : null;
  if (a.mode === 'readonly') {
    return h('div', { class: 'billing-banner warn' }, icon('alert', 16), h('span', null,
      a.reason === 'trial_ended' ? h('b', null, 'Seu teste grátis terminou. ') : h('b', null, 'A assinatura da clínica não está ativa. '),
      'Os dados continuam disponíveis para consulta e exportação, mas novos registros estão bloqueados.', admin ? '' : ' Fale com o administrador da clínica.'), go2);
  }
  if (a.reason === 'trial') {
    return h('div', { class: 'billing-banner' }, icon('clock', 16), h('span', null,
      a.trial_days_left <= 1 ? 'Último dia do teste grátis.' : `Teste grátis: faltam ${a.trial_days_left} dias.`), go2);
  }
  if (a.reason === 'past_due' && admin) {
    return h('div', { class: 'billing-banner warn' }, icon('alert', 16), h('span', null, 'Não conseguimos cobrar a assinatura. Atualize a forma de pagamento para não perder o acesso.'),
      h('a', { class: 'btn sm', href: '#/configuracoes/assinatura' }, 'Atualizar pagamento'));
  }
  return null;
}

// Convite do 6º dia do teste: opinião em troca de desconto na assinatura
function offerBanner() {
  const o = state.clinic?.feedback_offer;
  if (DEMO || !o || o.done) return null;
  return h('div', { class: 'billing-banner offer-banner' }, h('span', { class: 'emo', 'aria-hidden': 'true' }, '🎁'),
    h('span', null, h('b', null, tr('Ganhe {0}. ').replace('{0}', offerLabel(o))), 'Conte em 2 minutos o que está achando da Fision e o que podemos melhorar.'),
    h('a', { class: 'btn sm primary', href: '#/sugestoes?oferta=1' }, 'Dar minha opinião'));
}

// ---------------- Layout ----------------
let shell = null;
function buildShell() {
  const u = state.user;
  const initials = u.name.split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase();
  const nav = h('nav', { class: 'nav', 'aria-label': 'Menu principal' },
    NAV.filter((n) => !n[3] || isClinical()).map(([path, label, ic], i) =>
      h('a', { href: `#/${path}`, 'data-path': path, onclick: () => app.classList.remove('menu-open') }, icon(ic), h('span', { class: 'grow' }, label))));
  const content = h('main', { class: 'content', id: 'content', tabindex: '-1' });
  const app = h('div', { class: 'app' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, brandLogo(state.settings.clinic_name || 'Gestão para fisioterapeutas', { size: 36 })),
      nav,
      h('div', { class: 'side-install' }, installButton()),
      h('div', { class: 'side-foot' }, h('div', { class: 'avatar' }, initials),
        h('div', { class: 'who' }, h('b', null, u.name), h('small', null, LABELS.role[u.role])),
        h('button', { class: 'icon-btn', title: 'Sair', 'aria-label': 'Sair', onclick: logout }, icon('logout')))),
    h('div', { class: 'main' },
      h('header', { class: 'topbar' }, h('button', { class: 'icon-btn', 'aria-label': 'Abrir menu', onclick: () => app.classList.toggle('menu-open') }, icon('menu', 22)), brandLogo(null, { size: 28 })),
      DEMO ? h('div', { class: 'demo-banner' }, h('span', null, h('b', null, 'Demonstração'), ' · dados fictícios, salvos só neste navegador. Não insira dados reais de pacientes.'), h('button', { class: 'btn sm', onclick: resetDemo }, 'Restaurar dados de exemplo')) : null,
      verifyBanner(),
      billingBanner(),
      offerBanner(),
      content));
  app.addEventListener('click', (e) => { if (app.classList.contains('menu-open') && e.target === app) app.classList.remove('menu-open'); });
  root.replaceChildren(app);
  shell = { app, nav, content };
}

async function resetDemo() {
  if (!(await confirmDialog('Apagar tudo o que você fez nesta demonstração e voltar aos dados de exemplo?', { okLabel: 'Restaurar', danger: true }))) return;
  window.FISIO_BACKEND.reset(); state.user = null; shell = null; go(''); loginScreen(); toast('Dados de exemplo restaurados');
}

async function logout() {
  unmountSupport();
  try { await post('/logout'); } catch { /* ignora */ }
  state.user = null; shell = null; if (DEMO) go(''); else location.hash = ''; loginScreen();
}
window.addEventListener('fisio:logout', () => { unmountSupport(); if (state.user) { state.user = null; shell = null; toast('Sessão expirada. Entre novamente.', 'error'); loginScreen(); } });

// ---------------- Roteador ----------------
const ROUTES = [
  [/^dashboard$/, () => dashboardPage],
  [/^pacientes$/, () => patientsPage],
  [/^pacientes\/novo$/, () => patientFormPage],
  [/^pacientes\/(\d+)\/editar$/, () => patientFormPage],
  [/^pacientes\/(\d+)(?:\/(\w+))?$/, () => patientPage],
  [/^(anamnese|avaliacoes|planos|evolucoes)$/, () => recordsListPage, true],
  [/^registro\/(anamnese|avaliacao|plano|evolucao)\/novo\/(\d+)$/, () => recordEditPage, true],
  [/^registro\/(avaliacao)\/novo\/(\d+)\/(fisica)$/, () => recordEditPage, true],
  [/^registro\/(\d+)\/editar$/, () => recordEditPage, true],
  [/^registro\/(\d+)$/, () => recordViewPage, true],
  [/^exercicios$/, () => exercisesPage, true],
  [/^programa\/(novo)\/(\d+)$/, () => programEditPage, true],
  [/^programa\/(\d+)\/editar$/, () => programEditPage, true],
  [/^agenda$/, () => agendaPage],
  [/^financeiro(?:\/(\w+))?$/, () => financePage],
  [/^relatorios$/, () => reportsPage],
  [/^configuracoes(?:\/(\w+))?$/, () => settingsPage],
  [/^opiniao$/, () => opinionPage],
  [/^sugestoes$/, () => suggestionsPage],
];

let renderSeq = 0;
let tourShown = false;
async function router() {
  if (!state.user) return;
  if (!shell) buildShell();
  const raw = getRoute();
  const [path, query] = raw.split('?');
  if (!path || path === 'criar-conta') return go('#/dashboard');
  const top = path.split('/')[0];
  const navKey = top === 'programa' ? 'pacientes' : top === 'registro' ? { anamnese: 'anamnese', avaliacao: 'avaliacoes', plano: 'planos', evolucao: 'evolucoes' }[path.split('/')[1]] || 'pacientes' : top;
  shell.nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.path === navKey));
  const r = ROUTES.find(([re]) => re.test(path));
  const c = shell.content;
  if (!r) { c.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Página não encontrada.'))); return; }
  if (r[2] && !isClinical()) { c.replaceChildren(h('div', { class: 'notice' }, icon('shield'), 'Seu perfil não tem acesso aos registros clínicos (prontuário).')); return; }
  // tela de um recurso que o plano da clínica não inclui (as abas de Configurações tratam o seu próprio caso)
  const lockF = top !== 'configuracoes' ? featureForRoute(path) : null;
  if (lockF && !hasFeature(lockF)) { c.replaceChildren(lockedCard(lockF)); return; }
  const params = path.match(r[0]).slice(1);
  const seq = ++renderSeq;
  c.replaceChildren(loading());
  const view = h('div');
  try {
    await r[1]()(view, params, new URLSearchParams(query || ''));
    if (seq !== renderSeq) return;
    c.replaceChildren(view); window.scrollTo(0, 0);
    // tutorial guiado: só no primeiro acesso de cada usuário
    if (!DEMO && state.user && state.user.tour_done === false && !tourShown) { tourShown = true; import('./tour.js').then((m) => m.startTour()).catch(() => {}); }
  } catch (err) {
    if (seq !== renderSeq) return;
    console.error(err);
    c.replaceChildren(h('div', { class: 'notice' }, icon('alert'), err.message || 'Erro ao carregar a página'));
  }
}
// permite que páginas peçam re-renderização da rota atual
window.addEventListener('fisio:refresh', router);
window.addEventListener('hashchange', router);
window.addEventListener('fisio:route', router);
// Demonstração: links internos (#/...) navegam sem alterar a URL
if (DEMO) document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href^="#/"]'); if (a) { e.preventDefault(); go(a.getAttribute('href')); } });

async function loadSession() {
  const me = await get('/me');
  state.user = me.user; state.settings = me.settings; state.clinic = me.clinic || null;
  // idioma: o escolhido neste navegador vale; senão, o da clínica. A moeda é sempre a da clínica.
  const cl = state.clinic?.lang || 'pt';
  await setLang(chosenLang() || cl, { currency: state.clinic?.currency || (cl === 'pt' ? 'BRL' : 'USD') });
  state.professionals = await get('/users').then((us) => us.filter((u) => u.role !== 'recepcao' && u.active !== 0));
}


async function boot() {
  // link do e-mail "Esqueci minha senha": #/redefinir-senha?t=...
  const route = getRoute();
  if (!DEMO && route.startsWith('redefinir-senha?')) {
    const t = new URLSearchParams(route.split('?')[1]).get('t');
    if (t) return resetScreen(t);
  }
  if (!DEMO && route === 'esqueci-senha') return forgotScreen();
  if (!DEMO && route.startsWith('confirmar-email?')) {
    const t = new URLSearchParams(route.split('?')[1]).get('t');
    if (t) return confirmEmailScreen(t);
  }
  try {
    await loadSession();
    shell = null; router();
    if (!DEMO) mountSupport(); // bolinha do chat de suporte
  } catch (e) {
    if (e.status !== 401 && e.status !== 403) {
      const msg = navigator.onLine ? 'Não foi possível conectar ao servidor.' : 'Você está sem internet. A Fision precisa de conexão para acessar os dados da clínica.';
      root.replaceChildren(h('div', { class: 'content', 'data-offline': '' }, h('div', { class: 'notice' }, icon('alert'), h('span', { style: { flex: 1 } }, msg),
        h('button', { class: 'btn sm', onclick: () => { root.replaceChildren(loading()); boot(); } }, 'Tentar de novo'))));
      return;
    }
    if (e.status === 403) toast(e.message, 'error');
    !DEMO && getRoute() === 'criar-conta' ? signupScreen() : loginScreen();
  }
}
initPWA({ demo: DEMO });
// voltou a conexão enquanto a tela de "sem internet" estava aberta: tenta de novo sozinho
window.addEventListener('online', () => { if (!state.user && root.querySelector('[data-offline]')) boot(); });
boot();
