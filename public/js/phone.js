// Campo de telefone com país: seletor (Brasil +55 por padrão, com busca por nome, sigla ou código)
// e máscara do país aplicada enquanto a pessoa digita. O valor sai no formato "+55 (11) 98765-4321".
import { tr, h } from './ui.js';
import { LANG, t } from './i18n.js';

// [sigla, nome, código, máscaras (# = dígito; a primeira que comporta os dígitos digitados é usada)]
// País sem máscara: dígitos em grupos, de 6 a 14 dígitos.
export const COUNTRIES = [
  ['BR', 'Brasil', '55', ['(##) ####-####', '(##) #####-####']],
  ['PT', 'Portugal', '351', ['### ### ###']],
  ['US', 'Estados Unidos', '1', ['(###) ###-####']],
  ['CA', 'Canadá', '1', ['(###) ###-####']],
  ['AR', 'Argentina', '54', ['## ####-####', '# ## ####-####']],
  ['UY', 'Uruguai', '598', ['#### ####', '## ### ###']],
  ['PY', 'Paraguai', '595', ['### ### ###']],
  ['CL', 'Chile', '56', ['# #### ####']],
  ['BO', 'Bolívia', '591', ['# ### ####']],
  ['PE', 'Peru', '51', ['### ### ###']],
  ['CO', 'Colômbia', '57', ['### ### ####']],
  ['VE', 'Venezuela', '58', ['### ###-####']],
  ['EC', 'Equador', '593', ['## ### ####']],
  ['MX', 'México', '52', ['## #### ####']],
  ['ES', 'Espanha', '34', ['### ## ## ##']],
  ['FR', 'França', '33', ['# ## ## ## ##']],
  ['IT', 'Itália', '39', ['### ### ####']],
  ['DE', 'Alemanha', '49', null],
  ['GB', 'Reino Unido', '44', ['#### ######']],
  ['IE', 'Irlanda', '353', ['## ### ####']],
  ['CH', 'Suíça', '41', ['## ### ## ##']],
  ['NL', 'Países Baixos', '31', ['# ########']],
  ['BE', 'Bélgica', '32', ['### ## ## ##']],
  ['JP', 'Japão', '81', ['##-####-####']],
  ['AO', 'Angola', '244', ['### ### ###']],
  ['MZ', 'Moçambique', '258', ['## ### ####']],
  ['CV', 'Cabo Verde', '238', ['### ## ##']],
  ['AU', 'Austrália', '61', ['### ### ###']],
  ['PL', 'Polônia', '48', ['### ### ###']],
  ['AT', 'Áustria', '43', null],
  ['SE', 'Suécia', '46', null],
  ['NO', 'Noruega', '47', ['### ## ###']],
  ['DK', 'Dinamarca', '45', ['## ## ## ##']],
  ['FI', 'Finlândia', '358', null],
  ['GR', 'Grécia', '30', ['### ### ####']],
  ['CZ', 'República Tcheca', '420', ['### ### ###']],
  ['RO', 'Romênia', '40', ['### ### ###']],
  ['HU', 'Hungria', '36', null],
  ['NZ', 'Nova Zelândia', '64', null],
  ['ZA', 'África do Sul', '27', ['## ### ####']],
  ['IN', 'Índia', '91', ['##### #####']],
  ['AE', 'Emirados Árabes Unidos', '971', ['## ### ####']],
  ['IL', 'Israel', '972', ['##-###-####']],
  ['SG', 'Singapura', '65', ['#### ####']],
];
const byIso = (iso) => COUNTRIES.find((c) => c[0] === iso) || COUNTRIES[0];
const flag = (iso) => String.fromCodePoint(...[...iso].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const digitsIn = (m) => (m.match(/#/g) || []).length;

function maxDigits(c) { return c[3] ? Math.max(...c[3].map(digitsIn)) : 14; }
// aplica a máscara do país aos dígitos (parcial enquanto a pessoa digita)
export function formatNational(c, digits) {
  const d = digits.slice(0, maxDigits(c));
  if (!d) return '';
  if (!c[3]) return d.replace(/(\d{3,4})(?=\d)/g, '$1 ').trim();
  const mask = c[3].find((m) => digitsIn(m) >= d.length) || c[3][c[3].length - 1];
  let out = ''; let i = 0;
  for (const ch of mask) {
    if (i >= d.length) break;
    if (ch === '#') out += d[i++]; else out += ch;
  }
  return out;
}
// número completo e válido para o país?
export function nationalValid(c, digits) {
  if (!c[3]) return digits.length >= 6 && digits.length <= 14;
  return c[3].some((m) => digitsIn(m) === digits.length);
}
// separa "+351 912 345 678" em país + dígitos; sem "+", é um número do Brasil (cadastros antigos)
export function parsePhone(value) {
  const raw = String(value || '').trim();
  const all = raw.replace(/\D/g, '');
  if (!raw.startsWith('+')) return { c: byIso('BR'), digits: all.replace(/^0+/, '').replace(/^55(?=\d{10,11}$)/, '') };
  const c = [...COUNTRIES].sort((a, b) => b[2].length - a[2].length).find((x) => all.startsWith(x[2]));
  return c ? { c, digits: all.slice(c[2].length) } : { c: byIso('BR'), digits: all };
}

// Uso: const phone = phoneField({ value, required: true }); form.append(phone.el); phone.value(); phone.valid()
// país inicial de um campo vazio: Brasil no português; fora dele, o país do navegador (en-GB → Reino Unido)
function defaultCountry() {
  if (LANG === 'pt') return byIso('BR');
  const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
  for (const l of langs) { const m = /-([A-Z]{2})$/i.exec(l); if (m && COUNTRIES.some((x) => x[0] === m[1].toUpperCase())) return byIso(m[1].toUpperCase()); }
  const base = { pl: 'PL', de: 'DE', fr: 'FR', es: 'ES', it: 'IT', nl: 'NL', sv: 'SE', da: 'DK', fi: 'FI', el: 'GR', cs: 'CZ', ro: 'RO', hu: 'HU', ja: 'JP', en: 'US' }[(langs[0] || '').slice(0, 2).toLowerCase()];
  return byIso(base || 'US');
}
export function phoneField({ value = '', required = false, id } = {}) {
  let { c, digits } = parsePhone(value);
  if (!String(value || '').trim()) c = defaultCountry();
  const btnFlag = h('span', { class: 'phone-flag', 'aria-hidden': 'true' });
  const btnCode = h('span', { class: 'phone-code' });
  const btn = h('button', { type: 'button', class: 'phone-cc', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' }, btnFlag, btnCode, h('span', { class: 'phone-caret', 'aria-hidden': 'true' }, '▾'));
  const input = h('input', { class: 'input phone-num', type: 'tel', inputmode: 'tel', autocomplete: 'tel-national', required, id });
  const search = h('input', { class: 'input phone-search', type: 'text', placeholder: 'Buscar país ou código (ex.: Portugal, +351)', autocomplete: 'off', 'aria-label': 'Buscar país' });
  const list = h('ul', { class: 'phone-list', role: 'listbox' });
  const menu = h('div', { class: 'phone-menu', hidden: true }, search, list);
  const el = h('div', { class: 'phone-field' }, btn, input, menu);

  const paint = () => {
    btnFlag.textContent = flag(c[0]); btnCode.textContent = `+${c[2]}`;
    btn.setAttribute('aria-label', t('País: {0} (+{1}). Clique para trocar', tr(c[1]), c[2]));
    input.placeholder = c[3] ? formatNational(c, '9'.repeat(digitsIn(c[3][c[3].length - 1]))).replace(/9/g, '0') : tr('Número');
    input.value = formatNational(c, digits);
  };
  const choose = (country) => { if (country !== c) digits = ''; c = country; close(); paint(); input.focus(); }; // outro país: o número recomeça no formato dele
  const options = () => {
    const t = fold(search.value.trim()).replace(/^\+/, '');
    return COUNTRIES.filter((x) => !t || fold(x[1]).includes(t) || fold(tr(x[1])).includes(t) || x[0].toLowerCase() === t || x[2].startsWith(t.replace(/\D/g, '') || '#'));
  };
  const renderList = () => {
    const opts = options();
    list.replaceChildren(...(opts.length ? opts.map((x, i) => h('li', { role: 'option', class: `phone-opt${x === c ? ' sel' : ''}${i === 0 && search.value ? ' first' : ''}`, 'aria-selected': x === c ? 'true' : 'false',
      onmousedown: (e) => { e.preventDefault(); choose(x); } }, h('span', { class: 'phone-flag' }, flag(x[0])), h('span', { class: 'phone-name' }, x[1]), h('span', { class: 'phone-code muted' }, `+${x[2]}`)))
      : [h('li', { class: 'phone-none' }, 'Nenhum país encontrado')]));
  };
  const open = () => { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); search.value = ''; renderList(); setTimeout(() => search.focus(), 0); };
  function close() { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }

  btn.onclick = () => (menu.hidden ? open() : close());
  search.oninput = renderList;
  search.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); btn.focus(); }
    if (e.key === 'Enter') { e.preventDefault(); const o = options()[0]; if (o) choose(o); }
  };
  search.onblur = () => setTimeout(() => { if (!el.contains(document.activeElement)) close(); }, 120);
  input.oninput = () => {
    const v = input.value;
    // colou ou digitou o número com o código do país ("+351 912…"): troca o país sozinho
    if (v.trim().startsWith('+')) { const p = parsePhone(v); c = p.c; digits = p.digits.slice(0, maxDigits(c)); }
    else digits = v.replace(/\D/g, '').slice(0, maxDigits(c));
    const end = input.selectionStart === v.length;
    paint();
    if (end) input.setSelectionRange(input.value.length, input.value.length);
  };
  document.addEventListener('mousedown', (e) => { if (!menu.hidden && !el.contains(e.target)) close(); });
  paint();

  return {
    el, input,
    value: () => (digits ? `+${c[2]} ${formatNational(c, digits)}` : ''),
    valid: () => nationalValid(c, digits),
    country: () => ({ iso: c[0], name: c[1], code: c[2] }),
    focus: () => input.focus(),
  };
}
