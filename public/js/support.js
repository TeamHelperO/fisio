// Chat de suporte: bolinha "Suporte" no canto inferior direito do sistema.
// A pessoa escolhe o assunto, escreve a primeira mensagem e conversa com a equipe da Fision (respondida pelo /admin).
// Sem WebSocket: com a conversa aberta, novidades a cada 5 s; fechada, só o aviso de resposta a cada 60 s.
import { tr, h, icon, toast } from './ui.js';
import { get, post } from './api.js';

const CHAT_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/></svg>';
const ST = { aberto: 'Aguardando o suporte', respondido: 'Respondido', resolvido: 'Resolvido' };
const time = (d) => {
  const t = new Date(d); const today = new Date().toDateString() === t.toDateString();
  return today ? t.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : t.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

let mounted = null;
// abre a bolinha direto numa conversa (ex.: depois de enviar a opinião)
export function openSupportTicket(id) { mounted?.openTicket(id); }
export function unmountSupport() { if (mounted) { mounted.destroy(); mounted = null; } }

export function mountSupport() {
  if (mounted) return;
  let open = false; let view = 'list'; let ticket = null; let lastId = 0; let chatTimer = null; let unreadTimer = null; let subjects = null;
  const badge = h('span', { class: 'sup-badge', hidden: true });
  const fab = h('button', { class: 'sup-fab', type: 'button', 'aria-label': 'Abrir o chat de suporte', html: CHAT_SVG }, h('span', { class: 'sup-fab-label' }, 'Suporte'), badge);
  const body = h('div', { class: 'sup-body' });
  const title = h('b', null, 'Suporte Fision');
  const back = h('button', { class: 'icon-btn sup-back', type: 'button', 'aria-label': 'Voltar', hidden: true }, '‹');
  const panel = h('section', { class: 'sup-panel', role: 'dialog', 'aria-label': 'Chat de suporte', hidden: true },
    h('header', { class: 'sup-head' }, back, h('div', { class: 'sup-title' }, title, h('small', null, 'Respondemos em horário comercial')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fechar', onclick: () => toggle(false) }, icon('x', 18))),
    body);
  const root = h('div', { class: 'sup-root' }, panel, fab);
  document.body.appendChild(root);

  const stopChat = () => { clearInterval(chatTimer); chatTimer = null; };
  const setBadge = (n) => { badge.hidden = !n; badge.textContent = n > 9 ? '9+' : String(n || ''); };
  async function checkUnread() {
    try { setBadge((await get('/support/unread')).unread); } catch (e) { if (e.status === 401) unmountSupport(); }
  }
  function toggle(v) {
    open = v ?? !open; panel.hidden = !open; fab.classList.toggle('on', open);
    fab.setAttribute('aria-label', open ? 'Fechar o chat de suporte' : 'Abrir o chat de suporte');
    if (open) showList(); else { stopChat(); checkUnread(); }
  }
  fab.onclick = () => toggle();
  back.onclick = () => showList();

  async function showList() {
    stopChat(); view = 'list'; ticket = null; back.hidden = true; title.textContent = tr('Suporte Fision');
    body.replaceChildren(h('div', { class: 'sup-empty' }, 'Carregando…'));
    let list = [];
    try { list = await get('/support/tickets'); } catch (e) { body.replaceChildren(h('div', { class: 'sup-empty' }, e.message)); return; }
    if (view !== 'list') return;
    if (!list.length) return showNew();
    setBadge(list.reduce((a, t) => a + (t.unread || 0), 0));
    body.replaceChildren(
      h('div', { class: 'sup-list-top' }, h('p', null, 'Suas conversas com o suporte'), h('button', { class: 'btn primary sm', type: 'button', onclick: showNew }, '+ Nova conversa')),
      h('ul', { class: 'sup-list' }, list.map((t) => h('li', null, h('button', { type: 'button', class: `sup-item${t.unread ? ' unread' : ''}`, onclick: () => showChat(t.id) },
        h('div', { class: 'sup-item-top' }, h('b', null, t.subject), h('small', null, time(t.last_message_at))),
        h('div', { class: 'sup-item-sub' }, h('span', { class: `sup-st ${t.status}` }, ST[t.status] || t.status), t.unread ? h('span', { class: 'sup-dot' }, `${t.unread} nova(s)`) : null),
        t.preview ? h('p', null, t.preview.slice(0, 90)) : null)))));
  }

  async function showNew() {
    stopChat(); view = 'new'; back.hidden = false; title.textContent = tr('Nova conversa');
    if (!subjects) { try { subjects = await get('/support/subjects'); } catch { subjects = ['Outro assunto']; } }
    const subject = h('select', { class: 'input', required: true }, h('option', { value: '' }, 'Escolha o assunto…'), subjects.map((s) => h('option', { value: s }, s)));
    const msg = h('textarea', { class: 'input', rows: 5, maxlength: 4000, placeholder: 'Conte o que está acontecendo ou qual é a sua dúvida.' });
    const send = h('button', { class: 'btn primary', type: 'submit' }, 'Iniciar conversa');
    const form = h('form', { class: 'sup-new stack', onsubmit: async (e) => {
      e.preventDefault();
      if (!subject.value) { subject.focus(); return toast('Escolha o assunto', 'error'); }
      if (!msg.value.trim()) { msg.focus(); return toast('Escreva sua mensagem', 'error'); }
      send.disabled = true;
      try { const t = await post('/support/tickets', { subject: subject.value, message: msg.value }); showChat(t.id); } catch (err) { toast(err.message, 'error'); send.disabled = false; }
    } },
      h('p', { class: 'sup-hello' }, 'Olá! Como podemos ajudar? Escolha o assunto e escreva sua mensagem. A conversa continua aqui mesmo.'),
      h('label', { class: 'field' }, h('span', null, 'Assunto'), subject),
      h('label', { class: 'field' }, h('span', null, 'Mensagem'), msg),
      h('small', { class: 'help' }, 'Por segurança, não envie dados de pacientes (nomes, CPF, informações de saúde) por aqui.'),
      send);
    body.replaceChildren(form); setTimeout(() => subject.focus(), 30);
  }

  async function showChat(id) {
    stopChat(); view = 'chat'; back.hidden = false; lastId = 0;
    const list = h('div', { class: 'sup-msgs', 'aria-live': 'polite' });
    const status = h('div', { class: 'sup-status' });
    const input = h('textarea', { class: 'input', rows: 1, maxlength: 4000, placeholder: 'Escreva uma mensagem…', 'aria-label': 'Mensagem' });
    const sendBtn = h('button', { class: 'btn primary sup-send', type: 'submit', 'aria-label': 'Enviar' }, icon('send', 16));
    const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 120)}px`; };
    input.oninput = grow;
    input.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } };
    const form = h('form', { class: 'sup-compose', onsubmit: async (e) => {
      e.preventDefault();
      const text = input.value.trim(); if (!text) return;
      sendBtn.disabled = true;
      try { const m = await post(`/support/tickets/${id}/messages`, { body: text }); input.value = ''; grow(); add([m]); paintStatus({ ...ticket, status: 'aberto' }); }
      catch (err) { toast(err.message, 'error'); }
      sendBtn.disabled = false; input.focus();
    } }, input, sendBtn);
    body.replaceChildren(status, list, form);
    const paintStatus = (t) => { ticket = t; title.textContent = t.subject; status.className = `sup-status ${t.status}`; status.textContent = tr(t.status === 'resolvido' ? 'Conversa resolvida. Se precisar, é só escrever de novo.' : ST[t.status]); };
    const add = (msgs) => {
      const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
      for (const m of msgs) {
        if (m.id <= lastId) continue; lastId = m.id;
        list.append(h('div', { class: `sup-msg ${m.author === 'suporte' ? 'them' : 'me'}` },
          m.author === 'suporte' ? h('small', { class: 'sup-who' }, m.author_name ? `${m.author_name} · Suporte Fision` : 'Suporte Fision') : null,
          h('div', { class: 'sup-bubble' }, m.body), h('small', { class: 'sup-time' }, time(m.created_at))));
      }
      if (msgs.length && (atEnd || msgs.some((m) => m.author !== 'suporte'))) list.scrollTop = list.scrollHeight;
    };
    const pull = async () => {
      try {
        const r = await get(`/support/tickets/${id}?after=${lastId}`);
        if (view !== 'chat') return;
        paintStatus(r.ticket); add(r.messages);
      } catch (e) { if (e.status === 401) unmountSupport(); }
    };
    await pull(); list.scrollTop = list.scrollHeight; input.focus();
    chatTimer = setInterval(() => { if (!document.hidden) pull(); }, 5000);
  }

  checkUnread();
  unreadTimer = setInterval(() => { if (!open && !document.hidden) checkUnread(); }, 60000);
  mounted = { destroy: () => { stopChat(); clearInterval(unreadTimer); root.remove(); }, openTicket: (id) => { if (!open) { open = true; panel.hidden = false; fab.classList.add('on'); } showChat(id); } };
}
