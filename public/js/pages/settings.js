import { h, tr, langPicker, icon, toast, buildForm, badge, fmtDT, empty, LABELS, modal, confirmDialog, money, downloadFile, csvCell } from '../ui.js';
import { LOCALE, LANGS } from '../i18n.js';
import { get, post, put, del, qs } from '../api.js';
import { state, isAdmin, reloadSettings, isBR } from '../state.js';
import { recebimentosTab } from './paylink.js';
import { portalSettingsTab } from './portal.js';
import { whatsappTab } from './whatsapp.js';
import { affiliateTab } from './affiliate.js';
import { phoneField } from '../phone.js';
import { offerLabel } from './suggestions.js';
import { pickImage } from '../imagePick.js';
import { featureForRoute, hasFeature, lockedCard } from './planlock.js';


const refresh = () => dispatchEvent(new Event('fisio:refresh'));

export async function settingsPage(view, [tab], query) {
  const tabs = [['perfil', 'Profissional e clínica', true], ['usuarios', 'Usuários e acesso', true], ['seguranca', 'Minha conta'], ['lgpd', 'LGPD', true], ['agendamento', 'Agendamento online', true], ['recebimentos', 'Recebimentos', true], ['portal', 'Portal do paciente', true], ['whatsapp', 'WhatsApp', true], ['assinatura', 'Assinatura e dados', true], ['indique', 'Indique e ganhe', true], ['auditoria', 'Registro de alterações', true]]
    .filter((t) => (!t[2] || isAdmin()) && (t[0] !== 'indique' || (state.clinic?.affiliate_program && isBR())) && (t[0] !== 'recebimentos' || isBR()));
  tab = tab || tabs[0][0];
  const body = h('div');
  view.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Configurações'), h('p', null, 'Dados do profissional, usuários, segurança, privacidade e assinatura.'))),
    h('nav', { class: 'tabs' }, tabs.map(([k, l]) => h('a', { href: `#/configuracoes/${k}`, class: k === tab ? 'on' : '' }, l))), body);
  const T = { perfil, usuarios, seguranca, lgpd, agendamento: agendamentoOnline, recebimentos: recebimentosTab, portal: portalSettingsTab, whatsapp: whatsappTab, assinatura, indique: affiliateTab, auditoria };
  if (!tabs.find((t) => t[0] === tab)) return body.append(h('div', { class: 'notice' }, icon('shield'), 'Acesso restrito ao administrador.'));
  const lockF = featureForRoute(`configuracoes/${tab}`);
  if (lockF && !hasFeature(lockF)) return body.append(lockedCard(lockF));
  await T[tab](body, query);
}

const CURRENCIES = [['BRL', 'R$ — Real'], ['USD', 'US$ — US Dollar'], ['EUR', '€ — Euro'], ['GBP', '£ — Pound sterling'], ['PLN', 'zł — Złoty'], ['CAD', 'CA$ — Canadian dollar'], ['AUD', 'A$ — Australian dollar']];
async function perfil(body) {
  const form = buildForm([
    { type: 'section', label: 'Identificação nos documentos' },
    { key: 'professional_name', label: 'Nome do profissional responsável', span: true },
    { key: 'crefito', label: 'CREFITO' },
    isBR() ? { key: 'professional_cpf', label: 'CPF do profissional', mask: 'cpf', help: 'Exibido nos recibos (exigido para dedução no IR do paciente).' } : null,
    { key: 'clinic_name', label: 'Nome da clínica / consultório (opcional)', span: true },
    { key: 'phone', label: 'Telefone', type: 'intlphone' },
    { key: 'email', label: 'E-mail', type: 'email' },
    { key: 'address', label: 'Endereço', span: true },
    { key: 'city', label: 'Cidade/UF (para local e data nos documentos)' },
    { key: 'timezone', label: 'Fuso horário da clínica', type: 'select', options: Object.entries(await get('/timezones')), empty: false, help: 'Usado para "hoje", agenda e datas dos registros.' },
    { key: 'clinic_lang', label: 'Idioma da clínica', type: 'select', options: Object.entries(LANGS), empty: false, help: 'Usado nas mensagens e e-mails enviados aos pacientes e na página de agendamento.' },
    { key: 'currency', label: 'Moeda', type: 'select', options: CURRENCIES, empty: false },
  ].filter(Boolean), { ...state.settings, clinic_lang: state.clinic?.lang || 'pt', currency: state.clinic?.currency || 'BRL' });
  body.append(h('div', { class: 'card' }, h('div', { class: 'card-body stack' }, form,
    h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn primary', onclick: async () => {
      if (!form.validate()) return;
      const v = form.getValues();
      const changedRegion = v.clinic_lang !== (state.clinic?.lang || 'pt') || v.currency !== (state.clinic?.currency || 'BRL');
      try {
        await put('/settings', v); await reloadSettings(); toast('Configurações salvas');
        if (changedRegion) setTimeout(() => location.reload(), 600); // idioma/moeda da clínica: recarrega para aplicar em tudo
      } catch (e) { toast(e.message, 'error'); }
    } }, icon('check', 16), 'Salvar')))));
}

async function usuarios(body) {
  const users = await get('/users');
  const edit = (u = {}) => {
    const form = buildForm([
      { key: 'name', label: 'Nome completo', required: true, span: true },
      { key: 'email', label: 'E-mail (login)', type: 'email', required: true },
      { key: 'role', label: 'Perfil de acesso', type: 'select', options: Object.entries(LABELS.role), empty: false, default: 'fisio' },
      { key: 'crefito', label: 'CREFITO (fisioterapeutas)' },
      { key: 'password', label: u.id ? 'Nova senha (deixe em branco para manter)' : 'Senha inicial', type: 'password', required: !u.id, autocomplete: 'new-password', help: 'Mínimo 8 caracteres, com letras e números.' },
    ], { ...u, password: '' });
    const m = modal({ title: u.id ? 'Editar usuário' : 'Novo usuário', body: h('div', { class: 'stack' }, form,
      h('div', { class: 'notice info' }, icon('shield'), h('div', null, h('b', null, 'Perfis: '), 'Administrador — acesso total. Fisioterapeuta — prontuários dos pacientes sob sua responsabilidade, agenda e financeiro. Recepção — cadastro, agenda e financeiro, sem acesso a dados clínicos.'))),
    actions: [
      u.id && u.id !== state.user.id ? h('button', { class: 'btn ghost', style: { marginRight: 'auto' }, onclick: async () => { try { await put(`/users/${u.id}`, { active: !u.active }); m.close(); toast(u.active ? 'Usuário desativado' : 'Usuário reativado'); refresh(); } catch (e) { toast(e.message, 'error'); } } }, u.active ? 'Desativar acesso' : 'Reativar acesso') : null,
      h('button', { class: 'btn primary', onclick: async () => {
        if (!form.validate()) return; const v = form.getValues(); if (!v.password) delete v.password;
        try { const r = u.id ? await put(`/users/${u.id}`, v) : await post('/users', v); m.close(); toast(r?.verification_sent ? `Usuário salvo. Enviamos um link de confirmação para ${v.email}.` : 'Usuário salvo'); state.professionals = (await get('/users')).filter((x) => x.role !== 'recepcao' && x.active); refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Salvar')] });
  };
  body.append(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Usuários'), h('button', { class: 'btn primary sm', onclick: () => edit() }, icon('plus', 15), 'Novo usuário')),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Nome', 'E-mail', 'Perfil', 'CREFITO', 'Último acesso', 'Situação'].map((t) => h('th', null, t)))),
      h('tbody', null, users.map((u) => h('tr', { class: 'click', onclick: () => edit(u) }, h('td', null, h('b', null, u.name)), h('td', null, u.email), h('td', null, LABELS.role[u.role]), h('td', null, u.crefito || '—'),
        h('td', null, u.last_login ? fmtDT(u.last_login.replace(' ', 'T')) : 'Nunca'), h('td', null, u.active ? badge('ativo') : badge('inativo', 'status')))))))));
}

async function seguranca(body) {
  const mk = await get('/me/marketing').catch(() => ({ opt_in: false }));
  const wa = await get('/me/whatsapp').catch(() => ({ phone: '', marketing: false, agenda: false, available: false }));
  const waPhone = phoneField({ value: wa.phone || state.settings?.phone || '' });
  const waAgenda = h('input', { type: 'checkbox', checked: wa.agenda });
  const waMk = h('input', { type: 'checkbox', checked: wa.marketing });
  const waSave = h('button', { class: 'btn primary', type: 'button' }, 'Salvar');
  waSave.onclick = async () => {
    if ((waAgenda.checked || waMk.checked) && !waPhone.valid()) { waPhone.focus(); return toast('Informe o seu WhatsApp completo, com DDD', 'error'); }
    waSave.disabled = true;
    try { await put('/me/whatsapp', { phone: waPhone.value(), agenda: waAgenda.checked, marketing: waMk.checked }); toast('Preferências do WhatsApp salvas'); }
    catch (e) { toast(e.message, 'error'); }
    waSave.disabled = false;
  };
  const mine = state.user?.role === 'fisio';
  const waCard = h('div', { class: 'card', style: { marginTop: '16px' } }, h('div', { class: 'card-head' }, h('h2', null, 'WhatsApp da Fision')), h('div', { class: 'card-body stack' },
    h('p', { class: 'muted', style: { margin: 0 } }, 'Mensagens enviadas pelo número oficial da Fision para você (não para os seus pacientes).'),
    h('label', { class: 'field' }, h('span', null, 'Seu WhatsApp'), waPhone.el),
    h('label', { class: 'terms-check', style: { color: 'var(--text)', fontSize: '14px' } }, waAgenda, h('span', null, `Receber minha agenda do dia pelo WhatsApp, todo dia de manhã (${mine ? 'os meus atendimentos' : 'os atendimentos da clínica'}). `, h('small', null, 'Os pacientes aparecem só com o primeiro nome e a inicial do sobrenome.'))),
    h('label', { class: 'terms-check', style: { color: 'var(--text)', fontSize: '14px' } }, waMk, h('span', null, 'Receber novidades, lembretes e ofertas da Fision pelo WhatsApp. ', h('small', null, 'Para sair a qualquer momento, desmarque aqui ou responda SAIR.'))),
    wa.available ? null : h('small', { class: 'help' }, 'O WhatsApp da Fision ainda está sendo ativado. Suas escolhas ficam salvas e passam a valer assim que ele estiver no ar.'),
    h('div', null, waSave)));
  // foto, especialidade e mini bio na página do agendamento online (administradores e fisioterapeutas)
  const proMe = ['admin', 'fisio'].includes(state.user?.role) && hasFeature('agendamento') ? await get('/booking/profile/me').catch(() => null) : null;
  const proCard = proMe ? h('div', { class: 'card', style: { marginBottom: '16px' } }, h('div', { class: 'card-head' }, h('h2', null, 'Sua apresentação no agendamento online'),
    h('small', null, 'Aparece para os pacientes na página de agendamento da clínica')), h('div', { class: 'card-body' }, proProfileEditor(proMe, { compact: true }))) : null;
  const mkBox = h('input', { type: 'checkbox', checked: mk.opt_in, onchange: async () => {
    try { await put('/me/marketing', { opt_in: mkBox.checked }); toast(mkBox.checked ? 'Você vai receber as novidades por e-mail' : 'Você não vai mais receber e-mails de novidades'); }
    catch (e) { mkBox.checked = !mkBox.checked; toast(e.message, 'error'); }
  } });
  const form = buildForm([
    { key: 'current', label: 'Senha atual', type: 'password', required: true, autocomplete: 'current-password' },
    { key: 'password', label: 'Nova senha', type: 'password', required: true, autocomplete: 'new-password', help: 'Mínimo 8 caracteres, com letras e números.' },
    { key: 'password2', label: 'Confirmar nova senha', type: 'password', required: true, autocomplete: 'new-password' },
  ], {}, { cols: 1 });
  if (proCard) body.append(proCard);
  body.append(h('div', { class: 'grid g2' },
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Alterar senha')), h('div', { class: 'card-body stack' }, form,
      h('button', { class: 'btn primary', onclick: async () => {
        if (!form.validate()) return; const v = form.getValues();
        if (v.password !== v.password2) return toast('As senhas não conferem', 'error');
        try { await post('/me/password', v); toast('Senha alterada. Outras sessões foram encerradas.'); refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Alterar senha'))),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Medidas de segurança ativas')), h('div', { class: 'card-body' },
      h('ul', { style: { margin: 0, paddingLeft: '18px', display: 'grid', gap: '8px' } },
        ['Login individual com senha protegida por hash (scrypt)', 'Bloqueio temporário após 5 tentativas de login incorretas', 'Sessão expira após 10 horas de inatividade',
          'Registros clínicos criptografados no banco (AES-256-GCM)', 'Controle de acesso por perfil e por profissional responsável',
          'Registro de acessos e alterações (auditoria) com histórico de versões dos registros clínicos', 'Dados de cada clínica isolados em área própria do banco, com chave de criptografia própria', 'Cópias de segurança diárias do banco de dados + cópia criptografada antes de excluir pacientes',
          'Proteções contra XSS, CSRF e clickjacking (cabeçalhos de segurança)'].map((t) => h('li', null, t)))))),
    h('div', { class: 'card', style: { marginTop: '16px' } }, h('div', { class: 'card-head' }, h('h2', null, 'Comunicação')), h('div', { class: 'card-body' },
      h('label', { class: 'terms-check', style: { color: 'var(--text)', fontSize: '14px' } }, mkBox, h('span', null, 'Receber novidades, dicas e ofertas da Fision por e-mail. ', h('small', null, 'Avisos sobre a sua conta e a assinatura continuam sendo enviados.'))))),
    isBR() ? waCard : null,
    h('div', { class: 'card', style: { marginTop: '16px' } }, h('div', { class: 'card-head' }, h('h2', null, 'Idioma do sistema')), h('div', { class: 'card-body row', style: { flexWrap: 'wrap', gap: '12px' } },
      h('span', { class: 'grow' }, 'Idioma das telas para você neste navegador.'), langPicker('lang-pick-inline'))),
    h('div', { class: 'card', style: { marginTop: '16px' } }, h('div', { class: 'card-head' }, h('h2', null, 'Tutorial')), h('div', { class: 'card-body row', style: { flexWrap: 'wrap', gap: '12px' } },
      h('span', { class: 'grow' }, 'Rever o tour pelas principais telas do sistema.'),
      h('button', { class: 'btn', onclick: () => import('../tour.js').then((m) => m.startTour()) }, 'Ver tutorial'))));
}

async function lgpd(body) {
  const form = buildForm([
    { key: 'consent_version', label: 'Versão do termo', help: 'Ao alterar o texto, a versão é incrementada automaticamente.' },
    { key: 'consent_text', label: 'Texto do Termo de Consentimento (LGPD)', type: 'textarea', rows: 18 },
  ], state.settings, { cols: 1 });
  body.append(h('div', { class: 'stack' },
    h('div', { class: 'notice info' }, icon('shield'), h('div', null, 'Dados de saúde são dados pessoais sensíveis (LGPD, art. 5º, II e art. 11). O sistema registra o consentimento de cada paciente com data, versão do termo e responsável pelo registro, permite revogação, exportação (portabilidade) e mantém trilha de auditoria. ',
      h('b', null, 'Revise o termo com sua assessoria jurídica antes de usar.'))),
    h('div', { class: 'card' }, h('div', { class: 'card-body stack' }, form, h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
      h('button', { class: 'btn primary', onclick: async () => { try { await put('/settings', form.getValues()); await reloadSettings(); toast('Termo atualizado'); refresh(); } catch (e) { toast(e.message, 'error'); } } }, icon('check', 16), 'Salvar termo'))))));
}

const SUB_STATUS = { active: 'Ativa', trialing: 'Em período de teste', past_due: 'Pagamento atrasado', canceled: 'Cancelada', unpaid: 'Não paga', incomplete: 'Pagamento pendente', incomplete_expired: 'Expirada', paused: 'Pausada' };
async function assinatura(body, query) {
  let info = await get('/billing');
  // volta do pagamento: o webhook pode levar alguns segundos para confirmar a assinatura
  // (no Mercado Pago a situação também é consultada diretamente)
  const recheck = () => (info.has_mp_preapproval && info.providers?.mercadopago ? post('/billing/mp/refresh') : get('/billing'));
  if (query?.get('status') === 'ok') {
    for (let i = 0; i < 6 && info.access.reason !== 'subscription'; i++) { await new Promise((r) => setTimeout(r, 1500)); info = await recheck().catch(() => info); }
    if (info.access.reason === 'subscription') {
      // Pixel do Meta: assinatura paga. O servidor manda o mesmo Purchase pela API de Conversões com o id do
      // pagamento como event_id; aqui vai o mesmo id como eventID, e o Meta conta uma vez só.
      const recentPay = () => info.last_payment_id && info.last_payment_at && Date.now() - new Date(info.last_payment_at) < 3600e3;
      for (let i = 0; i < 6 && !recentPay(); i++) { await new Promise((r) => setTimeout(r, 1500)); info = await get('/billing').catch(() => info); }
      const purchase = { currency: 'BRL', value: 'plano', content_name: 'assinatura-fision' };
      if (recentPay()) window.fisionPixel?.track('Purchase', purchase, { eventID: info.last_payment_id });
      else if (!info.capi) window.fisionPixel?.track('Purchase', purchase); // sem API de Conversões: só o navegador conta
      // com a API de Conversões e sem o id do pagamento ainda, o servidor envia sozinho (evita contar em dobro)
      toast('Assinatura confirmada. Obrigado!'); await new Promise((r) => setTimeout(r, 900));
      location.hash = '#/configuracoes/assinatura'; location.reload(); return;
    }
  }
  const a = info.access;
  const fmt = (d) => (d ? new Date(d).toLocaleDateString(LOCALE) : '—');
  // planos (criados no /admin): a clínica escolhe um antes de assinar; quem já assina pode trocar
  const plansOn = !!(info.plans?.length && isBR());
  let chosen = plansOn ? (info.plan_next?.id || info.plan?.id || info.plans.find((p) => p.highlight)?.id || info.plans[0].id) : null;
  const chosenPlan = () => (plansOn ? info.plans.find((p) => p.id === chosen) : null);
  const basePrice = () => chosenPlan()?.price ?? info.mp_price;
  const withPlan = () => (plansOn ? { plan_id: chosen } : {});
  const goTo = async (path, btn) => {
    btn.disabled = true;
    try { const r = await post(path, path === '/billing/checkout' ? withPlan() : undefined); location.href = r.url; } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
  };
  const subscribed = ['active', 'trialing', 'past_due'].includes(info.subscription_status);
  const provider = info.billing_provider;
  const endsSoon = info.subscription_status === 'canceled' && a.reason === 'subscription'; // cancelada, mas ainda dentro do período pago
  const pill = (tone, text) => h('span', { class: `badge ${tone}` }, text);
  let status;
  if (subscribed) status = [pill(info.subscription_status === 'past_due' ? 'amber' : 'green', SUB_STATUS[info.subscription_status] || info.subscription_status), provider ? ` via ${provider === 'mercadopago' ? 'Mercado Pago' : 'Stripe'}` : ''];
  else if (endsSoon) status = [pill('amber', 'Cancelada'), ` — o acesso continua até ${fmt(info.current_period_end)}`];
  else if (a.reason === 'trial') status = [pill('blue', 'Teste grátis'), ` ${a.trial_days_left} dia(s) restante(s), até ${fmt(info.trial_ends_at)}`];
  else status = pill('gray', a.reason === 'trial_ended' ? 'Teste grátis encerrado' : `Assinatura ${(SUB_STATUS[info.subscription_status] || 'inativa').toLowerCase()}`);

  const both = info.providers?.stripe && info.providers?.mercadopago && isBR();
  const subBtn = h('button', { class: 'btn primary' }, icon('wallet', 16), both ? 'Assinar com cartão (Stripe)' : 'Assinar a Fision');
  subBtn.onclick = () => goTo('/billing/checkout', subBtn);
  const mpBtn = h('button', { class: `btn ${both ? '' : 'primary'}` }, icon('wallet', 16), 'Assinar com Mercado Pago');
  mpBtn.onclick = () => {
    const email = h('input', { class: 'input', type: 'email', value: state.user.email, autocomplete: 'email' });
    const go = h('button', { class: 'btn primary' }, 'Continuar para o Mercado Pago');
    const m = modal({ title: 'Assinar com Mercado Pago', body: h('div', { class: 'stack' },
      chosenPlan() ? h('p', { style: { margin: 0 } }, 'Plano ', h('b', null, chosenPlan().name), ': assinatura mensal de ', h('b', null, money(basePrice())), ', cobrada automaticamente no cartão de crédito. Você pode cancelar quando quiser.')
        : basePrice() ? h('p', { style: { margin: 0 } }, 'Assinatura mensal de ', h('b', null, money(basePrice())), ', cobrada automaticamente no cartão de crédito. Você pode cancelar quando quiser.') : null,
      basePrice() && info.coupon ? h('div', { class: 'notice ok' }, icon('check'), h('div', null, tr('Cupom {0}: {1}. ').replace('{0}', info.coupon.code).replace('{1}', offerLabel(info.coupon)),
        tr('Com desconto: {0}.').replace('{0}', money(Math.max(0.01, Math.round(basePrice() * (100 - info.coupon.percent)) / 100))))) : null,
      endsSoon ? h('div', { class: 'notice' }, icon('alert'), `Sua assinatura anterior já está paga até ${fmt(info.current_period_end)}. A nova assinatura começa a cobrar hoje.`) : null,
      h('label', { class: 'field' }, h('span', null, 'E-mail da sua conta do Mercado Pago'), email,
        h('small', { class: 'help' }, 'Precisa ser o mesmo e-mail com que você entra no Mercado Pago, senão o pagamento é recusado.'))),
    actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Voltar'), go] });
    go.onclick = async () => {
      go.disabled = true;
      try { const r = await post('/billing/mp/checkout', { payer_email: email.value, ...withPlan() }); location.href = r.url; } catch (e) { toast(e.message, 'error'); go.disabled = false; }
    };
  };
  const mpCancelBtn = h('button', { class: 'btn ghost' }, icon('x', 16), 'Cancelar assinatura');
  mpCancelBtn.onclick = async () => {
    const ok = await confirmDialog(`A cobrança mensal no Mercado Pago será cancelada.${info.current_period_end ? ` O acesso completo continua até ${fmt(info.current_period_end)}.` : ''} Depois disso, os dados ficam disponíveis para consulta e exportação.`, { title: 'Cancelar assinatura', okLabel: 'Cancelar assinatura', danger: true });
    if (!ok) return;
    mpCancelBtn.disabled = true;
    try { await post('/billing/mp/cancel'); toast('Assinatura cancelada'); location.reload(); } catch (e) { toast(e.message, 'error'); mpCancelBtn.disabled = false; }
  };
  // cupom de desconto (vale para a próxima assinatura)
  const couponBox = h('div', { class: 'stack coupon-box' });
  const drawCoupon = () => {
    if (subscribed || !info.billing_enabled) { couponBox.replaceChildren(); return; }
    const c = info.coupon; const o = info.feedback_offer;
    const parts = [];
    if (c) {
      const rm = h('button', { class: 'btn sm ghost' }, icon('x', 14), 'Remover');
      rm.onclick = async () => { rm.disabled = true; try { info = await del('/billing/coupon'); drawCoupon(); } catch (e) { toast(e.message, 'error'); rm.disabled = false; } };
      const price = basePrice() ? Math.max(0.01, Math.round(basePrice() * (100 - c.percent)) / 100) : null;
      parts.push(h('div', { class: 'notice ok' }, icon('check'), h('div', { class: 'grow' }, h('b', null, tr('Cupom {0} aplicado: ').replace('{0}', c.code)), offerLabel(c), '.',
        price && isBR() && info.providers?.mercadopago ? [h('br'), tr(c.months === 0 ? 'No Mercado Pago, cada mensalidade sai por {0} (em vez de {1}).' : c.months === 1 ? 'No Mercado Pago, a primeira mensalidade sai por {0} (em vez de {1}).' : 'No Mercado Pago, as {2} primeiras mensalidades saem por {0} cada (em vez de {1}).')
          .replace('{0}', money(price)).replace('{1}', money(basePrice())).replace('{2}', c.months)] : null), rm));
    } else {
      const code = h('input', { class: 'input', placeholder: 'Código do cupom', maxlength: 30, autocomplete: 'off', style: { maxWidth: '220px', textTransform: 'uppercase' } });
      const ap = h('button', { class: 'btn' }, 'Aplicar cupom');
      const apply = async () => {
        if (!code.value.trim()) { code.focus(); return; }
        ap.disabled = true;
        try { info = await post('/billing/coupon', { code: code.value }); toast('Cupom aplicado'); drawCoupon(); } catch (e) { toast(e.message, 'error'); ap.disabled = false; }
      };
      ap.onclick = apply; code.onkeydown = (e) => { if (e.key === 'Enter') apply(); };
      parts.push(h('div', { class: 'field' }, h('span', null, 'Tem um cupom de desconto?'), h('div', { class: 'row' }, code, ap)));
    }
    if (o && !o.done) parts.push(h('div', { class: 'notice offer' }, h('span', { class: 'emo', 'aria-hidden': 'true' }, '🎁'),
      h('div', null, h('b', null, tr('Ganhe {0}. ').replace('{0}', offerLabel(o))), 'Responda uma pesquisa rápida sobre o sistema e o desconto entra sozinho aqui. ',
        h('a', { href: '#/sugestoes?oferta=1' }, 'Dar minha opinião'))));
    couponBox.replaceChildren(...parts);
  };
  drawCoupon();
  const planBox = h('div', { class: 'plan-grid' });
  const drawPlans = () => {
    if (!plansOn) { planBox.replaceChildren(); return; }
    planBox.replaceChildren(...info.plans.map((p) => {
      const current = subscribed && info.plan?.id === p.id && !info.plan_next;
      const sel = !subscribed && chosen === p.id;
      let action = null;
      if (!subscribed) action = h('button', { class: `btn ${sel ? 'primary' : ''}`, onclick: () => { chosen = p.id; drawPlans(); drawCoupon(); } }, sel ? [icon('check', 15), 'Escolhido'] : 'Escolher este plano');
      else if (!current) {
        action = h('button', { class: 'btn' }, 'Trocar para este plano');
        action.onclick = async () => {
          const ok = await confirmDialog(tr('Trocar para o plano {0}, por {1} por mês? Os recursos mudam na hora; o valor novo vale a partir da próxima cobrança.').replace('{0}', p.name).replace('{1}', money(p.price)), { title: 'Trocar de plano', okLabel: 'Trocar de plano' });
          if (!ok) return;
          action.disabled = true;
          try { info = await post('/billing/plan', { plan_id: p.id }); toast('Plano alterado'); location.reload(); } catch (e) { toast(e.message, 'error'); action.disabled = false; }
        };
      }
      const feats = Object.entries(info.features_all || {});
      return h('div', { class: `plan-card ${sel || current ? 'on' : ''} ${p.highlight ? 'hl' : ''}` },
        p.highlight ? h('span', { class: 'plan-tag' }, 'Mais escolhido') : null,
        current ? h('span', { class: 'plan-tag cur' }, 'Seu plano') : null,
        h('h3', null, p.name),
        h('div', { class: 'plan-price' }, h('b', null, money(p.price)), h('span', null, ' /mês')),
        p.description ? h('p', { class: 'muted' }, p.description) : null,
        h('ul', null,
          h('li', null, icon('check', 14), p.max_pros ? tr(p.max_pros === 1 ? '1 profissional' : 'Até {0} profissionais').replace('{0}', p.max_pros) : 'Profissionais sem limite'),
          h('li', null, icon('check', 14), 'Agenda, prontuário, financeiro e recibos'),
          feats.map(([k, label]) => h('li', { class: p.features.includes(k) ? '' : 'off' }, icon(p.features.includes(k) ? 'check' : 'x', 14), label))),
        action);
    }));
  };
  drawPlans();
  const planNow = plansOn && subscribed ? (info.plan
    ? h('p', { style: { margin: 0 } }, h('b', null, 'Plano: '), `${info.plan.name} — ${money(info.plan.price)}/mês`)
    : h('p', { style: { margin: 0 } }, h('b', null, 'Plano: '), 'assinatura anterior aos planos (todos os recursos liberados)')) : null;
  const planNext = plansOn && info.plan_next ? h('div', { class: 'notice' }, icon('clock'), h('div', null,
    tr('A partir de {0}, sua assinatura passa para o plano {1}, por {2} por mês. Se preferir, escolha outro plano abaixo antes dessa data.')
      .replace('{0}', fmt(info.plan_next.at)).replace('{1}', info.plan_next.name).replace('{2}', money(info.plan_next.price)))) : null;
  const portalBtn = h('button', { class: 'btn' }, icon('settings', 16), 'Gerenciar assinatura e pagamento');
  portalBtn.onclick = () => goTo('/billing/portal', portalBtn);

  body.append(h('div', { class: 'stack' },
    query?.get('status') === 'cancelado' ? h('div', { class: 'notice' }, icon('alert'), 'A assinatura não foi concluída. Você pode tentar novamente quando quiser.') : null,
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Assinatura')), h('div', { class: 'card-body stack' },
      h('p', { style: { margin: 0, fontSize: '15px' } }, h('b', null, 'Situação: '), status),
      subscribed && info.current_period_end ? h('p', { style: { margin: 0 } }, info.cancel_at_period_end ? `Cancelamento agendado: o acesso continua até ${fmt(info.current_period_end)}.` : `Próxima cobrança: ${fmt(info.current_period_end)}.`) : null,
      subscribed && provider === 'mercadopago' && info.subscription_status === 'past_due' ? h('div', { class: 'notice' }, icon('alert'), 'O Mercado Pago não conseguiu cobrar o cartão e vai tentar de novo. Para trocar o cartão, entre na sua conta do Mercado Pago → Assinaturas.') : null,
      a.mode === 'readonly' ? h('div', { class: 'notice' }, icon('alert'), 'Enquanto a assinatura não estiver ativa, os dados ficam disponíveis apenas para consulta e exportação.') : null,
      !info.billing_enabled ? h('div', { class: 'notice info' }, icon('clock'), 'A assinatura on-line ainda não foi liberada nesta instalação.') : null,
      planNow, planNext,
      plansOn ? h('div', null, h('h3', { class: 'plan-title' }, subscribed ? 'Planos' : 'Escolha o seu plano'), planBox) : null,
      couponBox,
      h('div', { class: 'row' },
        !subscribed && info.providers?.mercadopago && isBR() ? mpBtn : null,
        !subscribed && info.providers?.stripe ? subBtn : null,
        info.providers?.stripe && provider !== 'mercadopago' && (subscribed || info.subscription_status) ? portalBtn : null,
        info.providers?.mercadopago && provider === 'mercadopago' && subscribed ? mpCancelBtn : null),
      h('small', { class: 'help' }, provider === 'mercadopago'
        ? 'Pagamento processado pelo Mercado Pago. A Fision não armazena dados do seu cartão. Para trocar o cartão, use sua conta do Mercado Pago → Assinaturas.'
        : `Pagamento processado pelo ${both ? 'Stripe ou pelo Mercado Pago' : info.providers?.mercadopago ? 'Mercado Pago' : 'Stripe'}. A Fision não armazena dados do seu cartão. Você pode cancelar a qualquer momento.`))),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Seus dados')), h('div', { class: 'card-body stack' },
      h('p', { style: { margin: 0 } }, 'Os dados da clínica ficam em uma área isolada do banco de dados, com chave de criptografia própria para os registros clínicos. A infraestrutura faz cópias de segurança diárias.'),
      h('p', { style: { margin: 0 } }, 'Você pode baixar a qualquer momento uma cópia completa (pacientes, prontuários, agenda, financeiro e registro de alterações) em formato JSON — inclusive com a assinatura inativa.'),
      h('div', null, h('button', { class: 'btn', onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try {
          const res = await fetch('/api/clinic/export', { credentials: 'same-origin' });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Falha ao exportar');
          const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'fisiogestao.json';
          downloadFile(name, await res.blob()); toast('Exportação concluída');
        } catch (err) { toast(err.message, 'error'); }
        b.disabled = false;
      } }, icon('download', 15), 'Exportar todos os dados da clínica')),
      h('small', { class: 'help' }, 'O arquivo contém dados de saúde sem criptografia: guarde-o em local seguro.')))));
}

async function auditoria(body) {
  const users = await get('/users');
  const userSel = h('select', { class: 'input', style: { width: 'auto' } }, h('option', { value: '' }, 'Todos os usuários'), users.map((u) => h('option', { value: u.id }, u.name)));
  const from = h('input', { class: 'input', type: 'date', style: { width: 'auto' } });
  const to = h('input', { class: 'input', type: 'date', style: { width: 'auto' } });
  const wrap = h('div');
  let rows = [];
  const load = async () => {
    rows = await get('/audit' + qs({ user_id: userSel.value, from: from.value, to: to.value }));
    wrap.replaceChildren(rows.length ? h('div', { class: 'table-wrap', style: { maxHeight: '65vh', overflowY: 'auto' } }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, ['Data/hora', 'Usuário', 'Ação', 'Item', 'Paciente', 'Detalhes', 'IP'].map((t) => h('th', null, t)))),
      h('tbody', null, rows.map((l) => h('tr', null, h('td', { class: 'nowrap' }, fmtDT(l.ts.replace(' ', 'T'))), h('td', null, l.user_name || '—'), h('td', null, l.action.replace(/_/g, ' ')),
        h('td', null, `${LABELS.record[l.entity] || l.entity || ''}${l.entity_id ? ' #' + l.entity_id : ''}`), h('td', null, l.patient_id ? h('a', { href: `#/pacientes/${l.patient_id}` }, `#${l.patient_id}`) : '—'),
        h('td', { style: { maxWidth: '280px', fontSize: '12px', color: 'var(--muted)', wordBreak: 'break-all' } }, l.details || ''), h('td', { style: { fontSize: '12px' } }, l.ip || '')))))) : empty('Nenhum evento no período.'));
  };
  [userSel, from, to].forEach((el) => (el.onchange = load));
  const exportCsv = () => {
    const esc = csvCell;
    downloadFile('auditoria.csv', '﻿' + [['Data/hora', 'Usuário', 'Ação', 'Entidade', 'ID', 'Paciente', 'Detalhes', 'IP'].map(esc).join(';'),
      ...rows.map((l) => [l.ts, l.user_name, l.action, l.entity, l.entity_id, l.patient_id, l.details, l.ip].map(esc).join(';'))].join('\r\n'), 'text/csv;charset=utf-8');
  };
  body.append(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', { class: 'row' }, userSel, from, h('span', null, 'a'), to), h('button', { class: 'btn sm', onclick: exportCsv }, icon('download', 14), 'Exportar CSV')), wrap));
  await load();
}

// ---------- Agendamento online ----------
async function agendamentoOnline(body) {
  const cfg = await get('/booking/settings');
  const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const enabled = h('input', { type: 'checkbox', checked: cfg.enabled });
  const slug = h('input', { class: 'input', value: cfg.slug, maxLength: 60, style: { maxWidth: '280px' } });
  const mode = h('select', { class: 'input' }, [['confirmar', 'A clínica confirma cada pedido (recomendado)'], ['automatico', 'O horário é marcado na hora, sem confirmação']].map(([v, l]) => h('option', { value: v, selected: cfg.mode === v }, l)));
  const num = (v, min, max) => h('input', { class: 'input', type: 'number', min, max, value: v, style: { maxWidth: '120px' } });
  const slot = num(cfg.slot_minutes, 10, 240); const minH = num(cfg.min_hours, 0, 720); const ahead = num(cfg.days_ahead, 1, 120);
  const intro = h('textarea', { class: 'input', rows: 3, maxLength: 600, placeholder: 'Ex.: Atendemos particular e convênios. Chegue 10 minutos antes.' }); intro.value = cfg.intro || '';
  const profs = cfg.all_professionals.map((u) => ({ u, box: h('input', { type: 'checkbox', checked: !cfg.professionals.length || cfg.professionals.includes(u.id) }) }));
  const hours = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ d, input: h('input', { class: 'input', value: cfg.hours[d] || '', placeholder: 'fechado' }) }));
  const linkUrl = () => `${location.origin}/agendar/${slug.value.trim()}`;
  const linkText = h('a', { href: cfg.url, target: '_blank', rel: 'noopener' }, cfg.url);
  slug.addEventListener('input', () => { linkText.textContent = linkUrl(); linkText.href = linkUrl(); });
  const save = async () => {
    try {
      await put('/booking/settings', {
        enabled: enabled.checked, slug: slug.value, mode: mode.value, slot_minutes: Number(slot.value), min_hours: Number(minH.value), days_ahead: Number(ahead.value), intro: intro.value,
        professionals: profs.every((p) => p.box.checked) ? [] : profs.filter((p) => p.box.checked).map((p) => p.u.id),
        hours: Object.fromEntries(hours.map((x) => [x.d, x.input.value])),
      });
      toast('Agendamento online salvo'); refresh();
    } catch (e) { toast(e.message, 'error'); }
  };
  const page = await get('/booking/page').catch(() => null);
  body.append(h('div', { class: 'stack' },
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Agendamento online')), h('div', { class: 'card-body stack' },
      h('label', { class: 'switch-row', style: { fontSize: '15px' } }, enabled, h('b', null, 'Ligar a página de agendamento online')),
      h('p', { style: { margin: 0 } }, 'Seus pacientes escolhem um horário livre da agenda pelo celular, sem precisar ligar. Divulgue o link no WhatsApp, Instagram e Google.'),
      h('label', { class: 'field' }, h('span', null, 'Endereço da sua página'), h('div', { class: 'row' }, h('span', { class: 'muted' }, `${location.origin}/agendar/`), slug),
        h('small', { class: 'help' }, 'Link: ', linkText, ' ', h('button', { class: 'btn sm ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(linkUrl()); toast('Link copiado'); } catch { toast('Não foi possível copiar', 'error'); } } }, 'Copiar'))),
      h('label', { class: 'field' }, h('span', null, 'Como confirmar'), mode),
      h('div', { class: 'row', style: { gap: '18px', alignItems: 'flex-start' } },
        h('label', { class: 'field' }, h('span', null, 'Duração de cada horário (min)'), slot),
        h('label', { class: 'field' }, h('span', null, 'Antecedência mínima (horas)'), minH),
        h('label', { class: 'field' }, h('span', null, 'Mostrar até quantos dias à frente'), ahead)),
      h('label', { class: 'field' }, h('span', null, 'Recado na página (opcional)'), intro))),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Profissionais na página')), h('div', { class: 'card-body' },
      h('div', { class: 'row', style: { gap: '16px' } }, profs.map((p) => h('label', { class: 'switch-row' }, p.box, h('span', null, p.u.name)))))),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Dias e horários de atendimento'), h('small', null, 'Ex.: 08:00-12:00, 13:00-18:00 · deixe em branco nos dias fechados')),
      h('div', { class: 'card-body stack', style: { gap: '8px' } }, hours.map((x) => h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, h('b', { style: { width: '90px', flex: 'none' } }, WD[x.d]), x.input))),
      h('div', { class: 'card-body', style: { paddingTop: 0 } }, h('small', { class: 'help' }, 'Horários já ocupados na agenda (e pedidos aguardando resposta) nunca aparecem como livres.'))),
    h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn primary', onclick: save }, icon('check', 16), 'Salvar')),
    page ? pageCards(page, cfg) : null));
}

// ---------- Página do agendamento (estilo "link na bio") ----------
// Capa, logo/foto, bio, WhatsApp, Instagram, "Como chegar", serviços e a equipe com foto, especialidade e bio.
function imageSlot({ src, shape, label, help, onPick, onRemove }) {
  const box = h('div', { class: `pg-img ${shape}` });
  const draw = (url) => box.replaceChildren(url ? h('img', { src: url, alt: label }) : h('div', { class: 'pg-img-empty' }, icon('image', 22), h('small', null, 'Sem imagem')));
  draw(src);
  const pick = h('button', { class: 'btn sm', type: 'button' }, icon('image', 15), src ? 'Trocar' : 'Escolher imagem');
  const rm = h('button', { class: 'btn sm ghost', type: 'button', hidden: !src }, 'Remover');
  pick.onclick = async () => {
    let data;
    try { data = await pickImage(shape === 'banner' ? 'banner' : 'square'); } catch (e) { return toast(e.message, 'error'); }
    if (!data) return;
    pick.disabled = true;
    try { const url = await onPick(data); draw(url); pick.lastChild.textContent = 'Trocar'; rm.hidden = !url; toast('Imagem salva'); } catch (e) { toast(e.message, 'error'); }
    pick.disabled = false;
  };
  rm.onclick = async () => {
    if (!(await confirmDialog(`Remover ${label.toLowerCase()}?`, { okLabel: 'Remover' }))) return;
    try { await onRemove(); draw(null); rm.hidden = true; pick.lastChild.textContent = 'Escolher imagem'; toast('Imagem removida'); } catch (e) { toast(e.message, 'error'); }
  };
  return h('div', { class: 'field' }, h('span', null, label), box, h('div', { class: 'row', style: { gap: '8px' } }, pick, rm), help ? h('small', { class: 'help' }, help) : null);
}

// foto, especialidade e mini bio de um profissional (usado aqui e em "Minha conta")
export function proProfileEditor(p, { compact = false } = {}) {
  const spec = h('input', { class: 'input', value: p.specialty || '', maxLength: 80, placeholder: 'Ex.: Fisioterapia ortopédica e esportiva' });
  const bio = h('textarea', { class: 'input', rows: 3, maxLength: 400, placeholder: 'Ex.: Atendo dores na coluna e reabilitação pós-cirúrgica há 8 anos.' }); bio.value = p.bio || '';
  const btn = h('button', { class: 'btn primary sm', type: 'button' }, icon('check', 15), 'Salvar');
  btn.onclick = async () => {
    btn.disabled = true;
    try { await put(`/booking/profile/${p.id}`, { specialty: spec.value, bio: bio.value }); toast(`Apresentação de ${p.name} salva`); } catch (e) { toast(e.message, 'error'); }
    btn.disabled = false;
  };
  const photo = imageSlot({ src: p.photo, shape: 'square', label: 'Foto', help: compact ? null : 'Foto de rosto, de frente, com boa luz.',
    onPick: async (data) => (await put(`/booking/profile/${p.id}/photo`, { data })).photo,
    onRemove: () => put(`/booking/profile/${p.id}/photo`, { data: '' }) });
  return h('div', { class: 'pg-pro' }, photo, h('div', { class: 'stack', style: { flex: 1, minWidth: '220px', gap: '10px' } },
    compact ? null : h('b', null, p.name, p.crefito ? h('small', { class: 'muted' }, ` · CREFITO ${p.crefito}`) : null),
    h('label', { class: 'field' }, h('span', null, 'Especialidade'), spec),
    h('label', { class: 'field' }, h('span', null, 'Mini bio'), bio),
    h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, btn)));
}

function pageCards(page, cfg) {
  const bio = h('textarea', { class: 'input', rows: 3, maxLength: 500, placeholder: 'Ex.: Fisioterapia ortopédica, pilates e RPG no centro de Campinas. Atendimento humanizado, com hora marcada.' }); bio.value = page.bio || '';
  const wa = phoneField({ value: page.whatsapp ? `+${page.whatsapp}` : '' });
  const ig = h('input', { class: 'input', value: page.instagram ? `@${page.instagram}` : '', maxLength: 60, placeholder: '@suaclinica' });
  const chk = (v) => h('input', { type: 'checkbox', checked: !!v });
  const map = chk(page.show_map); const svc = chk(page.show_services); const price = chk(page.show_prices);
  const savePage = async () => {
    if (wa.value() && !wa.valid()) { wa.focus(); return toast('Confira o WhatsApp: número incompleto', 'error'); }
    try { await put('/booking/page', { bio: bio.value, whatsapp: wa.value(), instagram: ig.value, show_map: map.checked, show_services: svc.checked, show_prices: price.checked }); toast('Página salva'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const img = (key, shape, label, help) => imageSlot({ src: page[key], shape, label, help,
    onPick: async (data) => (await put(`/booking/page/image/${key}`, { data }))[key],
    onRemove: () => put(`/booking/page/image/${key}`, { data: '' }) });
  const shown = cfg.professionals?.length ? page.professionals.filter((p) => cfg.professionals.includes(p.id)) : page.professionals;
  return h('div', { class: 'stack' },
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Página do agendamento'),
      h('a', { class: 'btn sm', href: cfg.url, target: '_blank', rel: 'noopener' }, icon('eye', 15), 'Ver como o paciente vê')),
    h('div', { class: 'card-body stack' },
      h('p', { class: 'muted', style: { margin: 0 } }, 'Seu link vira uma página da clínica: capa, apresentação, serviços, equipe e os horários livres. Ótima para o link da bio do Instagram.'),
      h('div', { class: 'pg-imgs' }, img('banner', 'banner', 'Capa (banner)', 'Imagem larga do topo da página (formato 3:1, por exemplo 1500 × 500).'),
        img('logo', 'square', 'Logo ou foto principal', 'Aparece em círculo sobre a capa.')),
      h('label', { class: 'field' }, h('span', null, 'Apresentação (bio)'), bio, h('small', { class: 'help' }, 'Até 500 caracteres. Aparece logo abaixo do nome.')),
      h('div', { class: 'grid g2' },
        h('label', { class: 'field' }, h('span', null, 'WhatsApp (botão na página)'), wa.el),
        h('label', { class: 'field' }, h('span', null, 'Instagram'), ig)),
      h('label', { class: 'switch-row' }, map, h('span', null, 'Mostrar o botão "Como chegar" (usa o endereço da clínica em Profissional e clínica)')),
      h('label', { class: 'switch-row' }, svc, h('span', null, 'Mostrar os serviços (os "Valores por atendimento" de Financeiro → Valores e pacotes). O paciente escolhe e a agenda usa a duração do serviço.')),
      h('label', { class: 'switch-row' }, price, h('span', null, 'Mostrar o preço dos serviços')),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn primary', type: 'button', onclick: savePage }, icon('check', 16), 'Salvar página')))),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Equipe na página'), h('small', null, 'Foto, especialidade e mini bio de cada profissional')),
      h('div', { class: 'card-body stack' }, shown.length ? shown.map((p) => proProfileEditor(p)) : h('p', { class: 'muted' }, 'Nenhum profissional marcado para aparecer na página.'))));
}
