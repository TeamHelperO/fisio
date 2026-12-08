// "Primeiros passos" no início do sistema: o caminho até o momento uau da clínica nova
// (paciente → agenda → WhatsApp → lembrete de teste no próprio celular → recibo).
// Só o administrador da clínica vê. Ao chegar a 3 passos, a conta conta como ativada:
// o evento vai para o Pixel/GA uma vez só, com o mesmo id que o servidor manda ao Meta.
import { h, icon, toast, modal } from '../ui.js';
import { get, post, put } from '../api.js';
import { go } from '../state.js';
import { phoneField } from '../phone.js';
import { appointmentModal } from './agenda.js';

const HINT = {
  paciente: 'Só o nome e o celular já bastam para começar.',
  agenda: 'Escolha o paciente, o dia e o horário.',
  whatsapp: 'Leia o QR Code com o celular da clínica, como no WhatsApp Web.',
  lembrete: 'Veja no seu celular a mensagem que o paciente vai receber.',
  recibo: 'Marque um atendimento como pago e o recibo sai pronto.',
};
const ACTION = { paciente: 'Cadastrar paciente', agenda: 'Agendar', whatsapp: 'Conectar', lembrete: 'Enviar teste', recibo: 'Ir ao financeiro' };

const refresh = () => dispatchEvent(new Event('fisio:refresh'));

function trackActivation(d) {
  if (!d.just_activated) return;
  const once = `fision_activate_evt_${d.event_id}`;
  try { if (localStorage.getItem(once)) return; localStorage.setItem(once, '1'); } catch { /* navegação privada */ }
  window.fisionPixel?.track('Activate', { content_name: 'primeiros-passos', passos: d.done }, { eventID: d.event_id });
}

async function testReminder(after) {
  const me = await get('/me/whatsapp').catch(() => ({ phone: '' }));
  const phone = phoneField({ value: me.phone || '' });
  const send = h('button', { class: 'btn primary' }, icon('send', 16), 'Enviar para o meu celular');
  const m = modal({
    title: 'Lembrete de teste',
    body: h('div', { class: 'stack' },
      h('p', null, 'Vamos mandar para o seu WhatsApp o mesmo lembrete que o paciente recebe, com um paciente de exemplo. Ele sai do número da clínica que você conectou.'),
      h('label', { class: 'field' }, h('span', null, 'Seu celular com DDD'), phone)),
    actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), send],
  });
  send.onclick = async () => {
    if (!phone.valid()) { phone.focus(); return toast('Informe o celular completo, com DDD', 'error'); }
    send.disabled = true;
    try {
      await post('/whatsapp/test', { phone: phone.value(), kind: 'lembrete' });
      m.close(); toast('Enviado! Confira o seu WhatsApp.'); after();
    } catch (e) { toast(e.message, 'error'); send.disabled = false; }
  };
}

function run(key, d) {
  if (key === 'paciente') return go('#/pacientes/novo');
  if (key === 'agenda') return appointmentModal({}, refresh);
  if (key === 'whatsapp') return go('#/configuracoes/whatsapp');
  if (key === 'lembrete') {
    if (!d.steps.find((s) => s.key === 'whatsapp')?.done) { toast('Conecte o WhatsApp da clínica primeiro.', 'error'); return go('#/configuracoes/whatsapp'); }
    return testReminder(refresh);
  }
  if (key === 'recibo') return go('#/financeiro/pendentes');
}

/** Cartão "Primeiros passos" (ou null quando não deve aparecer). */
export async function onboardingCard() {
  const d = await get('/onboarding').catch(() => null);
  if (!d) return null;
  trackActivation(d);
  if (!d.show) return null;
  const pct = Math.round((d.done / d.total) * 100);
  const hide = h('button', { class: 'btn sm ghost' }, 'Ocultar');
  hide.onclick = async () => { hide.disabled = true; try { await put('/onboarding', { hidden: true }); card.remove(); } catch (e) { toast(e.message, 'error'); hide.disabled = false; } };
  const card = h('div', { class: 'card onboard' },
    h('div', { class: 'card-head' },
      h('div', null, h('h2', null, 'Primeiros passos'),
        h('p', { class: 'muted', style: { margin: '2px 0 0', fontSize: '13px' } }, d.done ? `${d.done} de ${d.total} concluídos. Faltam poucos minutos para deixar a clínica no ar.` : 'Em 10 minutos a sua clínica fica pronta e você vê o lembrete chegando no WhatsApp.')),
      hide),
    h('div', { class: 'onboard-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': d.total, 'aria-valuenow': d.done }, h('div', { style: { width: `${pct}%` } })),
    h('ol', { class: 'onboard-list' }, d.steps.map((s) => {
      const next = s.key === d.next;
      return h('li', { class: `${s.done ? 'done' : ''} ${next ? 'next' : ''}` },
        h('span', { class: 'onboard-check' }, s.done ? icon('check', 14) : null),
        h('div', { class: 'grow' }, h('b', null, s.label), s.done ? null : h('small', null, HINT[s.key])),
        s.done ? null : h('button', { class: `btn sm ${next ? 'primary' : ''}`, onclick: () => run(s.key, d) }, ACTION[s.key]));
    })));
  return card;
}

