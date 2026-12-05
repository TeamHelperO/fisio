// Mapa muscular: corpo translúcido de frente e de costas, com o músculo principal em destaque forte e os auxiliares em destaque leve.
// Uso: muscleMap({ target: ['quads'], secondary: ['glutes'] }) → <figure> com o SVG. Regiões: ver MUSCLE_IDS em server/app.js.
import { tr } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  kids.flat().forEach((c) => c && n.append(c));
  return n;
};
const E = (cx, cy, rx, ry, rot) => ({ t: 'ellipse', a: { cx, cy, rx, ry, transform: rot ? `rotate(${rot} ${cx} ${cy})` : null } });
const P = (d) => ({ t: 'path', a: { d } });
// espelha uma forma no eixo do corpo (x = 50)
const mirror = (s) => {
  if (s.t === 'ellipse') return E(100 - s.a.cx, s.a.cy, s.a.rx, s.a.ry, s.a.transform ? -Number(/rotate\((-?[\d.]+)/.exec(s.a.transform)[1]) : 0);
  return P(s.a.d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${100 - Number(x)} ${y}`));
};
const pair = (...shapes) => [...shapes, ...shapes.map(mirror)];

// Silhueta (igual nas duas vistas)
const BODY = [
  E(50, 15, 9.5, 11.5),
  P('M45 25 L55 25 L56 33 L44 33 Z'),
  P('M33 33 Q50 29 67 33 Q75 35 76 44 L71 46 L66 60 L64 98 Q66 108 66 114 L34 114 Q34 108 36 98 L34 60 L29 46 L24 44 Q25 35 33 33 Z'),
  ...pair(
    P('M24 44 Q21 60 21 78 L28 80 Q30 62 31 48 Z'),
    P('M21 79 Q18 98 19 118 L25 119 Q28 98 28 81 Z'),
    E(21.5, 125, 3.5, 6),
    P('M34 113 Q33 140 37 166 L48 166 Q50 140 50 116 Z'),
    P('M37 167 Q35 188 39 207 L46 207 Q48 188 48 167 Z'),
    P('M38 207 L47 207 L48 214 L35 214 Z'),
  ),
];
const FRONT = {
  neck: pair(P('M45.5 26 L48.5 26 L49 34 L46 34 Z')),
  traps: pair(P('M37 33 L45 30 L46 35 L39 37 Z')),
  shoulders: pair(E(30, 41, 6, 7, 20)),
  chest: pair(P('M37 38 Q44 36 49.5 38 L49.5 53 Q42 56 36 50 Q34 44 37 38 Z')),
  biceps: pair(E(26.5, 60, 3.8, 10, 8)),
  forearms: pair(E(23.5, 97, 3.2, 13, 5)),
  serratus: pair(E(37.5, 59, 2.5, 4.5, 15)),
  abs: [P('M44.5 57 L55.5 57 L55 98 Q50 102 45 98 Z')],
  obliques: pair(E(39.5, 78, 4, 13, -6)),
  hip_flexors: pair(E(43.5, 107, 3, 6, -25)),
  abductors: pair(E(36.5, 119, 2.5, 7, 8)),
  adductors: pair(E(47, 128, 2.8, 12, -6)),
  quads: pair(E(41.5, 138, 5.8, 21, 4)),
  shins: pair(E(41.5, 186, 2.8, 15, 2)),
  cardio: [P('M55 46 q2 -4 5 -1 q3 -3 5 1 q0 4 -5 8 q-5 -4 -5 -8 Z')],
};
const BACK = {
  neck: pair(P('M46 25 L49 25 L49 33 L45.5 33 Z')),
  upper_back: pair(E(45, 51, 3.8, 8)),
  traps: [P('M50 26 L58 32 L67 35 L56 40 L50 62 L44 40 L33 35 L42 32 Z')],
  shoulders: pair(E(30, 41, 6, 7, 20)),
  triceps: pair(E(26, 61, 3.8, 10, 8)),
  forearms: pair(E(23.5, 97, 3.2, 13, 5)),
  lats: pair(P('M35 50 Q41 54 48 70 Q46 84 40 92 Q36 76 34 58 Z')),
  lower_back: pair(E(46.5, 86, 2.8, 13)),
  obliques: pair(E(37, 92, 2.6, 8, -8)),
  abductors: pair(E(37.5, 107, 3.8, 5, 30)),
  glutes: pair(E(43, 118, 7.5, 9)),
  hamstrings: pair(E(42.5, 146, 5.5, 18, 3)),
  adductors: pair(E(47.5, 134, 2, 9, -5)),
  calves: pair(E(41.5, 182, 4.8, 13, 2)),
};
const shape = (s, cls) => el(s.t, { ...s.a, class: cls });

function view(regions, sets, x, label) {
  const g = el('g', { transform: `translate(${x} 0)` });
  BODY.forEach((s) => g.append(shape(s, 'mm-body')));
  for (const [id, shapes] of Object.entries(regions)) {
    const cls = sets.target.has(id) ? 'mm-m mm-t' : sets.secondary.has(id) ? 'mm-m mm-s' : 'mm-m';
    if (id === 'cardio' && cls === 'mm-m') continue;
    shapes.forEach((s) => g.append(shape(s, cls)));
  }
  g.append(el('text', { x: 50, y: 226, 'text-anchor': 'middle', class: 'mm-label' }, document.createTextNode(label)));
  return g;
}

export function muscleMap(map, { size = 'md', legend = true } = {}) {
  if (!map || (!map.target?.length && !map.secondary?.length)) return null;
  const sets = { target: new Set(map.target || []), secondary: new Set(map.secondary || []) };
  const svg = el('svg', { viewBox: '0 0 210 232', class: `mm mm-${size}`, role: 'img', 'aria-label': tr('Mapa dos músculos trabalhados') },
    view(FRONT, sets, 0, tr('Frente')), view(BACK, sets, 110, tr('Costas')));
  const fig = document.createElement('figure');
  fig.className = 'mm-fig';
  fig.append(svg);
  if (legend) {
    const lg = document.createElement('figcaption');
    lg.className = 'mm-legend';
    lg.innerHTML = '<span><i class="mm-dot mm-t"></i></span><span><i class="mm-dot mm-s"></i></span>';
    lg.children[0].append(tr('Principal'));
    if (sets.secondary.size) lg.children[1].append(tr('Auxiliares')); else lg.children[1].remove();
    fig.append(lg);
  }
  return fig;
}
