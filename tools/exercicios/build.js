// Gera server/data/exercicios.json a partir de:
//   fonte-en.json            textos em inglês do ExerciseDB v1 (licença MIT), sem mídias
//   pt/original-321.json     traduções revisadas dos 321 exercícios da primeira versão
//   pt/nomes-*.json          nomes traduzidos (id → nome)
//   pt/frases-*.json         passos traduzidos (sha1 da frase em inglês, 7 caracteres → frase)
//   pilates.json             exercícios de Pilates escritos pela Fision (pt e en)
// Uso: node tools/exercicios/build.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = __dirname;
const OUT = path.join(DIR, '..', '..', 'server', 'data', 'exercicios.json');
const H = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 7);
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const merge = (prefix) => Object.assign({}, ...fs.readdirSync(path.join(DIR, 'pt')).filter((f) => f.startsWith(prefix)).sort().map((f) => readJson(`pt/${f}`)));

const en = readJson('fonte-en.json');
const original = readJson('pt/original-321.json');
const nomes = merge('nomes-');
const frases = merge('frases-');

const REGION = {
  waist: 'Abdômen e core', 'upper legs': 'Quadril e coxa', back: 'Costas e coluna', 'lower legs': 'Perna, tornozelo e pé',
  chest: 'Peitoral', 'upper arms': 'Braço', cardio: 'Condicionamento', shoulders: 'Ombro', 'lower arms': 'Antebraço e punho', neck: 'Pescoço',
};
const EQUIPMENT = {
  'body weight': 'Peso corporal', band: 'Elástico', 'resistance band': 'Elástico', dumbbell: 'Halteres', barbell: 'Barra',
  'olympic barbell': 'Barra', 'ez barbell': 'Barra W', 'trap bar': 'Barra hexagonal', cable: 'Polia', 'leverage machine': 'Aparelho',
  assisted: 'Aparelho', 'sled machine': 'Leg press / hack', 'smith machine': 'Smith', kettlebell: 'Kettlebell', weighted: 'Anilha / carga extra',
  'stability ball': 'Bola suíça', 'medicine ball': 'Medicine ball', 'bosu ball': 'Bosu', roller: 'Rolo', 'wheel roller': 'Roda abdominal',
  rope: 'Corda', 'stationary bike': 'Ergômetro', 'upper body ergometer': 'Ergômetro', 'elliptical machine': 'Ergômetro',
  'skierg machine': 'Ergômetro', 'stepmill machine': 'Ergômetro', hammer: 'Outro', tire: 'Outro',
};
// Nome em português de cada músculo citado no ExerciseDB.
const MUSCLE_PT = {
  calves: 'panturrilhas', soleus: 'sóleo', quads: 'quadríceps', quadriceps: 'quadríceps', abs: 'abdômen', abdominals: 'abdômen',
  'lower abs': 'abdômen inferior', core: 'core', obliques: 'oblíquos', glutes: 'glúteos', spine: 'eretores da coluna', 'lower back': 'lombar',
  back: 'costas', 'upper back': 'parte alta das costas', rhomboids: 'romboides', lats: 'grande dorsal', 'latissimus dorsi': 'grande dorsal',
  traps: 'trapézio', trapezius: 'trapézio', delts: 'deltoides', deltoids: 'deltoides', shoulders: 'ombros', 'rear deltoids': 'deltoide posterior',
  'rotator cuff': 'manguito rotador', pectorals: 'peitoral', chest: 'peitoral', 'upper chest': 'parte superior do peitoral',
  'serratus anterior': 'serrátil anterior', biceps: 'bíceps', brachialis: 'braquial', triceps: 'tríceps', forearms: 'antebraços',
  'wrist flexors': 'flexores do punho', 'wrist extensors': 'extensores do punho', wrists: 'punhos', hands: 'mãos', 'grip muscles': 'músculos da preensão',
  hamstrings: 'posteriores da coxa', 'hip flexors': 'flexores do quadril', abductors: 'abdutores', adductors: 'adutores', 'inner thighs': 'adutores',
  groin: 'virilha', 'ankle stabilizers': 'estabilizadores do tornozelo', ankles: 'tornozelos', feet: 'pés', shins: 'canelas',
  'levator scapulae': 'levantador da escápula', sternocleidomastoid: 'esternocleidomastoideo', 'cardiovascular system': 'sistema cardiorrespiratório',
};
// Regiões do mapa muscular (public/js/musclemap.js).
const MUSCLE_MAP = {
  calves: ['calves'], soleus: ['calves'], quads: ['quads'], quadriceps: ['quads'], abs: ['abs'], abdominals: ['abs'], 'lower abs': ['abs'],
  core: ['abs', 'obliques', 'lower_back'], obliques: ['obliques'], glutes: ['glutes'], spine: ['lower_back'], 'lower back': ['lower_back'],
  back: ['lats', 'upper_back'], 'upper back': ['upper_back'], rhomboids: ['upper_back'], lats: ['lats'], 'latissimus dorsi': ['lats'],
  traps: ['traps'], trapezius: ['traps'], delts: ['shoulders'], deltoids: ['shoulders'], shoulders: ['shoulders'], 'rear deltoids': ['shoulders'],
  'rotator cuff': ['shoulders'], pectorals: ['chest'], chest: ['chest'], 'upper chest': ['chest'], 'serratus anterior': ['serratus'],
  biceps: ['biceps'], brachialis: ['biceps'], triceps: ['triceps'], forearms: ['forearms'], 'wrist flexors': ['forearms'],
  'wrist extensors': ['forearms'], wrists: ['forearms'], hands: ['forearms'], 'grip muscles': ['forearms'], hamstrings: ['hamstrings'],
  'hip flexors': ['hip_flexors'], abductors: ['abductors'], adductors: ['adductors'], 'inner thighs': ['adductors'], groin: ['adductors'],
  'ankle stabilizers': ['shins'], ankles: ['shins'], feet: ['shins'], shins: ['shins'], 'levator scapulae': ['neck'],
  sternocleidomastoid: ['neck'], 'cardiovascular system': ['cardio'],
};
const objectiveOf = (e) => {
  if (e.body_part === 'cardio') return 'Condicionamento';
  if (/stretch|mobility/i.test(e.name)) return 'Alongamento e mobilidade';
  return 'Fortalecimento';
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const uniq = (a) => [...new Set(a)];
const missing = [];
const need = (dict, key, what) => { if (!(key in dict)) missing.push(`${what}: ${key}`); return dict[key]; };

const exercises = [];
for (const [code, e] of Object.entries(en)) {
  const o = original[code];
  const mapTarget = need(MUSCLE_MAP, e.target, 'mapa') || [];
  const mapSecondary = uniq(e.secondary.flatMap((m) => need(MUSCLE_MAP, m, 'mapa') || [])).filter((m) => !mapTarget.includes(m));
  const base = {
    code,
    name: o ? o.name : need(nomes, code, 'nome'),
    region: o ? o.region : need(REGION, e.body_part, 'região'),
    equipment: o ? o.equipment : need(EQUIPMENT, e.equipment, 'equipamento'),
    objective: o ? o.objective : objectiveOf(e),
    target: o ? o.target : need(MUSCLE_PT, e.target, 'músculo'),
    muscles: o ? o.muscles.filter(Boolean) : uniq(e.secondary.map((m) => need(MUSCLE_PT, m, 'músculo'))),
    steps: o ? o.steps : e.steps.map((s) => need(frases, H(s), 'frase')),
    map: { target: mapTarget, secondary: mapSecondary },
    en: { name: cap(e.name), equipment: cap(e.equipment), target: e.target, muscles: e.secondary, steps: e.steps },
    source_name: e.name,
  };
  exercises.push(base);
}
const pilatesFile = path.join(DIR, 'pilates.json');
if (fs.existsSync(pilatesFile)) {
  const APP = { mat: ['Pilates solo', 'Pilates mat'], reformer: ['Pilates Reformer', 'Pilates Reformer'], cadillac: ['Pilates Cadillac', 'Pilates Cadillac'],
    chair: ['Pilates Chair', 'Pilates Chair'], barrel: ['Pilates Barrel', 'Pilates Barrel'] };
  const MAP_NAME = {
    abs: ['abdômen', 'abs'], obliques: ['oblíquos', 'obliques'], lower_back: ['eretores da coluna', 'spinal erectors'], hip_flexors: ['flexores do quadril', 'hip flexors'],
    glutes: ['glúteos', 'glutes'], hamstrings: ['posteriores da coxa', 'hamstrings'], quads: ['quadríceps', 'quadriceps'], adductors: ['adutores', 'adductors'],
    abductors: ['abdutores', 'abductors'], shoulders: ['deltoides', 'deltoids'], chest: ['peitoral', 'pectorals'], triceps: ['tríceps', 'triceps'],
    biceps: ['bíceps', 'biceps'], lats: ['grande dorsal', 'lats'], upper_back: ['parte alta das costas', 'upper back'], traps: ['trapézio', 'traps'],
    serratus: ['serrátil anterior', 'serratus anterior'], calves: ['panturrilhas', 'calves'], shins: ['tibial anterior e tornozelos', 'shins and ankles'],
    forearms: ['antebraços', 'forearms'], neck: ['músculos do pescoço', 'neck muscles'],
  };
  const nm = (ids, i) => ids.map((id) => need(MAP_NAME, id, 'mapa pilates')?.[i]);
  for (const [code, name, nameEn, region, app, target, secondary, steps, stepsEn] of readJson('pilates.json').exercises) {
    if (!APP[app]) missing.push(`aparelho pilates: ${app}`);
    if (steps.length !== stepsEn.length) missing.push(`passos pt/en diferentes: ${code}`);
    exercises.push({
      code, name, region, equipment: APP[app]?.[0], objective: 'Pilates', target: nm(target, 0).join(', '), muscles: nm(secondary, 0), steps,
      map: { target, secondary },
      en: { name: nameEn, equipment: APP[app]?.[1], target: nm(target, 1).join(', '), muscles: nm(secondary, 1), steps: stepsEn },
      source_name: null,
    });
  }
}
if (missing.length) { console.error(`Faltando ${missing.length}:\n${uniq(missing).slice(0, 40).join('\n')}`); process.exit(1); }
const codes = new Set();
for (const e of exercises) { if (codes.has(e.code)) { console.error(`código repetido: ${e.code}`); process.exit(1); } codes.add(e.code); }
exercises.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
const out = {
  source: 'ExerciseDB v1 (AscendAPI) via github.com/hasaneyldrm/exercises-dataset — MIT; textos traduzidos e adaptados pela Fision; Pilates escrito pela Fision. Sem imagens ou animações.',
  exercises,
};
fs.writeFileSync(OUT, `${JSON.stringify(out)}\n`);
const count = (k) => exercises.reduce((c, e) => { c[e[k]] = (c[e[k]] || 0) + 1; return c; }, {});
console.log(`${exercises.length} exercícios → ${path.relative(process.cwd(), OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
console.log('equipamentos', count('equipment'));
console.log('objetivos', count('objective'));
