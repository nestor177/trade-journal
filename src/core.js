// Pure calculations shared by the app and the tests. Moved verbatim from the original app.js;
// simulate() now takes the settings object explicitly instead of reading app state.
const num = v => { if (v === '' || v == null) return null; if (typeof v === 'number') return isFinite(v) ? v : null; const t = String(v).trim().replace(/\s|\u00a0/g, '').replace(',', '.'); return t === '' || isNaN(+t) ? null : +t; };
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const nf = new Intl.NumberFormat('ru-RU', {minimumFractionDigits: 0, maximumFractionDigits: 2});
const nf0 = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 0});
const nf2 = new Intl.NumberFormat('ru-RU', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const money = (v, sign = true) => v == null || !isFinite(v) ? '—' : (Math.round(v * 100) === 0 ? '$0' : (v < 0 ? '−' : (sign && v > 0 ? '+' : '')) + '$' + (Math.abs(v) >= 100 ? nf0 : nf2).format(Math.abs(v)));
const rf = v => v == null || !isFinite(v) ? '—' : (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(v).toFixed(2).replace('.', ',') + 'R';
const pct = v => v == null || !isFinite(v) ? '—' : Math.round(v * 100) + '%';
const parseD = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const minsOf = t => { if (!t || !/^\d{1,2}:\d{2}/.test(t)) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m - 570; };
const BUCKETS = [[-1e9, 0, 'До 9:30'], [0, 5, '9:30–9:35'], [5, 15, '9:35–9:45'], [15, 30, '9:45–10:00'], [30, 60, '10:00–10:30'], [60, 90, '10:30–11:00'], [90, 1e9, 'После 11:00']];
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };

function calc(t) {
  const s = t.dir === 'short' ? -1 : 1;
  const e = num(t.entry), x = num(t.exit), st = num(t.stop), tg = num(t.target), q = num(t.qty) || 0, f = num(t.fees) || 0;
  const hasPx = e > 0 && x > 0 && q > 0;
  const gross = hasPx ? (x - e) * s * q : null;
  const manual = num(t.pnl);
  const pnl = manual != null ? manual : gross != null ? gross - f : 0;
  const rps = e > 0 && st > 0 && st !== e ? Math.abs(e - st) : null;
  const riskUsd = rps && q ? rps * q : null;
  const R = riskUsd ? pnl / riskUsd : null;
  const rr = rps && tg > 0 ? Math.abs(tg - e) / rps : null;
  const mins = minsOf(t.time);
  const hold = t.time2 && t.time ? minsOf(t.time2) - mins : null;
  const mfeP = num(t.mfe);
  const mfeR = rps && mfeP > 0 && e ? (mfeP - e) * s / rps : null;
  const captured = mfeR > 0 && R != null ? Math.max(-1, Math.min(1.5, (R + (f && riskUsd ? f / riskUsd : 0)) / mfeR)) : null;
  const su = t.setups || {};
  const full = !!(su.sweep && su.bos && (su.ob || su.fvg));
  const d = parseD(t.date);
  return {...t, pnl, R, rr, riskUsd, rps, mins, hold, mfeR, captured, full, wd: d.getDay(), mistakes: t.mistakes || [], tags: t.tags || [], shots: t.shots || [], setups: su, valid: manual != null || hasPx};
}
function simulate(a, on, cut, S) {
  const out = [], d = {};
  for (const t of a) {
    if (on.full && !t.full) continue;
    if (on.clean && t.mistakes.length) continue;
    if (on.ga && !['A+', 'A'].includes(t.grade)) continue;
    if (cut != null && t.mins != null && t.mins >= cut) continue;
    const s = d[t.date] ||= {n: 0, net: 0, run: 0, stop: false};
    if (s.stop || (on.max && S.maxTrades > 0 && s.n >= S.maxTrades)) continue;
    out.push(t); s.n++; s.net += t.pnl; s.run = t.pnl < 0 ? s.run + 1 : 0;
    if (on.loss && S.maxLoss > 0 && s.net <= -S.maxLoss) s.stop = true;
    if (on.two && s.run >= 2) s.stop = true;
  }
  return out;
}
function stats(a) {
  const n = a.length, w = a.filter(t => t.pnl > 0), l = a.filter(t => t.pnl < 0);
  const gw = sum(w, t => t.pnl), gl = -sum(l, t => t.pnl), net = gw - gl;
  const Rs = a.filter(t => t.R != null);
  let peak = 0, cum = 0, dd = 0;
  for (const t of a) { cum += t.pnl; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); }
  let st = 0; for (let i = n - 1; i >= 0; i--) { const s = Math.sign(a[i].pnl); if (!s) break; if (!st || Math.sign(st) === s) st += s; else break; }
  return {n, win: n ? w.length / n : null, net, pf: gl ? gw / gl : (gw ? Infinity : null),
    avgW: w.length ? gw / w.length : null, avgL: l.length ? gl / l.length : null,
    avgR: Rs.length ? sum(Rs, t => t.R) / Rs.length : null, sumR: sum(Rs, t => t.R), exp: n ? net / n : null, dd, streak: st};
}
function group(a, keyFn) {
  const m = new Map();
  for (const t of a) for (const k of [].concat(keyFn(t))) { if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(t); }
  return [...m].map(([k, arr]) => ({k, s: stats(arr)}));
}
const bucketOf = t => { if (t.mins == null) return null; const b = BUCKETS.find(([a, z]) => t.mins >= a && t.mins < z); return b ? b[2] : null; };
function parseCsv(text) {
  const delim = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : text.includes('\t') && !text.includes(',') ? '\t' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); if (row.some(x => x.trim())) rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  row.push(cur); if (row.some(x => x.trim())) rows.push(row);
  return rows;
}
function normDate(s) {
  s = String(s || '').trim(); let m;
  if ((m = s.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = s.match(/(\d{1,2})[./](\d{1,2})[./](\d{2,4})/))) { let y = m[3].length === 2 ? '20' + m[3] : m[3]; const a = +m[1], b = +m[2]; const [mo, d] = s.includes('/') ? [a, b] : [b, a]; return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }
  return '';
}
function normTime(s) { const m = String(s || '').match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?/); if (!m) return ''; let h = +m[1]; if (m[3]) { const pm = /p/i.test(m[3]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; } return `${String(h).padStart(2, '0')}:${m[2]}`; }
const pnum = s => { if (s == null) return null; let t = String(s).replace(/[$\s ]/g, ''); if (/^\(.*\)$/.test(t)) t = '-' + t.slice(1, -1); if (/,\d{1,2}$/.test(t) && !/\.\d/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(/,/g, ''); return num(t); };

export {num, sum, money, rf, pct, parseD, ymd, minsOf, BUCKETS, plural, calc, simulate, stats, group, bucketOf, parseCsv, normDate, normTime, pnum};
