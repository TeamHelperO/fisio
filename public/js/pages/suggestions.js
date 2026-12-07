// Sugestões: qualquer pessoa da clínica pode mandar ideias e críticas para a equipe Fision (#/sugestoes).
// No teste grátis, a partir do 6º dia, a mesma tela vira a pesquisa de opinião que libera o cupom da opinião (#/sugestoes?oferta=1).
import { h, icon, toast, tr, LANG } from '../ui.js';
import { post } from '../api.js';
import { state } from '../state.js';

export const offerLabel = (o) => {
  if (!o) return '';
  if (LANG === 'en') return `${o.percent}% off ${o.months === 0 ? 'every month' : o.months === 1 ? 'your first month' : `your first ${o.months} months`}`;
  return `${o.percent}% de desconto ${o.months === 0 ? 'em todas as mensalidades' : o.months === 1 ? 'na primeira mensalidade' : `nas ${o.months} primeiras mensalidades`}`;
};
const RATINGS = [['1', '😞', 'Muito ruim'], ['2', '😕', 'Ruim'], ['3', '😐', 'Regular'], ['4', '🙂', 'Bom'], ['5', '😀', 'Ótimo']];

export async function suggestionsPage(view) {
  const offer = state.clinic?.feedback_offer;
  const offerOpen = !!(offer && !offer.done);
  const isAdmin = state.user.role === 'admin';
  view.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Sugestões'),
    h('p', null, 'Dê sua sugestão: o que está bom, o que falta e como você gostaria que a Fision funcionasse. A equipe lê todas.'))));

  const box = h('div', { class: 'card suggest' });
  view.append(box);
  let rating = '';
  const stars = h('div', { class: 'suggest-rating', role: 'radiogroup', 'aria-label': 'Nota para o sistema' });
  const drawStars = () => stars.replaceChildren(...RATINGS.map(([v, emo, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === rating),
    class: `suggest-rate${v === rating ? ' on' : ''}`, title: label, onclick: () => { rating = v; drawStars(); } }, h('span', { class: 'emo' }, emo), h('small', null, label))));
  drawStars();
  const ta = (ph) => h('textarea', { class: 'input', rows: 3, maxlength: 2000, placeholder: ph });
  const likes = ta('Ex.: a agenda e o prontuário ficaram muito práticos');
  const improve = ta('Ex.: falta um relatório de faltas por paciente; o cadastro poderia ser mais curto');
  const how = ta('Ex.: queria lançar a sessão e a cobrança na mesma tela');
  const send = h('button', { class: 'btn primary' }, icon('send', 15), offerOpen ? 'Enviar e ganhar o desconto' : 'Enviar sugestão');

  const done = (r) => {
    const got = r.coupon;
    box.replaceChildren(h('div', { class: 'card-body stack' },
      h('h3', null, got ? '🎉 Obrigado! Seu desconto foi liberado' : 'Obrigado pela sugestão!'),
      got ? h('p', null, tr('Você ganhou {0}. O desconto já está aplicado na sua assinatura: é só assinar quando quiser.').replace('{0}', offerLabel(got)))
        : h('p', null, 'A equipe Fision recebeu sua mensagem. Ideias como a sua ajudam a decidir o que melhorar primeiro.'),
      h('div', { class: 'row' },
        got && isAdmin ? h('a', { class: 'btn primary', href: '#/configuracoes/assinatura' }, icon('wallet', 15), 'Ver minha assinatura') : null,
        h('button', { class: 'btn', onclick: () => { box.replaceChildren(); suggestionsForm(); } }, 'Enviar outra sugestão'))));
  };
  send.onclick = async () => {
    const offerNow = !!(state.clinic?.feedback_offer && !state.clinic.feedback_offer.done);
    if (offerNow && !rating) return toast('Escolha uma nota para o sistema', 'error');
    if (offerNow && improve.value.trim().length < 15) { improve.focus(); return toast('Conte com um pouco mais de detalhe o que podemos melhorar', 'error'); }
    if (!offerNow && !likes.value.trim() && !improve.value.trim() && !how.value.trim()) { improve.focus(); return toast('Escreva sua sugestão', 'error'); }
    send.disabled = true;
    try {
      const r = await post('/suggestions', { rating, likes: likes.value, improve: improve.value, how: how.value, offer: offerNow });
      if (r.clinic) state.clinic = r.clinic;
      document.querySelector('.offer-banner')?.remove();
      done(r);
    } catch (e) { toast(e.message, 'error'); send.disabled = false; }
  };

  function suggestionsForm() {
    const offerNow = !!(state.clinic?.feedback_offer && !state.clinic.feedback_offer.done);
    rating = ''; drawStars(); likes.value = ''; improve.value = ''; how.value = ''; send.disabled = false;
    send.replaceChildren(icon('send', 15), tr(offerNow ? 'Enviar e ganhar o desconto' : 'Enviar sugestão'));
    box.append(h('div', { class: 'card-body stack' },
      offerNow ? h('div', { class: 'notice offer' }, h('span', { class: 'emo', 'aria-hidden': 'true' }, '🎁'),
        h('div', null, h('b', null, tr('Responda e ganhe {0}').replace('{0}', offerLabel(state.clinic.feedback_offer))), h('br'),
          'Leva 2 minutos. Conte com sinceridade o que você acha do sistema e o que podemos melhorar: o desconto é aplicado sozinho na sua assinatura.')) : null,
      offer?.done ? h('div', { class: 'notice ok' }, icon('check'), h('div', null, 'Sua clínica já respondeu a pesquisa e ganhou o desconto. Obrigado! Você pode continuar mandando sugestões por aqui.')) : null,
      h('div', { class: 'field' }, h('span', null, offerNow ? 'Que nota você dá para a Fision até agora? *' : 'Que nota você dá para a Fision? (opcional)'), stars),
      h('label', { class: 'field' }, h('span', null, 'O que você mais gosta no sistema?'), likes),
      h('label', { class: 'field' }, h('span', null, offerNow ? 'O que podemos melhorar? *' : 'O que podemos melhorar?'), improve),
      h('label', { class: 'field' }, h('span', null, 'Como você gostaria que funcionasse? (ideias, recursos que faltam)'), how),
      h('small', { class: 'help' }, 'Não escreva dados de pacientes aqui.'),
      h('div', null, send)));
  }
  suggestionsForm();
}
