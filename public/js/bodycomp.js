// Avaliação física / composição corporal: cálculos (IMC, dobras cutâneas, % de gordura, massas, RCQ),
// o editor em abas (dados gerais, dobras, perímetros, fotos, resultado) e a visualização do resultado
// (figuras do IMC, marcador de % de gordura, comparação com a avaliação anterior). Usado no sistema e no PDF.
import { tr, h, toast } from './ui.js';
import { LOCALE } from './i18n.js';

// ---------------- Medidas ----------------
export const SKINFOLDS = [
  ['triceps', 'Tríceps'], ['subescapular', 'Subescapular'], ['peitoral', 'Peitoral'], ['axilar', 'Axilar média'],
  ['suprailiaca', 'Suprailíaca'], ['abdominal', 'Abdominal'], ['coxa', 'Coxa'],
];
// perímetros: [chave, nome, lado do desenho, ponto no corpo (x, y no desenho de 200 × 400)]
export const PERIMETERS = [
  ['ombro', 'Ombro', 'L', 57, 76], ['torax', 'Tórax', 'L', 80, 100], ['braco_d', 'Braço dir.', 'L', 46, 118], ['antebraco_d', 'Antebraço dir.', 'L', 37, 165],
  ['abdome', 'Abdome', 'L', 88, 168], ['coxa_d', 'Coxa dir.', 'L', 81, 236], ['perna_d', 'Perna dir.', 'L', 83, 318],
  ['pescoco', 'Pescoço', 'R', 108, 60], ['braco_e', 'Braço esq.', 'R', 154, 118], ['antebraco_e', 'Antebraço esq.', 'R', 163, 165], ['cintura', 'Cintura', 'R', 124, 148],
  ['quadril', 'Quadril', 'R', 134, 188], ['coxa_e', 'Coxa esq.', 'R', 119, 236], ['perna_e', 'Perna esq.', 'R', 117, 318],
];
export const POSES = [['frente', 'Frente'], ['costas', 'Costas'], ['perfil_direito', 'Perfil direito'], ['perfil_esquerdo', 'Perfil esquerdo']];
export const PROTOCOLS = {
  jp3: { label: 'Jackson & Pollock — 3 dobras', M: ['peitoral', 'abdominal', 'coxa'], F: ['triceps', 'suprailiaca', 'coxa'] },
  jp7: { label: 'Jackson & Pollock — 7 dobras', M: ['peitoral', 'axilar', 'triceps', 'subescapular', 'abdominal', 'suprailiaca', 'coxa'], F: ['peitoral', 'axilar', 'triceps', 'subescapular', 'abdominal', 'suprailiaca', 'coxa'] },
  guedes: { label: 'Guedes — 3 dobras', M: ['triceps', 'suprailiaca', 'abdominal'], F: ['subescapular', 'suprailiaca', 'coxa'] },
  manual: { label: 'Informar o % de gordura (bioimpedância ou outro método)', M: [], F: [] },
};

// ---------------- Cálculos ----------------
const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
export const fmt = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d }));

export const IMC_BANDS = [
  { max: 18.5, label: 'Abaixo do peso', color: '#5aa9e6', range: '< 18,5' },
  { max: 25, label: 'Normal', color: '#06D6A0', range: '18,5 – 24,9' },
  { max: 30, label: 'Sobrepeso', color: '#f2c335', range: '25 – 29,9' },
  { max: 35, label: 'Obesidade grau I', color: '#f28c38', range: '30 – 34,9' },
  { max: Infinity, label: 'Obesidade grau II', color: '#e0483e', range: '≥ 35' },
];
export function imcBand(imc) {
  if (imc == null) return null;
  const i = IMC_BANDS.findIndex((b) => imc < b.max);
  return { index: i, ...IMC_BANDS[i], label: imc >= 40 ? 'Obesidade grau III' : IMC_BANDS[i].label };
}
// faixas de % de gordura (adaptadas das referências do American Council on Exercise), da menor para a maior
const FAT_LIMITS = { M: [2, 14, 18, 25, 30, 45], F: [10, 21, 25, 32, 38, 55] };
export const FAT_BANDS = [
  { label: 'Atleta', color: '#3fbf5f' }, { label: 'Bom', color: '#9ad145' }, { label: 'Normal', color: '#f2c335' },
  { label: 'Elevado', color: '#f28c38' }, { label: 'Muito elevado', color: '#e0483e' },
];
export function fatBand(pct, sexo) {
  if (pct == null || !FAT_LIMITS[sexo]) return null;
  const L = FAT_LIMITS[sexo];
  let i = L.findIndex((x, k) => k > 0 && pct < x) - 1; if (i < 0) i = pct < L[0] ? 0 : 4;
  const frac = Math.min(1, Math.max(0, (pct - L[i]) / (L[i + 1] - L[i])));
  return { index: i, ...FAT_BANDS[i], pos: (i + frac) / 5, range: `${L[i]}–${L[i + 1]}%` };
}

export function compute(f = {}) {
  const peso = num(f.peso); const altura = num(f.altura); const idade = num(f.idade); const sexo = f.sexo === 'F' ? 'F' : f.sexo === 'M' ? 'M' : null;
  const out = { peso, altura, idade, sexo, imc: null, dc: null, gordura: null, massa_gorda: null, massa_magra: null, soma: null, rcq: null, faltam: [] };
  if (peso && altura) out.imc = peso / (altura / 100) ** 2;
  const prot = PROTOCOLS[f.protocolo] ? f.protocolo : 'jp3';
  if (prot === 'manual') out.gordura = num(f.gordura_manual);
  else if (sexo) {
    const keys = PROTOCOLS[prot][sexo];
    const vals = keys.map((k) => num(f.dobras?.[k]));
    out.faltam = keys.filter((k, i) => vals[i] == null);
    if (!out.faltam.length) {
      const S = vals.reduce((a, b) => a + b, 0); out.soma = S;
      if (prot === 'guedes') out.dc = sexo === 'M' ? 1.17136 - 0.06706 * Math.log10(S) : 1.1665 - 0.07063 * Math.log10(S);
      else if (idade) {
        if (prot === 'jp3') out.dc = sexo === 'M' ? 1.10938 - 0.0008267 * S + 0.0000016 * S * S - 0.0002574 * idade : 1.0994921 - 0.0009929 * S + 0.0000023 * S * S - 0.0001392 * idade;
        else out.dc = sexo === 'M' ? 1.112 - 0.00043499 * S + 0.00000055 * S * S - 0.00028826 * idade : 1.097 - 0.00046971 * S + 0.00000056 * S * S - 0.00012828 * idade;
      }
      if (out.dc) out.gordura = (4.95 / out.dc - 4.5) * 100; // equação de Siri
    }
  }
  if (out.gordura != null && (out.gordura < 1 || out.gordura > 70)) out.gordura = null; // medida fora do possível
  if (out.gordura != null && peso) { out.massa_gorda = (peso * out.gordura) / 100; out.massa_magra = peso - out.massa_gorda; }
  const cint = num(f.perimetros?.cintura); const quad = num(f.perimetros?.quadril);
  if (cint && quad) out.rcq = cint / quad;
  return out;
}
export const rcqRisk = (rcq, sexo) => (rcq == null || !sexo ? null : rcq > (sexo === 'M' ? 0.9 : 0.85) ? 'risco aumentado' : 'adequada');

// ---------------- Desenhos (SVG) ----------------
const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of kids.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
// silhueta de frente, desenhada numa área de 200 × 400
function bodyShape(fill, stroke = 'none') {
  const mirror = (d) => d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (m, x, y) => `${200 - Number(x)} ${y}`);
  const arm = 'M60 74 C50 78 46 88 44 100 L36 150 L28 200 C27 206 38 208 39 202 L48 152 L58 112 Z';
  const leg = 'M64 190 L99 190 L97 262 L93 332 L92 384 L76 384 L76 332 L70 262 C66 236 63 212 64 190 Z';
  const p = { fill, stroke, 'stroke-width': 1.5, 'stroke-linejoin': 'round' };
  return [
    s('ellipse', { cx: 100, cy: 32, rx: 19, ry: 23, ...p }),
    s('path', { d: 'M91 50 L109 50 L110 68 L90 68 Z', ...p }),
    s('path', { d: 'M60 72 C80 64 120 64 140 72 C147 80 148 92 145 104 C140 124 134 140 132 152 C131 168 136 180 137 196 L63 196 C64 180 69 168 68 152 C66 140 60 124 55 104 C52 92 53 80 60 72 Z', ...p }),
    s('path', { d: arm, ...p }), s('path', { d: mirror(arm), ...p }),
    s('ellipse', { cx: 33, cy: 211, rx: 7, ry: 10, ...p }), s('ellipse', { cx: 167, cy: 211, rx: 7, ry: 10, ...p }),
    s('path', { d: leg, ...p }), s('path', { d: mirror(leg), ...p }),
    s('ellipse', { cx: 83, cy: 389, rx: 12, ry: 6, ...p }), s('ellipse', { cx: 117, cy: 389, rx: 12, ry: 6, ...p }),
  ];
}

// cinco figuras do IMC, da mais magra para a mais pesada; a faixa do paciente fica destacada
export function imcFigures(imc) {
  const band = imcBand(imc);
  const svg = s('svg', { viewBox: '0 0 520 250', class: 'bc-imc', role: 'img', 'aria-label': band ? `IMC ${fmt(imc)}: ${band.label}` : 'Faixas de IMC' });
  IMC_BANDS.forEach((b, i) => {
    const on = band?.index === i; const sx = 0.62 + i * 0.13; const cx = 52 + i * 104;
    svg.append(
      s('g', { transform: `translate(${cx} 8) scale(${0.5 * sx} 0.5) translate(-100 0)`, opacity: band && !on ? 0.28 : 1 }, bodyShape(b.color)),
      s('rect', { x: cx - 48, y: 214, width: 96, height: 30, rx: 6, fill: on ? b.color : '#eef3f1' }),
      s('text', { x: cx, y: 234, 'text-anchor': 'middle', 'font-size': 12.5, 'font-weight': on ? 700 : 500, fill: on ? '#fff' : '#557069' }, b.range));
  });
  return svg;
}

// marcador de % de gordura: semicírculo com as 5 faixas (Atleta à direita, Muito elevado à esquerda) e o ponteiro
export function fatGauge(pct, sexo) {
  const band = fatBand(pct, sexo);
  const cx = 160; const cy = 150; const r = 112; const w = 34;
  const pt = (ang, rad) => [cx + rad * Math.cos(ang), cy - rad * Math.sin(ang)];
  const svg = s('svg', { viewBox: '0 0 320 182', class: 'bc-gauge', role: 'img', 'aria-label': band ? `Gordura ${fmt(pct)}%: ${band.label}` : 'Percentual de gordura' });
  FAT_BANDS.forEach((b, i) => {
    const a0 = (Math.PI * i) / 5; const a1 = (Math.PI * (i + 1)) / 5;
    const [x0, y0] = pt(a0, r); const [x1, y1] = pt(a1, r); const [x2, y2] = pt(a1, r - w); const [x3, y3] = pt(a0, r - w);
    svg.append(s('path', { d: `M${x0} ${y0} A${r} ${r} 0 0 0 ${x1} ${y1} L${x2} ${y2} A${r - w} ${r - w} 0 0 1 ${x3} ${y3} Z`, fill: b.color, opacity: band && band.index !== i ? 0.45 : 1, stroke: '#fff', 'stroke-width': 2 }));
    const am = (a0 + a1) / 2; const [tx, ty] = pt(am, r - w / 2);
    svg.append(s('text', { x: tx, y: ty + 3.5, 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 700, fill: '#fff', transform: `rotate(${90 - (am * 180) / Math.PI} ${tx} ${ty})` }, b.label));
  });
  if (band) {
    const ang = Math.PI * band.pos; const [nx, ny] = pt(ang, r - w - 8);
    const [bx1, by1] = pt(ang + Math.PI / 2, 7); const [bx2, by2] = pt(ang - Math.PI / 2, 7);
    svg.append(s('path', { d: `M${bx1} ${by1} L${nx} ${ny} L${bx2} ${by2} Z`, fill: '#0C4137' }), s('circle', { cx, cy, r: 10, fill: '#0C4137' }), s('circle', { cx, cy, r: 4, fill: '#fff' }));
  } else svg.append(s('text', { x: cx, y: cy - 20, 'text-anchor': 'middle', 'font-size': 13, fill: '#557069' }, sexo ? 'Preencha as dobras' : 'Informe o sexo'));
  return svg;
}

// mapa do corpo com os perímetros: ligado a campos (edição) ou com os valores (visualização)
export function bodyMap(values = {}, { edit = false, onInput } = {}) {
  const W = 720; const H = 440; const fx = 260; const fy = 20;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bc-map-svg', 'aria-hidden': 'true' });
  svg.append(s('g', { transform: `translate(${fx} ${fy})` }, bodyShape('#d9f3ea', '#9fcfc0')));
  const wrap = h('div', { class: `bc-map${edit ? ' edit' : ''}` }, svg);
  const inputs = {};
  ['L', 'R'].forEach((side) => {
    PERIMETERS.filter((p) => p[2] === side).forEach(([key, label, , x, y], i) => {
      const rowY = 50 + i * 56; const ex = side === 'L' ? 218 : 502;
      svg.append(s('line', { x1: ex, y1: rowY, x2: fx + x, y2: fy + y, stroke: '#0C4137', 'stroke-width': 1, opacity: 0.45 }), s('circle', { cx: fx + x, cy: fy + y, r: 3.2, fill: '#06D6A0', stroke: '#0C4137', 'stroke-width': 1 }));
      const val = values[key];
      const field = edit
        ? (inputs[key] = h('input', { class: 'input', type: 'number', inputmode: 'decimal', step: '0.1', min: 0, max: 300, value: val ?? '', 'aria-label': `${label} (cm)`, oninput: onInput }))
        : h('b', null, val ? `${fmt(num(val))} cm` : '—');
      wrap.append(h('label', { class: `bc-pt ${side === 'L' ? 'left' : 'right'}`, style: { top: `${(rowY / H) * 100}%` } },
        h('span', null, label), field, edit ? h('small', null, 'cm') : null));
    });
  });
  return { el: wrap, inputs };
}

// ---------------- Resultado ----------------
const delta = (a, b, d = 1, unit = '') => {
  if (a == null || b == null) return null;
  const v = a - b; if (Math.abs(v) < 10 ** -d / 2) return `= ${unit}`.trim();
  return `${v > 0 ? '▲ +' : '▼ −'}${fmt(Math.abs(v), d)}${unit}`;
};
export function resultView(f = {}, prev = null) {
  const c = compute(f); const ib = imcBand(c.imc); const fb = fatBand(c.gordura, c.sexo);
  const p = prev ? compute(prev.data?.fisica) : null;
  const card = (label, value, unit, sub, d) => h('div', { class: 'bc-stat' }, h('span', null, label), h('b', null, value, unit ? h('small', null, ` ${unit}`) : null), sub ? h('em', null, sub) : null, d ? h('i', null, d) : null);
  const protLabel = PROTOCOLS[f.protocolo]?.label || PROTOCOLS.jp3.label;
  return h('div', { class: 'bc-result' },
    h('div', { class: 'bc-stats' },
      card('Peso atual', fmt(c.peso), 'kg', null, p ? delta(c.peso, p.peso, 1, ' kg') : null),
      card('Massa gorda', fmt(c.massa_gorda), 'kg', null, p ? delta(c.massa_gorda, p.massa_gorda, 1, ' kg') : null),
      card('Massa magra', fmt(c.massa_magra), 'kg', null, p ? delta(c.massa_magra, p.massa_magra, 1, ' kg') : null)),
    h('div', { class: 'bc-panels' },
      h('div', { class: 'bc-panel' },
        h('div', { class: 'bc-panel-head' }, h('h4', null, 'IMC'), h('div', { class: 'bc-value' }, h('b', null, fmt(c.imc, 2)), ib ? h('span', { class: 'bc-tag', style: { background: ib.color } }, ib.label) : null)),
        imcFigures(c.imc),
        h('small', { class: 'bc-note' }, 'Índice de Massa Corporal = peso ÷ altura². Faixas da Organização Mundial da Saúde para adultos.')),
      h('div', { class: 'bc-panel' },
        h('div', { class: 'bc-panel-head' }, h('h4', null, 'Percentual de gordura'), h('div', { class: 'bc-value' }, h('b', null, c.gordura != null ? `${fmt(c.gordura)}%` : '—'), fb ? h('span', { class: 'bc-tag', style: { background: fb.color } }, fb.label) : null)),
        fatGauge(c.gordura, c.sexo),
        h('small', { class: 'bc-note' }, f.protocolo === 'manual' ? 'Percentual informado pelo profissional.' : `${protLabel}${c.soma ? ` · soma das dobras ${fmt(c.soma)} mm` : ''}${c.dc ? ` · densidade ${c.dc.toFixed(4)} g/ml` : ''} · equação de Siri.`))),
    c.rcq ? h('div', { class: 'bc-line' }, h('b', null, 'Relação cintura/quadril: '), `${fmt(c.rcq, 2)} — ${rcqRisk(c.rcq, c.sexo) || ''}`, h('small', null, ` (referência OMS: até ${c.sexo === 'F' ? '0,85' : '0,90'})`)) : null);
}

// tabelas de medidas (visualização e PDF), com a avaliação anterior ao lado quando houver
export function measuresTables(f = {}, prev = null) {
  const pf = prev?.data?.fisica || null;
  const row = (label, a, b, unit, d = 1) => {
    if (!num(a) && !num(b)) return null;
    return h('tr', null, h('td', null, label), pf ? h('td', null, num(b) ? `${fmt(num(b), d)} ${unit}` : '—') : null, h('td', null, h('b', null, num(a) ? `${fmt(num(a), d)} ${unit}` : '—')), pf ? h('td', { class: 'bc-delta' }, delta(num(a), num(b), d)) : null);
  };
  const head = (t) => h('thead', null, h('tr', null, h('th', null, t), pf ? h('th', null, `Anterior (${prev.record_date.split('-').reverse().join('/')})`) : null, h('th', null, 'Atual'), pf ? h('th', null, 'Diferença') : null));
  const gen = [row('Peso', f.peso, pf?.peso, 'kg'), row('Altura', f.altura, pf?.altura, 'cm', 0), row('Idade', f.idade, pf?.idade, 'anos', 0)].filter(Boolean);
  const dob = SKINFOLDS.map(([k, l]) => row(l, f.dobras?.[k], pf?.dobras?.[k], 'mm')).filter(Boolean);
  const per = PERIMETERS.map(([k, l]) => row(l, f.perimetros?.[k], pf?.perimetros?.[k], 'cm')).filter(Boolean);
  const tbl = (t, rows) => (rows.length ? h('table', { class: 'bc-table' }, head(t), h('tbody', null, rows)) : null);
  return h('div', { class: 'bc-tables' }, tbl('Dados gerais', gen), tbl('Dobras cutâneas', dob), tbl('Perímetros', per));
}

// resumo para enviar ao paciente pelo WhatsApp
export function summaryText(f, patientName, date, prev) {
  const c = compute(f); const ib = imcBand(c.imc); const fb = fatBand(c.gordura, c.sexo);
  const first = String(patientName || '').split(/\s+/)[0];
  const lines = [`Olá, ${first}! Segue o resultado da sua avaliação física de ${date.split('-').reverse().join('/')}:`, ''];
  if (c.peso) lines.push(`• Peso: ${fmt(c.peso)} kg`);
  if (c.imc) lines.push(`• IMC: ${fmt(c.imc, 1)} (${ib.label})`);
  if (c.gordura != null) lines.push(`• Gordura corporal: ${fmt(c.gordura)}%${fb ? ` (${fb.label})` : ''}`);
  if (c.massa_gorda != null) lines.push(`• Massa gorda: ${fmt(c.massa_gorda)} kg`, `• Massa magra: ${fmt(c.massa_magra)} kg`);
  if (c.rcq) lines.push(`• Relação cintura/quadril: ${fmt(c.rcq, 2)}`);
  if (prev) {
    const p = compute(prev.data?.fisica); const ch = [];
    const d = (label, a, b, unit, dd = 1) => { if (a != null && b != null && Math.abs(a - b) >= 0.05) ch.push(`${label} ${a > b ? '+' : '−'}${fmt(Math.abs(a - b), dd)}${unit}`); };
    d('peso', c.peso, p.peso, ' kg'); d('gordura', c.gordura, p.gordura, ' ponto(s) percentuais'); d('massa magra', c.massa_magra, p.massa_magra, ' kg');
    const cm = (k, l) => { const a = num(f.perimetros?.[k]); const b = num(prev.data?.fisica?.perimetros?.[k]); if (a && b && Math.abs(a - b) >= 0.05) ch.push(`${l} ${a > b ? '+' : '−'}${fmt(Math.abs(a - b))} cm`); };
    cm('cintura', 'cintura'); cm('abdome', 'abdome'); cm('quadril', 'quadril');
    if (ch.length) lines.push('', `Em relação à avaliação de ${prev.record_date.split('-').reverse().join('/')}: ${ch.join(', ')}.`);
  }
  lines.push('', 'Qualquer dúvida, é só responder esta mensagem.');
  return lines.join('\n');
}

// ---------------- Editor (abas) ----------------
// photosApi: { list(), put(pose, dataUrl), del(pose) } — null enquanto a avaliação não foi salva (as fotos ficam na fila)
export function bodyEditor(initial = {}, { defaults = {}, photosApi = null, prev = null } = {}) {
  const f = { protocolo: 'jp3', dobras: {}, perimetros: {}, ...defaults, ...initial };
  f.dobras = { ...(initial.dobras || {}) }; f.perimetros = { ...(initial.perimetros || {}) };
  const numIn = (val, attrs = {}) => h('input', { class: 'input', type: 'number', inputmode: 'decimal', step: '0.1', min: 0, value: val ?? '', ...attrs });
  const field = (label, el, help) => h('label', { class: 'field' }, h('span', null, label), el, help ? h('small', { class: 'help' }, help) : null);

  // dados gerais
  const sexo = h('select', { class: 'input' }, h('option', { value: '' }, 'Selecione'), h('option', { value: 'F' }, 'Feminino'), h('option', { value: 'M' }, 'Masculino'));
  sexo.value = f.sexo || '';
  const idade = numIn(f.idade, { step: '1', max: 120 }); const peso = numIn(f.peso, { max: 400 }); const altura = numIn(f.altura, { step: '0.5', max: 250 });
  const geral = h('div', { class: 'form-grid cols-2' },
    field('Sexo', sexo, 'Usado nas fórmulas das dobras e nas faixas de % de gordura.'), field('Idade (anos)', idade),
    field('Peso (kg)', peso), field('Altura (cm)', altura));

  // dobras
  const prot = h('select', { class: 'input' }, Object.entries(PROTOCOLS).map(([k, p]) => h('option', { value: k }, p.label)));
  prot.value = f.protocolo;
  const manual = numIn(f.gordura_manual, { max: 70 });
  const manualBox = field('Percentual de gordura (%)', manual);
  const foldIns = {}; const foldRows = {};
  const foldGrid = h('div', { class: 'bc-folds' }, SKINFOLDS.map(([k, l]) => {
    foldIns[k] = numIn(f.dobras[k], { max: 80, 'aria-label': `${l} (mm)` });
    foldRows[k] = h('label', { class: 'bc-fold' }, h('span', null, l), foldIns[k], h('small', null, 'mm'));
    return foldRows[k];
  }));
  const foldInfo = h('small', { class: 'help' });
  const dobras = h('div', { class: 'stack' }, field('Protocolo', prot), manualBox, foldInfo, foldGrid);

  // perímetros
  const map = bodyMap(f.perimetros, { edit: true, onInput: () => refresh() });

  // fotos
  const photos = {}; const queue = {};
  const photoGrid = h('div', { class: 'bc-photos' });
  const drawPhotos = () => photoGrid.replaceChildren(...POSES.map(([k, l]) => {
    const src = queue[k] || photos[k];
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      const fl = file.files[0]; if (!fl) return;
      try {
        const data = await shrink(fl);
        if (photosApi) { await photosApi.put(k, data); photos[k] = data; } else queue[k] = data;
        drawPhotos();
      } catch (e) { toast(e.message || 'Não foi possível usar esta imagem.', 'error'); }
    } });
    const remove = async () => { if (photosApi && photos[k]) await photosApi.del(k); delete photos[k]; delete queue[k]; drawPhotos(); };
    return h('div', { class: 'bc-photo' },
      h('div', { class: 'bc-photo-box', onclick: () => file.click(), role: 'button', tabindex: 0, 'aria-label': `Adicionar foto: ${l}` },
        src ? h('img', { src, alt: l }) : h('span', null, '+ Adicionar foto')),
      h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('b', null, l), src ? h('button', { class: 'btn sm ghost', type: 'button', onclick: remove }, 'Remover') : null), file);
  }));
  if (photosApi) photosApi.list().then((rows) => { for (const r of rows) photos[r.pose] = r.data; drawPhotos(); }).catch(() => drawPhotos());
  else drawPhotos();
  const fotos = h('div', { class: 'stack' }, h('small', { class: 'help' }, 'As fotos ficam cifradas no prontuário e só a equipe da clínica vê. Use a câmera do celular ou escolha uma imagem.'), photoGrid);

  // resultado
  const obs = h('textarea', { class: 'input', rows: 4, value: initial.observacoes_fisica ?? '' });
  const resultBox = h('div');
  const resultado = h('div', { class: 'stack' }, resultBox, field('Observações e orientações', obs));

  // abas
  const panes = [['geral', 'Dados gerais', geral], ['dobras', 'Dobras cutâneas', dobras], ['perimetros', 'Perímetros', map.el], ['fotos', 'Fotos', fotos], ['resultado', 'Resultado da avaliação', resultado]];
  const tabs = h('nav', { class: 'tabs bc-tabs', role: 'tablist' });
  const body = h('div', { class: 'bc-pane' });
  const show = (key) => {
    tabs.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.k === key));
    body.replaceChildren(panes.find((p) => p[0] === key)[2]);
    if (key === 'resultado') refresh();
  };
  panes.forEach(([k, l]) => tabs.append(h('a', { role: 'tab', 'data-k': k, tabindex: 0, onclick: () => show(k), onkeydown: (e) => { if (e.key === 'Enter') show(k); } }, l)));

  const values = () => {
    const pick = (ins) => Object.fromEntries(Object.entries(ins).filter(([, el]) => el.value !== '').map(([k, el]) => [k, Number(el.value)]));
    const v = { sexo: sexo.value, idade: idade.value ? Number(idade.value) : '', peso: peso.value ? Number(peso.value) : '', altura: altura.value ? Number(altura.value) : '',
      protocolo: prot.value, gordura_manual: manual.value ? Number(manual.value) : '', dobras: pick(foldIns), perimetros: pick(map.inputs) };
    return v;
  };
  function refresh() {
    const v = values(); const sx = v.sexo || 'M'; const used = PROTOCOLS[v.protocolo][sx];
    manualBox.hidden = v.protocolo !== 'manual';
    for (const [k] of SKINFOLDS) foldRows[k].classList.toggle('used', v.protocolo !== 'manual' && used.includes(k));
    foldInfo.textContent = tr(v.protocolo === 'manual' ? 'As dobras abaixo são opcionais (ficam registradas, mas não entram no cálculo).'
      : `${v.sexo ? '' : 'Informe o sexo em "Dados gerais". '}Dobras usadas neste protocolo (destacadas): ${used.map((k) => SKINFOLDS.find((x) => x[0] === k)[1]).join(', ')}.${v.protocolo !== 'guedes' && !v.idade ? ' Este protocolo também usa a idade.' : ''}`);
    resultBox.replaceChildren(resultView(v, prev));
  }
  [sexo, idade, peso, altura, prot, manual, ...Object.values(foldIns)].forEach((el) => el.addEventListener('input', refresh));
  sexo.addEventListener('change', refresh); prot.addEventListener('change', refresh);
  refresh(); show('geral');

  return {
    el: h('div', { class: 'bc-editor' }, tabs, body),
    getValues: () => ({ fisica: values(), observacoes_fisica: obs.value.trim() }),
    validate() {
      const v = values();
      if (!v.peso || !v.altura) { show('geral'); return 'Informe o peso e a altura em "Dados gerais".'; }
      if (v.peso < 2 || v.peso > 400) { show('geral'); return 'Peso fora do possível.'; }
      if (v.altura < 40 || v.altura > 250) { show('geral'); return 'Altura em centímetros (ex.: 170).'; }
      return null;
    },
    async flushPhotos(api) { for (const [k, d] of Object.entries(queue)) await api.put(k, d); },
  };
}

// reduz a foto (no máximo 1000 px no maior lado, JPEG) antes de enviar
function shrink(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type)) return reject(new Error('Escolha uma imagem.'));
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível abrir esta imagem.')); };
    img.src = url;
  });
}

// fotos em grade (visualização e PDF)
export function photosView(rows) {
  if (!rows?.length) return null;
  const by = Object.fromEntries(rows.map((r) => [r.pose, r.data]));
  return h('div', { class: 'bc-photos view' }, POSES.filter(([k]) => by[k]).map(([k, l]) => h('figure', { class: 'bc-photo' }, h('img', { src: by[k], alt: l }), h('figcaption', null, l))));
}
