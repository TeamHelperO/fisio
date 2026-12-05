// Idiomas da Fision. O texto das telas é escrito em português no código; em outro idioma,
// cada texto que vai para a tela (via h()) passa por tr(), que procura a tradução no dicionário
// (public/js/i18n/<idioma>.js). Chaves com {0}, {1}… valem para textos montados com valores
// (ex.: 'Faltam {0} dias' → 'Days left: {0}').
//
// Ordem de escolha do idioma: ?lang= na URL → escolha salva neste navegador → idioma da clínica
// (depois do login) → idioma do navegador (português → pt; qualquer outro → en).

export const LANGS = { pt: 'Português', en: 'English' };
const KEY = 'fision_lang';

function initial() {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q && LANGS[q]) { localStorage.setItem(KEY, q); return q; }
    const saved = localStorage.getItem(KEY);
    if (saved && LANGS[saved]) return saved;
  } catch { /* navegação privada */ }
  return /^pt\b/i.test(navigator.language || 'pt') ? 'pt' : 'en';
}

export let LANG = 'pt';
export let LOCALE = 'pt-BR';
export let CURRENCY = 'BRL';
let DICT = null; // { texto em português: tradução }
let PATTERNS = []; // [regex, tradução] para as chaves com {0}
const cache = new Map();
const listeners = [];

/** Idioma escolhido de propósito neste navegador (seletor ou ?lang=), ou null. */
export function chosenLang() { try { const s = localStorage.getItem(KEY); return s && LANGS[s] ? s : null; } catch { return null; } }
export function rememberLang(l) { try { localStorage.setItem(KEY, l); } catch { /* ignora */ } }

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function compile(dict) {
  const pats = [];
  for (const [k, v] of Object.entries(dict)) {
    if (!/\{\d\}/.test(k)) continue;
    const parts = k.split(/\{(\d)\}/);
    let src = '^'; const order = [];
    parts.forEach((p, i) => { if (i % 2) { src += '([\\s\\S]+?)'; order.push(Number(p)); } else src += esc(p); });
    // Chave com pouco texto fixo ("{0} de {1}", "em {0}") casaria com qualquer texto digitado
    // (ex.: o nome de exercício "Flexão de pernas"). Essas só valem com números, datas ou nomes de dia/mês.
    const strict = k.replace(/\{\d\}/g, '').replace(/[^A-Za-zÀ-ú]/g, '').length < 8 && !LOOSE.has(k);
    pats.push([new RegExp(src + '$'), v, order, strict]);
  }
  // as chaves mais longas primeiro: são as mais específicas
  return pats.sort((a, b) => b[0].source.length - a[0].source.length);
}
// chaves curtas que podem receber nomes (só aparecem montadas pelo próprio sistema)
const LOOSE = new Set(['Olá, {0}!', 'Conta: {0}', 'Agendar — {0}', 'Assinar — {0}', 'Erro: {0}', 'Erro {0}', 'Escreva {0}', 'com {0} · {1} min', 'Pago em {0}{1}', '{0} — {1} sessões — {2}', '{0} · {1} · {2}']);
let CAL = new Set(); // nomes de dias e meses (português e traduzidos), aceitos nas chaves curtas
const dataLike = (g) => {
  const x = g.trim();
  if (!x) return true;
  if (CAL.has(x.toLowerCase())) return true;
  // "Monday, 5 December", "5 dez" → tira os nomes de dia/mês e confere o resto
  const y = x.replace(/[A-Za-zÀ-ú]+/g, (w) => (CAL.has(w.toLowerCase()) ? '' : w));
  return /\d/.test(y) && !/[A-Za-zÀ-ú]{2,}/.test(y.replace(/US\$|R\$|CA\$|A\$|zł|PLN|EUR|USD|GBP|BRL/g, ''));
};

export async function setLang(l, { currency } = {}) {
  if (!LANGS[l]) l = 'pt';
  if (currency) CURRENCY = currency;
  if (l === LANG && (l === 'pt' || DICT)) return;
  if (l !== 'pt') {
    const m = await import(`./i18n/${l}.js`);
    DICT = m.default; PATTERNS = compile(DICT);
    const cal = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    CAL = new Set(cal.flatMap((w) => [w, DICT[w] || w]).flatMap((w) => [w.toLowerCase(), w.slice(0, 3).toLowerCase()]));
  } else { DICT = null; PATTERNS = []; }
  LANG = l; LOCALE = l === 'pt' ? 'pt-BR' : (navigator.language && /^en/i.test(navigator.language) ? navigator.language : 'en-US');
  if (!currency) CURRENCY = l === 'pt' ? 'BRL' : CURRENCY === 'BRL' ? 'USD' : CURRENCY;
  cache.clear();
  document.documentElement.lang = l === 'pt' ? 'pt-BR' : l;
  for (const fn of listeners) fn(l);
}
export function onLang(fn) { listeners.push(fn); }

/** Traduz um texto que vai para a tela. Em português, devolve o próprio texto. */
export function tr(s) {
  if (!DICT || typeof s !== 'string' || !s) return s;
  const hit = cache.get(s);
  if (hit !== undefined) return hit;
  let out = lookup(s);
  if (out === null) {
    // preserva espaços nas pontas ("Já tem conta? " + link)
    const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (m && (m[1] || m[3]) && m[2]) { const inner = lookup(m[2]); if (inner !== null) out = m[1] + inner + m[3]; }
  }
  if (out === null) { out = s; if (/[À-ú]/.test(s) && window.__i18nMissing) window.__i18nMissing.add(s); }
  if (cache.size > 5000) cache.clear();
  cache.set(s, out);
  return out;
}
function lookup(s) {
  if (Object.prototype.hasOwnProperty.call(DICT, s)) return DICT[s];
  if (s.length > 600) return null;
  for (const [re, v, order, strict] of PATTERNS) {
    const m = re.exec(s);
    if (m && strict && !m.slice(1).every(dataLike)) continue;
    if (m) return v.replace(/\{(\d)\}/g, (_, n) => { const g = m[order.indexOf(Number(n)) + 1] ?? ''; return Object.prototype.hasOwnProperty.call(DICT, g) ? DICT[g] : g; });
  }
  return null;
}

/** Tradução explícita com valores: t('Faltam {0} dias', 3). */
export function t(s, ...vals) {
  const base = DICT && Object.prototype.hasOwnProperty.call(DICT, s) ? DICT[s] : s;
  return base.replace(/\{(\d)\}/g, (_, n) => (vals[n] ?? ''));
}

export const isPt = () => LANG === 'pt';

/** Data por extenso fora do português: 'Monday, 5 December' (em português cada tela monta a sua). */
export function longDate(ymd, { weekday = 'long', month = 'long' } = {}) {
  return new Intl.DateTimeFormat(LOCALE, { weekday, day: 'numeric', month }).format(new Date(`${String(ymd).slice(0, 10)}T12:00`));
}

// Idioma antes do login (ou fora do sistema): já carregado ao importar este arquivo
await setLang(initial());
