/* Backups: building, reading, checking and comparing journal copies. Pure functions, no DOM,
   so every rule here is covered by tests. Nothing in this file writes data: the app shows the
   comparison first and writes only what the user confirmed. */

export const FORMAT = 'tj-backup';
export const SCHEMA = 3; // 1 and 2: the original {v, settings, trades, days[, shots]} files, still accepted

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{1,2}:\d{2}$/;
const NUMS = ['entry', 'stop', 'target', 'exit', 'qty', 'fees', 'mfe', 'pnl'];

export function backupName(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `journal-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.json`;
}

export function makeBackup({settings, trades, days, shots}, now = new Date()) {
  return {
    format: FORMAT, schema: SCHEMA, app: 'Дневник скальпера', createdAt: now.toISOString(),
    counts: {trades: trades.length, days: Object.keys(days).length, shots: shots ? Object.keys(shots).length : 0},
    settings, trades, days, ...(shots ? {shots} : {})
  };
}

/* One trade: keeps every field the app knows, reports why a record cannot be used. */
export function checkTrade(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return 'не запись сделки';
  if (typeof t.id !== 'string' || !t.id || t.id.length > 80 || t.id.includes('/')) return 'нет корректного id';
  if (typeof t.date !== 'string' || !DAY.test(t.date)) return 'неверная дата';
  if (t.time != null && t.time !== '' && !(typeof t.time === 'string' && TIME.test(t.time))) return 'неверное время';
  for (const k of NUMS) if (t[k] != null && t[k] !== '' && !Number.isFinite(+t[k])) return `поле «${k}» не число`;
  for (const k of ['mistakes', 'tags', 'shots']) if (t[k] != null && !Array.isArray(t[k])) return `поле «${k}» не список`;
  return null;
}

export class BackupError extends Error { constructor(msg) { super(msg); this.name = 'BackupError'; } }

/* Reads a file's text. Returns {schema, createdAt, settings, trades, days, shots, skipped, legacy}
   or throws BackupError with a message for the user. */
export function parseBackup(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new BackupError('Файл не читается как JSON: возможно, он повреждён или это не резервная копия.'); }
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new BackupError('Это не резервная копия дневника.');
  const legacy = d.format !== FORMAT;
  if (!legacy && !(Number.isInteger(d.schema) && d.schema >= 1)) throw new BackupError('У копии нет номера версии формата.');
  if (!legacy && d.schema > SCHEMA) throw new BackupError(`Копия сделана более новой версией дневника (формат ${d.schema}). Обнови приложение и попробуй снова.`);
  if (legacy && !(d.v === 1 || d.v === 2 || Array.isArray(d.trades))) throw new BackupError('Это не резервная копия дневника.');
  if (!Array.isArray(d.trades)) throw new BackupError('В файле нет списка сделок.');
  const trades = [], skipped = [], seen = new Set();
  d.trades.forEach((t, i) => {
    const why = checkTrade(t);
    if (why) skipped.push({n: i + 1, why});
    else if (seen.has(t.id)) skipped.push({n: i + 1, why: 'id повторяется внутри файла'});
    else { seen.add(t.id); trades.push(t); }
  });
  const days = {};
  if (d.days && typeof d.days === 'object') for (const [k, v] of Object.entries(d.days)) if (DAY.test(k) && v && typeof v === 'object' && !Array.isArray(v)) days[k] = v;
  const shots = {};
  if (d.shots && typeof d.shots === 'object') for (const [k, v] of Object.entries(d.shots)) if (typeof v === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,/.test(v) && !k.includes('/')) shots[k] = v;
  const settings = d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings) ? d.settings : null;
  return {schema: legacy ? (d.v || 1) : d.schema, legacy, createdAt: typeof d.createdAt === 'string' ? d.createdAt : null, settings, trades, days, shots, skipped};
}

// content of a trade without bookkeeping fields, for "same or different" checks
const body = t => { const {id, createdAt, updatedAt, ...b} = t; return JSON.stringify(b, Object.keys(b).sort()); };
// what makes two records the same fill even when ids differ (a CSV imported twice, a copy of a copy)
const fingerprint = t => [t.date, t.time || '', String(t.ticker || '').toUpperCase(), t.dir || '', +t.entry || 0, +t.exit || 0, +t.qty || 0].join('|');

/* Compares a parsed backup with what the journal holds now. */
export function compareBackup(b, current) {
  const byId = new Map(current.trades.map(t => [t.id, t]));
  const prints = new Map(current.trades.map(t => [fingerprint(t), t]));
  const out = {fresh: [], same: [], conflicts: [], likelyDup: [], days: {fresh: [], conflicts: []}, shots: [], settingsDiffer: false};
  for (const t of b.trades) {
    const have = byId.get(t.id);
    if (have) (body(have) === body(t) ? out.same : out.conflicts).push({incoming: t, existing: have});
    else if (prints.has(fingerprint(t))) out.likelyDup.push({incoming: t, existing: prints.get(fingerprint(t))});
    else out.fresh.push(t);
  }
  for (const [k, v] of Object.entries(b.days)) {
    if (!current.days[k]) out.days.fresh.push(k);
    else if (JSON.stringify(current.days[k]) !== JSON.stringify(v)) out.days.conflicts.push(k);
  }
  for (const id of Object.keys(b.shots)) if (!current.shotIds.has(id)) out.shots.push(id);
  if (b.settings) out.settingsDiffer = JSON.stringify(b.settings) !== JSON.stringify(current.settings);
  return out;
}

/* The write plan for the options the user ticked. Never contains a deletion. */
export function restorePlan(cmp, b, {overwrite = false, dups = false, settings = false} = {}) {
  const trades = [...cmp.fresh, ...(dups ? cmp.likelyDup.map(x => x.incoming) : []), ...(overwrite ? cmp.conflicts.map(x => x.incoming) : [])];
  const days = [...cmp.days.fresh, ...(overwrite ? cmp.days.conflicts : [])];
  return {trades, days, shots: cmp.shots, settings: settings && cmp.settingsDiffer ? b.settings : null,
    replaces: (overwrite ? cmp.conflicts.length + cmp.days.conflicts.length : 0) + (settings && cmp.settingsDiffer ? 1 : 0)};
}

/* Reminder: due when there is something to lose and the last copy is older than the interval. */
export function reminderDue({trades, lastBackup, every, snoozeUntil}, now = Date.now()) {
  if (!every || trades < 5) return false;
  if (snoozeUntil && now < snoozeUntil) return false;
  return !lastBackup || now - lastBackup > every * 864e5;
}
