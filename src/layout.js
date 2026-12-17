/* Screen modes and the Today layout. Purely presentational: it orders, sizes and hides
   sections that are already rendered, so no number in the journal depends on it. */

export const MODES = {
  cinematic: {name: 'Кинематографичный', about: '3D-бык, крупные сцены, всё на месте. Как было.'},
  professional: {name: 'Профессиональный', about: 'Плотно и без 3D: журнал первым, всё остальное компактно.'},
  focus: {name: 'Фокус', about: 'Только сессия: правила, план с чек-листом и журнал дня.'}
};

export const WIDGETS = [
  {id: 'perf', name: 'Результат', about: 'кривая капитала и главные цифры', sizes: true},
  {id: 'disc', name: 'Дисциплина', about: 'план, чек-лист, калькулятор', sizes: true},
  {id: 'ins', name: 'Выводы по цифрам', about: 'внутри «Дисциплины»', child: 'disc'},
  {id: 'jt', name: 'Журнал за сегодня', about: 'сделки текущей сессии'},
  {id: 'an', name: 'Что если?', about: 'твои сделки с соблюдёнными лимитами', sizes: true}
];
const ORDERABLE = WIDGETS.filter(w => !w.child).map(w => w.id);

export const PRESETS = {
  cinematic: {hero: 'full', order: ['perf', 'disc', 'jt', 'an'], size: {}, hidden: {}},
  professional: {hero: 'compact', order: ['jt', 'perf', 'disc', 'an'], size: {perf: 'compact', disc: 'compact', an: 'compact'}, hidden: {}},
  focus: {hero: 'compact', order: ['disc', 'jt', 'perf', 'an'], size: {disc: 'compact', perf: 'compact', an: 'compact'}, hidden: {perf: true, an: true, ins: true}}
};

const KEY = 'tj-layout-v1';
const clone = o => JSON.parse(JSON.stringify(o));

/* Whatever is stored, the result is a complete, valid layout: unknown ids dropped,
   missing ones appended, bad values replaced with the preset's. */
export function sanitize(mode, l) {
  const base = PRESETS[mode];
  if (!l || typeof l !== 'object') return clone(base);
  const order = (Array.isArray(l.order) ? l.order : []).filter((id, i, a) => ORDERABLE.includes(id) && a.indexOf(id) === i);
  for (const id of base.order) if (!order.includes(id)) order.push(id);
  const size = {}, hidden = {};
  for (const w of WIDGETS) {
    const s = l.size?.[w.id] ?? base.size[w.id];
    if (w.sizes && (s === 'compact' || s === 'full')) size[w.id] = s;
    const h = l.hidden?.[w.id] ?? base.hidden[w.id];
    if (h === true) hidden[w.id] = true;
  }
  return {hero: l.hero === 'compact' || l.hero === 'full' ? l.hero : base.hero, order, size, hidden};
}

export function load(storage = globalThis.localStorage) {
  let raw = null;
  try { raw = JSON.parse(storage.getItem(KEY)); } catch {}
  const mode = MODES[raw?.mode] ? raw.mode : 'cinematic';
  const layouts = {};
  for (const m of Object.keys(MODES)) layouts[m] = sanitize(m, raw?.layouts?.[m]);
  return {mode, layouts};
}
export function save(state, storage = globalThis.localStorage) {
  try { storage.setItem(KEY, JSON.stringify(state)); } catch {}
}
export function isDefault(mode, l) { return JSON.stringify(sanitize(mode, l)) === JSON.stringify(sanitize(mode, PRESETS[mode])); }
export function move(l, id, by) {
  const o = [...l.order], i = o.indexOf(id), j = i + by;
  if (i < 0 || j < 0 || j >= o.length) return l;
  [o[i], o[j]] = [o[j], o[i]];
  return {...l, order: o};
}
export const presetFor = mode => clone(PRESETS[mode]);
