// Opinião enviada pelos botões dos e-mails da jornada (#/opiniao?tipo=teste|nps|perdido&nota=...).
// O clique já registra a resposta; o comentário (opcional) vira uma conversa no chat de suporte.
import { h, icon, toast } from '../ui.js';
import { post } from '../api.js';
import { openSupportTicket } from '../support.js';

const TITLES = { teste: 'Como está sendo a Fision?', nps: 'De 0 a 10, quanto você indicaria a Fision?', perdido: 'O que faltou para a Fision servir para você?' };
const OPTIONS = {
  teste: [['bom', '😀 Estou gostando'], ['medio', '😐 Mais ou menos'], ['ruim', '😕 Não estou gostando']],
  nps: Array.from({ length: 11 }, (_, i) => [String(i), String(i)]),
  perdido: [['preco', 'Preço'], ['funcao', 'Faltou alguma função'], ['tempo', 'Não tive tempo de testar'], ['outro_sistema', 'Uso outro sistema'], ['outro', 'Outro motivo']],
};
const happy = (kind, score) => (kind === 'teste' && score === 'bom') || (kind === 'nps' && Number(score) >= 9);

export async function opinionPage(view, _params, query) {
  const kind = OPTIONS[query?.get('tipo')] ? query.get('tipo') : 'teste';
  let score = query?.get('nota') || '';
  const box = h('div', { class: 'card opinion' });
  view.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Sua opinião'), h('p', null, 'Obrigado por dedicar um minutinho para a gente.'))), box);

  const save = async (comment) => post('/feedback', { kind, score, comment });
  const render = (saved) => {
    const choices = h('div', { class: `opinion-choices ${kind}` }, OPTIONS[kind].map(([v, l]) => h('button', { type: 'button', class: `btn${v === score ? ' primary' : ''}`, onclick: async () => {
      score = v; try { await save(); render(true); } catch (e) { toast(e.message, 'error'); }
    } }, l)));
    const ask = !score ? null : happy(kind, score) ? 'Que ótimo! Quer contar o que você mais gosta ou o que poderia ser ainda melhor?' : 'Obrigado pela sinceridade. O que podemos melhorar? Conte com detalhes: a nossa equipe lê e responde pelo chat de suporte.';
    const comment = h('textarea', { class: 'input', rows: 4, maxlength: 4000, placeholder: 'Escreva aqui (opcional)' });
    const send = h('button', { class: 'btn primary' }, icon('send', 15), 'Enviar para a equipe Fision');
    send.onclick = async () => {
      if (!comment.value.trim()) { comment.focus(); return toast('Escreva seu comentário', 'error'); }
      send.disabled = true;
      try {
        const r = await save(comment.value.trim());
        toast('Recebemos! Vamos responder pelo chat de suporte.');
        box.replaceChildren(h('div', { class: 'card-body stack' }, h('h3', null, 'Obrigado!'), h('p', null, 'Sua mensagem foi para a nossa equipe. A resposta chega no chat de suporte, no canto da tela.'),
          r.ticket_id ? h('div', null, h('button', { class: 'btn primary', onclick: () => openSupportTicket(r.ticket_id) }, 'Abrir a conversa')) : null));
      } catch (e) { toast(e.message, 'error'); send.disabled = false; }
    };
    box.replaceChildren(h('div', { class: 'card-body stack' },
      h('h3', null, TITLES[kind]), choices,
      saved && score ? h('div', { class: 'notice ok' }, icon('check'), h('div', null, 'Resposta registrada. Obrigado!')) : null,
      ask ? h('label', { class: 'field' }, h('span', null, ask), comment) : null,
      ask ? h('div', null, send) : null));
  };
  if (score && OPTIONS[kind].some(([v]) => v === score)) {
    try { await save(); render(true); } catch (e) { score = ''; render(false); toast(e.message, 'error'); }
  } else { score = ''; render(false); }
}
