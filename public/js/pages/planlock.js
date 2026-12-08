// Recurso fora do plano da clínica: em vez da tela, um aviso com o caminho para trocar de plano.
// state.clinic.features é null quando tudo está liberado (teste grátis, assinatura sem plano, acesso manual).
import { h, icon, tr } from '../ui.js';
import { state, isAdmin } from '../state.js';

export const FEATURE_LABEL = {
  whatsapp: 'Lembretes e confirmação pelo WhatsApp',
  agendamento: 'Agendamento online pelo link',
  portal: 'Portal do paciente',
  recebimentos: 'Pix e link de pagamento online',
  exercicios: 'Exercícios e programas para casa',
  assinaturas: 'Assinatura digital de documentos',
};
// telas que dependem de um recurso (rota → recurso)
const ROUTE_FEATURE = [[/^(exercicios|programa\/)/, 'exercicios'], [/^configuracoes\/agendamento/, 'agendamento'], [/^configuracoes\/recebimentos/, 'recebimentos'],
  [/^configuracoes\/portal/, 'portal'], [/^configuracoes\/whatsapp/, 'whatsapp']];

export const hasFeature = (k) => !state.clinic?.features || state.clinic.features.includes(k);
export function featureForRoute(path) { return ROUTE_FEATURE.find(([re]) => re.test(path))?.[1] || null; }

export function lockedCard(k) {
  const plan = state.clinic?.plan?.name;
  return h('div', { class: 'card plan-lock' }, h('div', { class: 'card-body stack' },
    h('div', { class: 'plan-lock-ic' }, icon('shield', 22)),
    h('h2', null, tr(FEATURE_LABEL[k] || k)),
    h('p', { class: 'muted' }, plan ? tr('Este recurso não faz parte do plano {0}.').replace('{0}', plan) : 'Este recurso não faz parte do seu plano.'),
    isAdmin() ? h('div', null, h('a', { class: 'btn primary', href: '#/configuracoes/assinatura' }, 'Ver planos'))
      : h('p', { class: 'muted' }, 'Fale com o administrador da clínica para trocar de plano.')));
}
