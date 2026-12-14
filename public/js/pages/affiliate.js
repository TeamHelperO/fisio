// Configurações → Indique e ganhe: link de convite da clínica (programa de afiliados).
// Quem cria a conta pelo link e assina dá ao afiliado uma comissão sobre o primeiro pagamento.
import { h, icon, toast, money, empty } from '../ui.js';
import { LOCALE } from '../i18n.js';
import { get, post, put } from '../api.js';

const pct = (n) => `${String(Number(n || 0).toFixed(2)).replace(/\.?0+$/, '').replace('.', ',')}%`;
const day = (d) => (d ? new Date(d).toLocaleDateString(LOCALE) : '—');
function kpi(label, value, ic, sub, tone = '') {
  return h('div', { class: `card kpi ${tone}` }, h('div', { class: 'kpi-top' }, h('span', null, label), h('span', { class: 'kpi-ic' }, icon(ic, 16))),
    h('div', { class: 'kpi-val' }, value), sub ? h('div', { class: 'kpi-sub' }, sub) : null);
}

export async function affiliateTab(body) {
  let d = await get('/affiliate');
  const render = () => {
    body.replaceChildren();
    const perSale = d.price ? (d.plan_name ? ` (${money((d.price * d.rate) / 100)} no plano ${d.plan_name}, de ${money(d.price)})` : ` (${money((d.price * d.rate) / 100)} numa assinatura de ${money(d.price)})`) : '';
    if (!d.joined) {
      if (!d.program) return body.append(h('div', { class: 'notice info' }, icon('shield'), h('div', null, 'O programa de indicação não está disponível no momento.')));
      const btn = h('button', { class: 'btn primary' }, icon('send', 16), 'Gerar meu link de convite');
      btn.onclick = async () => { btn.disabled = true; try { d = await post('/affiliate/join'); toast('Seu link de convite está pronto'); render(); } catch (e) { toast(e.message, 'error'); btn.disabled = false; } };
      return body.append(h('div', { class: 'card' }, h('div', { class: 'card-body stack' },
        h('h3', null, 'Indique a Fision e ganhe'),
        h('p', null, 'Conhece outros fisioterapeutas que ainda usam papel ou planilha? Compartilhe seu link de convite. ',
          'Quando alguém criar a conta por ele e assinar, você ganha ', h('b', null, pct(d.rate)), ' do primeiro pagamento', perSale, '.'),
        h('ul', { class: 'aff-steps' },
          h('li', null, h('b', null, '1. '), 'Gere seu link e envie por WhatsApp, Instagram ou onde preferir.'),
          h('li', null, h('b', null, '2. '), 'A pessoa cria a conta pelo link e testa a Fision grátis.'),
          h('li', null, h('b', null, '3. '), 'Quando ela assinar, a comissão aparece aqui e a Fision paga no seu Pix.')),
        h('div', null, btn))));
    }
    const link = h('input', { class: 'input', readOnly: true, value: d.link, onfocus: (e) => e.target.select() });
    const copy = h('button', { class: 'btn', type: 'button' }, 'Copiar');
    copy.onclick = async () => { try { await navigator.clipboard.writeText(d.link); toast('Link copiado'); } catch { link.select(); document.execCommand('copy'); toast('Link copiado'); } };
    const msg = `Oi! Uso a Fision para organizar prontuário, agenda e financeiro dos meus atendimentos e tem me ajudado muito. Dá para testar grátis por este link: ${d.link}`;
    const wa = h('a', { class: 'btn', href: `https://wa.me/?text=${encodeURIComponent(msg)}`, target: '_blank', rel: 'noopener' }, icon('phone', 15), 'Enviar no WhatsApp');
    const pix = h('input', { class: 'input', value: d.pix_key, maxlength: 140, placeholder: 'CPF, e-mail, telefone ou chave aleatória' });
    const savePix = h('button', { class: 'btn' }, 'Salvar chave Pix');
    savePix.onclick = async () => { savePix.disabled = true; try { d = await put('/affiliate', { pix_key: pix.value }); toast('Chave Pix salva'); render(); } catch (e) { toast(e.message, 'error'); savePix.disabled = false; } };
    const ST = { pendente: 'A receber', paga: 'Paga', cancelada: 'Cancelada' };
    body.append(...[
      d.active ? null : h('div', { class: 'notice', style: { marginBottom: '16px' } }, icon('alert'), h('div', null, 'Seu link de convite está pausado. Novos cadastros por ele não geram comissão. Fale com o suporte da Fision.')),
      h('div', { class: 'kpis' },
        kpi('Cadastros pelo seu link', d.stats.signups, 'users', 'contas criadas'),
        kpi('Assinaram', d.stats.subscribed, 'check', 'geraram comissão', 'good'),
        kpi('A receber', money(d.stats.pending), 'wallet', 'pago pela Fision no seu Pix', d.stats.pending ? 'warn' : ''),
        kpi('Já recebido', money(d.stats.paid), 'receipt', 'total pago até hoje', 'good')),
      h('div', { class: 'card', style: { marginBottom: '16px' } }, h('div', { class: 'card-body stack' },
        h('h3', null, 'Seu link de convite'),
        h('p', { class: 'muted' }, 'Você ganha ', h('b', null, pct(d.rate)), ' do primeiro pagamento de cada clínica que criar a conta por este link e assinar', perSale, '.'),
        h('div', { class: 'row aff-link' }, link, copy, wa))),
      h('div', { class: 'card', style: { marginBottom: '16px' } }, h('div', { class: 'card-body stack' },
        h('h3', null, 'Onde receber'),
        h('label', { class: 'field' }, h('span', null, 'Chave Pix'), pix, h('small', { class: 'help' }, 'A Fision paga as comissões nesta chave depois que o pagamento da clínica indicada é confirmado.')),
        h('div', null, savePix))),
      h('div', { class: 'card' }, h('div', { class: 'card-body' }, h('h3', { style: { marginBottom: '10px' } }, 'Suas indicações'),
        d.referrals.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
          h('thead', null, h('tr', null, ['Cadastro', 'Situação', 'Comissão'].map((t) => h('th', null, t)))),
          h('tbody', null, d.referrals.map((r) => h('tr', null,
            h('td', null, day(r.created_at)),
            h('td', null, r.status ? `Assinou em ${day(r.commission_at)}` : 'Em teste ou ainda não assinou'),
            h('td', null, r.status ? `${money(r.amount)} · ${ST[r.status] || r.status}${r.status === 'paga' ? ` em ${day(r.paid_at)}` : ''}` : '—'))))))
          : empty('Ninguém criou conta pelo seu link ainda. Que tal enviar para um colega?')))].filter(Boolean));
  };
  render();
}
