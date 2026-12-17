import {num, sum, money, rf, pct, parseD, ymd, minsOf, BUCKETS, plural, calc, simulate, stats, group, bucketOf, parseCsv, normDate, normTime, pnum} from './core.js';
import {localDB, shotStore, blobToDataUrl, dataUrlToBlob, ai, aiConfigured, aiEndpoint} from './store.js';
import {initCoach, hasConsent} from './coach.js';
import {initPWA} from './pwa.js';
import {initLayout, currentMode} from './layout-ui.js';
import {makeBackup, parseBackup, compareBackup, restorePlan, reminderDue, backupName, BackupError} from './backup.js';
/* ============ helpers ============ */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cls = v => v > 0 ? 'win' : v < 0 ? 'loss' : '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MONTHS = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
const MON_G = ['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
const WD = ['вс','пн','вт','ср','чт','пт','сб'];
const WDL = ['Воскресенье','Понедельник','Вторник','Среда','Четверг','Пятница','Суббота'];
const dLabel = s => { const d = parseD(s); return `${d.getDate()} ${MON_G[d.getMonth()]}, ${WD[d.getDay()]}`; };
function nyNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date()).map(x => [x.type, x.value]));
  return {date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`};
}

const SETUPS = [['sweep', 'Sweep ликвидности'], ['bos', 'BOS'], ['ob', 'OB'], ['fvg', 'FVG'], ['eq', 'EQ 50%']];
const SHORT = {sweep: 'SW', bos: 'BOS', ob: 'OB', fvg: 'FVG', eq: 'EQ'};
const GRADES = ['A+', 'A', 'B', 'C'];
const EMOS = ['Спокоен', 'Уверен', 'Скука', 'Тревога', 'Жадность', 'Страх', 'Злость', 'Усталость'];
const DEF_MISTAKES = ['Ранний вход', 'Вход без BOS', 'FOMO / погоня', 'Передвинул стоп', 'Рано закрыл', 'Пересидел убыток', 'Овертрейдинг', 'Размер больше нормы', 'Месть рынку', 'Вне плана'];
const DEF_CHECK = ['*Снята ликвидность (sweep)', '*Есть слом структуры (BOS) после снятия', '*Вход от OB или FVG', 'Цена в зоне EQ / дисконт-премиум', '*Стоп за экстремумом, риск посчитан', 'Нет новостей в ближайшие 5 минут', '*Я спокоен, не отыгрываюсь'];
const DEF = {account: 25000, riskPct: 0.5, maxLoss: 300, maxTrades: 4, fees: 1, goal: 0, mistakes: DEF_MISTAKES, check: DEF_CHECK};
// NYSE: full holidays and 13:00 early closes
const HOLIDAYS = {'2026-01-01': 'Новый год', '2026-01-19': 'День Мартина Лютера Кинга', '2026-02-16': 'День президентов', '2026-04-03': 'Страстная пятница', '2026-05-25': 'День памяти', '2026-06-19': 'Джунтин', '2026-07-03': 'День независимости', '2026-09-07': 'День труда', '2026-11-26': 'День благодарения', '2026-12-25': 'Рождество',
  '2027-01-01': 'Новый год', '2027-01-18': 'День Мартина Лютера Кинга', '2027-02-15': 'День президентов', '2027-03-26': 'Страстная пятница', '2027-05-31': 'День памяти', '2027-06-18': 'Джунтин', '2027-07-05': 'День независимости', '2027-09-06': 'День труда', '2027-11-25': 'День благодарения', '2027-12-24': 'Рождество'};
const EARLY = {'2026-11-27': 1, '2026-12-24': 1, '2027-11-26': 1};

/* ============ state ============ */
let S = {...DEF}, profileLoaded = false;
let raw = [], T = [], days = {}, loaded = false;
let db = null, assets = null, sample = null, downloads = null, uid = null;
let profileRef, tradesCol, daysCol;
let eqMode = 'usd', view = 'today', cal = (() => { const d = parseD(nyNow().date); return {y: d.getFullYear(), m: d.getMonth()}; })(), selDay = null;

const shotUrl = id => shotStore.urls[id] || '';

/* ============ derived ============ */
function rebuild() {
  T = raw.map(calc).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  // which of the trader's own risk rules each trade broke, replayed day by day
  const d = {};
  for (const t of T) {
    const s = d[t.date] ||= {n: 0, net: 0, run: 0, end: null}, f = [];
    if (S.maxTrades > 0 && s.n >= S.maxTrades) f.push('Сверх лимита сделок');
    if (S.maxLoss > 0 && s.net <= -S.maxLoss) f.push('После дневного стопа');
    if (s.run >= 2 && t.mins != null && s.end != null && t.mins - s.end < 15) f.push('Без паузы после 2 убытков');
    t.breaks = f;
    s.n++; s.net += t.pnl; s.run = t.pnl < 0 ? s.run + 1 : 0;
    const e = t.time2 ? minsOf(t.time2) : t.mins; if (e != null) s.end = e;
  }
}
const weekStart = ds => { const d = parseD(ds); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return ymd(d); };
const addDays = (ds, n) => { const d = parseD(ds); d.setDate(d.getDate() + n); return ymd(d); };
function inPeriod(t, p) {
  if (!p || p === 'all') return true;
  const today = parseD(nyNow().date);
  if (p === 'month') return t.date.slice(0, 7) === ymd(today).slice(0, 7);
  const from = new Date(today); from.setDate(from.getDate() - (+p - 1));
  return t.date >= ymd(from);
}

/* ============ status, toast ============ */
const setSync = s => { $('#sync').textContent = s; };
let toastT;
function toast(msg, action, fn) {
  const el = $('#toast'); el.textContent = ''; const sp = document.createElement('span'); sp.textContent = msg; el.append(sp);
  if (action) { const b = document.createElement('button'); b.textContent = action; b.onclick = () => { el.hidden = true; fn(); }; el.append(b); }
  el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, action ? 7000 : 3000);
}
function dbErr(e) {
  console.error(e);
  const c = e?.code;
  toast(c === 'quota_exceeded' ? 'Хранилище заполнено: удали старые сделки или демо-данные.' : c === 'resource_exhausted' ? 'Слишком часто. Подожди пару секунд и повтори.' : 'Не получилось сохранить. Проверь интернет и повтори.');
}

/* ============ routing ============ */
const enterAnim = {};
function moveInd() {
  for (const [nav, ind] of [['#tabs', '#tabInd'], ['#dock', '#dockInd']]) {
    const a = $(nav + ' a.on'), i = $(ind); if (!i) continue;
    if (!a || !a.offsetWidth) { i.style.opacity = 0; continue; }
    i.style.opacity = 1; i.style.width = a.offsetWidth + 'px'; i.style.height = a.offsetHeight + 'px'; i.style.transform = `translate(${a.offsetLeft}px,${a.offsetTop}px)`;
  }
}
addEventListener('resize', moveInd);
function staggerIn(box, sel) { if (reduceMotion) return; box.querySelectorAll(sel).forEach((el, i) => el.style.setProperty('--i', Math.min(i, 16))); box.classList.add('stagger'); clearTimeout(box._st); box._st = setTimeout(() => box.classList.remove('stagger'), 1600); }
const VIEWS = ['today', 'journal', 'stats', 'calendar', 'coach', 'prefs'];
function route() {
  // app shortcut «Записать сделку»: open the form over Today and leave a clean address behind
  if (location.hash === '#new') { history.replaceState(null, '', '#today'); setTimeout(() => openForm(), 60); }
  const h = location.hash.slice(1), prev = view; view = VIEWS.includes(h) ? h : 'today';
  if (prev !== view && booted) scrollTo({top: 0, behavior: 'instant'});
  for (const v of VIEWS) $('#v-' + v).hidden = v !== view;
  $$('#tabs a, #dock a, .mprefs').forEach(a => { const on = a.getAttribute('href') === '#' + view; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  moveInd(); enterAnim[view] = true;
  render();
  booted = true;
  if (!reduceMotion && !vtNav) $('#v-' + view).animate([{opacity: 0, transform: 'translateY(10px)'}, {opacity: 1, transform: 'none'}], {duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)'});
  dispatchEvent(new Event('tj-view'));
}
let booted = false, vtNav = false;
addEventListener('hashchange', () => {
  flushDay?.();
  if (document.startViewTransition && !reduceMotion) { vtNav = true; document.startViewTransition(route).finished.finally(() => { vtNav = false; }); }
  else route();
});
// the floating bar firms up once the page moves under it
const topEl = $('#top'); let topOn = false;
addEventListener('scroll', () => { const on = scrollY > 8; if (on !== topOn) { topOn = on; topEl.classList.toggle('scrolled', on); } }, {passive: true});
addEventListener('pagehide', () => flushDay?.());

/* ============ render ============ */
function render() {
  renderHeader();
  const nd = raw.filter(t => t.demo).length, db = $('#demoBar');
  db.hidden = !nd || view === 'stats' || view === 'prefs';
  if (nd) db.innerHTML = `<b>Демо-данные.</b> В дневнике ${nd} ${plural(nd, 'вымышленная сделка', 'вымышленные сделки', 'вымышленных сделок')}: цифры, окна и выводы считаются и по ним. <a href="#prefs">Удалить в настройках</a>`;
  if (view === 'today') renderToday();
  if (view === 'journal') renderJournal();
  if (view === 'stats') renderStats();
  if (view === 'calendar') renderCal();
  if (view === 'prefs') renderPrefs(); else renderBackup();
  if (view === 'coach') coachSubs.forEach(f => f());
}
function todayTrades() { const d = nyNow().date; return T.filter(t => t.date === d); }

function renderHeader() {
  const tt = todayTrades(), s = stats(tt);
  $('#todayMini').innerHTML = loaded ? `Сегодня<b class="${cls(s.net)}">${money(s.net)}</b>` : '';
  const b = $('#banner'); b.hidden = true; b.className = 'banner';
  if (!loaded) return;
  if (S.maxLoss > 0 && s.net <= -S.maxLoss) { b.hidden = false; b.textContent = `Дневной лимит убытка достигнут (${money(s.net)}). Правило: на сегодня стоп. Закрой терминал и запиши выводы.`; }
  else if (S.maxTrades > 0 && tt.length >= S.maxTrades) { b.hidden = false; b.classList.add('warn'); b.textContent = `Сделано ${tt.length} из ${S.maxTrades} сделок на день. Лимит исчерпан — дальше только наблюдение.`; }
  else if (s.streak <= -2 && tt.length >= 2) { const last2 = tt.slice(-2); if (last2.every(t => t.pnl < 0)) { b.hidden = false; b.classList.add('warn'); b.textContent = 'Два убытка подряд. Сделай паузу 15 минут перед следующим входом — после серии убытков чаще всего случается месть рынку.'; } }
}

function kpiHtml(s) {
  const k = [['Чистый P&L', money(s.net), cls(s.net)], ['Сделок', s.n, ''], ['Винрейт', pct(s.win), ''], ['Средний R', rf(s.avgR), cls(s.avgR)],
    ['Profit factor', s.pf == null ? '—' : s.pf === Infinity ? '∞' : s.pf.toFixed(2).replace('.', ','), s.pf == null ? '' : s.pf >= 1 ? 'win' : 'loss'],
    ['Ожидание / сделка', money(s.exp), cls(s.exp)], ['Ср. прибыль / убыток', s.avgW == null && s.avgL == null ? '—' : `${s.avgW != null ? money(s.avgW, false) : '—'} / ${s.avgL != null ? money(s.avgL, false) : '—'}`, ''], ['Макс. просадка', s.dd ? money(-s.dd) : '$0', s.dd ? 'loss' : '']];
  return k.map(([a, b, c]) => `<div class="kpi"><span>${a}</span><b class="${c}">${b}</b></div>`).join('');
}

const IC = {
  loss: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/></svg>',
  trades: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/></svg>',
  goal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
  good: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>',
  bad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M12 7v6M12 16.5v.5"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  quote: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M6 20c0-6 3-10 8-12l1 2c-3 1.5-4.5 4-4.5 6.5H14V26H6zm12 0c0-6 3-10 8-12l1 2c-3 1.5-4.5 4-4.5 6.5H26V26h-8z"/></svg>'};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const tokens = new WeakMap();
function countUp(el, to, fmt) {
  const from = el.dataset.v == null ? to * .6 : +el.dataset.v; el.dataset.v = to;
  if (reduceMotion || from === to || !isFinite(to)) { el.textContent = fmt(to); return; }
  const tk = {}; tokens.set(el, tk); const t0 = performance.now(), d = 1000;
  const step = now => { if (tokens.get(el) !== tk) return; const k = Math.min(1, (now - t0) / d), e = 1 - (1 - k) ** 3; el.textContent = fmt(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function setRules(rows) {
  const box = $('#rules'), sig = rows.map(r => r.k).join();
  if (box.dataset.sig !== sig) { box.dataset.sig = sig; box.innerHTML = rows.map(r => `<div class="rule" data-k="${r.k}">${IC[r.k]}<span class="lb"></span><div class="rv2"><div class="rt"><span class="val"></span><span class="pc"></span></div><div class="track"><div class="fill"></div></div></div></div>`).join(''); }
  for (const r of rows) {
    const el = box.querySelector(`[data-k="${r.k}"]`); el.className = 'rule ' + r.cls;
    el.querySelector('.lb').textContent = r.label; el.querySelector('.val').textContent = r.val; el.querySelector('.pc').textContent = Math.round(r.used * 100) + '%';
    const f = el.querySelector('.fill'); requestAnimationFrame(() => requestAnimationFrame(() => { f.style.width = Math.min(100, r.used * 100) + '%'; }));
  }
}
const skel = w => `<span class="sk" style="width:${w}"></span>`;
/* first run: optional, skippable, restartable; steps tick from the journal's real state */
function renderOnboarding() {
  const st = localStorage.getItem('tj-onb'), real = raw.filter(t => !t.demo).length;
  const show = loaded && st !== 'skipped' && st !== 'done' && (st === 'again' || !real);
  $('#onb').hidden = !show; if (!show) return;
  const done = {risk: localStorage.getItem('tj-onb-risk') === '1', demo: raw.some(t => t.demo) || localStorage.getItem('tj-onb-demo') === '1', first: real > 0};
  for (const li of document.querySelectorAll('#onb li')) li.classList.toggle('done', !!done[li.dataset.s]);
  $('#onbDemo').disabled = done.demo; $('#onbDemo').textContent = done.demo ? 'Демо добавлены' : 'Добавить демо-сделки';
  if (done.risk && done.first) localStorage.setItem('tj-onb', 'done');
}
$('#onbSkip').onclick = () => { localStorage.setItem('tj-onb', 'skipped'); $('#onb').hidden = true; toast('Знакомство скрыто. Вернуть можно в настройках.'); };
$('#onbDemo').onclick = async () => { localStorage.setItem('tj-onb-demo', '1'); await addDemo(); renderOnboarding(); };
$('#onbFirst').onclick = () => openForm();
$('#onbAgain').onclick = () => { localStorage.setItem('tj-onb', 'again'); location.hash = '#today'; schedule(); toast('Знакомство снова на экране «Сегодня»'); };
function renderToday() {
  renderOnboarding();
  const nn = nyNow(), tt = todayTrades(), s = stats(tt);
  const pe = $('#tdPnl');
  if (!loaded) pe.innerHTML = skel('3.2ch'); else { pe.className = 'big ' + cls(s.net); countUp(pe, Math.round(s.net * 100) / 100, money); }
  $('#tdSub').innerHTML = !loaded ? skel('14em') : tt.length ? `${tt.length} ${plural(tt.length, 'сделка', 'сделки', 'сделок')} · <span class="${cls(s.sumR)}">${rf(s.sumR)}</span> · винрейт <span class="win">${pct(s.win)}</span>` : 'Сделок сегодня пока нет';
  // rules
  const lossUsed = S.maxLoss > 0 ? Math.max(0, -s.net) / S.maxLoss : 0, trUsed = S.maxTrades > 0 ? tt.length / S.maxTrades : 0, lvl = u => u >= 1 ? 'bad' : u >= .6 ? 'mid' : '';
  const rows = [{k: 'loss', label: 'Дневной лимит убытка', val: `${money(Math.max(0, -s.net), false)} / ${money(S.maxLoss, false)}`, used: lossUsed, cls: lvl(lossUsed)},
    {k: 'trades', label: 'Сделок за день', val: `${tt.length} / ${S.maxTrades}`, used: trUsed, cls: lvl(trUsed)}];
  if (S.goal > 0) { const mn = sum(T.filter(t => t.date.slice(0, 7) === nn.date.slice(0, 7)), t => t.pnl), g = Math.max(0, mn) / S.goal; rows.push({k: 'goal', label: 'Цель месяца', val: `${money(mn)} / ${money(S.goal, false)}`, used: g, cls: 'goal' + (g >= 1 ? ' done' : '')}); }
  setRules(rows);
  renderPlan();
  // this week vs last week
  const ws = weekStart(nn.date), pws = addDays(ws, -7), tw = stats(T.filter(t => t.date >= ws)), lw = stats(T.filter(t => t.date >= pws && t.date < ws));
  $('#tdWeek').innerHTML = !loaded ? skel('8em') : `<span>Эта неделя: <b class="${cls(tw.net)}">${money(tw.net)}</b></span><span>${tw.n} ${plural(tw.n, 'сделка', 'сделки', 'сделок')}${tw.n ? ` · винрейт ${pct(tw.win)}` : ''}</span><span>Прошлая: <b class="${cls(lw.net)}">${money(lw.net)}</b></span>`;
  const last30 = T.filter(t => inPeriod(t, '30')), ok = last30.filter(t => t.full && !t.mistakes.length && !t.breaks.length);
  const disc = last30.length ? ok.length / last30.length : null;
  let cleanDays = 0; { const bad = new Set(T.filter(t => t.mistakes.length || t.breaks.length).map(t => t.date)); for (const d of [...new Set(T.map(t => t.date))].reverse()) { if (bad.has(d)) break; cleanDays++; } }
  $('#kpis').innerHTML = !loaded ? Array(8).fill(`<div class="kpi"><span>${skel('6em')}</span><b>${skel('4ch')}</b></div>`).join('') : kpiHtml(stats(T)) + `<div class="kpi" title="Доля сделок за 30 дней с полной схемой, без ошибок и без нарушений лимитов"><span>Чистые сделки, 30 дней</span><b class="${disc == null ? '' : disc >= .7 ? 'win' : 'loss'}">${pct(disc)}</b></div><div class="kpi"><span>Дней подряд без ошибок</span><b>${cleanDays}</b></div>`;
  drawEq();
  tickClock();
  renderInsights();
  renderCheck();
  // today's journal
  $('#jtSum').innerHTML = tt.length ? `${tt.length} ${plural(tt.length, 'сделка', 'сделки', 'сделок')} · <b class="${cls(s.net)}">${money(s.net)}</b> · ${rf(s.sumR)} · винрейт ${pct(s.win)}` : '';
  $('#jtList').innerHTML = !loaded ? '<p class="empty">Загружаю сделки…</p>' : tt.length ? tt.map(rowHtml).join('') : `<div class="empty"><svg class="markmono" viewBox="0 0 64 64" aria-hidden="true"><use href="#mark-mono"/></svg><b>Сегодня сделок пока нет</b>Запиши первую после входа — это 20 секунд.${T.length ? '' : '<div class="btns"><button data-act="demo">Посмотреть на демо-данных</button></div>'}</div>`;
  bindEmpty();
  // what-if teaser over all trades
  const box = $('#teaseBox'), few = T.length < 5;
  $('#teaseEq').hidden = few; box.parentElement.querySelector('.legend').hidden = few;
  if (few) { box.className = 'tease'; box.innerHTML = '<span>Когда наберётся хотя бы 5 сделок, здесь будет видно, сколько тебе стоят нарушения правил.</span>'; $('#teaseEq').innerHTML = ''; }
  else {
    const sim = simulate(T, {max: true, loss: true, two: true}, null, S), A = stats(T), B = stats(sim), dn = B.net - A.net, inSim = new Set(sim);
    box.className = 'tease' + (dn < 0 ? ' neg' : '');
    box.innerHTML = `<div>${dn > 0 ? 'С этими правилами ты заработал бы' : dn < 0 ? 'Эти правила стоили бы тебе' : 'Результат не изменился бы'}${dn ? `<b class="${dn > 0 ? 'win' : 'loss'}">${dn > 0 ? '+' : '−'}${money(Math.abs(dn), false)}${dn > 0 ? ' больше' : ''}</b>` : ''}<span class="sub">Факт ${money(A.net)} · с правилами ${money(B.net)} · пропущено ${T.length - sim.length} ${plural(T.length - sim.length, 'сделка', 'сделки', 'сделок')}</span></div>`;
    let c1 = 0, c2 = 0; const v1 = [0], v2 = [0]; for (const t of T) { c1 += t.pnl; if (inSim.has(t)) c2 += t.pnl; v1.push(c1); v2.push(c2); }
    lines($('#teaseEq'), [{v: v1, col: 'var(--mute)', w: 2, dash: '5 4'}, {v: v2, col: 'var(--win)'}], {x0: dLabel(T[0].date), x1: dLabel(T[T.length - 1].date)});
  }
}

let eqData = null, eqShown = false;
function renderEqSide() {
  const el = $('#eqSide');
  if (!loaded) { el.innerHTML = skel('10em') + skel('6ch'); return; }
  if (!T.length) { el.innerHTML = '<p class="sub">Здесь будет итог за весь период.</p>'; return; }
  const s = stats(T), nd = new Set(T.map(t => t.date)).size;
  el.innerHTML = `<p class="sub">Период: ${dLabel(T[0].date).split(',')[0]} – ${dLabel(T[T.length - 1].date).split(',')[0]} (${nd} ${plural(nd, 'торговый день', 'торговых дня', 'торговых дней')})</p><p class="bg ${cls(s.net)}"><span id="eqNet">${money(s.net)}</span><small class="${cls(s.sumR)}">${rf(s.sumR)}</small></p><p class="sub">Винрейт ${pct(s.win)} · ${s.n} ${plural(s.n, 'сделка', 'сделки', 'сделок')}</p>`;
}
function drawEq() {
  const svg = $('#eq'); if (!svg || svg.closest('[hidden]')) return;
  const w = svg.clientWidth || 600, h = svg.clientHeight || 260, pad = {l: 66, r: 12, t: 14, b: 26};
  $('#eqTitle').textContent = eqMode === 'r' ? 'Кривая в R' : 'Кривая капитала';
  renderEqSide();
  const arr = eqMode === 'r' ? T.filter(t => t.R != null) : T;
  if (!loaded) { svg.innerHTML = ''; return; }
  if (arr.length < 2) { eqData = null; svg.innerHTML = `<text x="${w / 2}" y="${h / 2}" text-anchor="middle">Кривая появится после 2 сделок</text>`; return; }
  let c = 0; const v = [0, ...arr.map(t => (c += eqMode === 'r' ? t.R : t.pnl))];
  const mn = Math.min(0, ...v), mx = Math.max(0, ...v), rg = mx - mn || 1;
  const X = i => pad.l + i / (v.length - 1) * (w - pad.l - pad.r), Y = y => pad.t + (mx - y) / rg * (h - pad.t - pad.b);
  const fmt = y => eqMode === 'r' ? rf(y) : money(y);
  const line = v.map((y, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(y).toFixed(1)}`).join('');
  const last = v[v.length - 1], col = last >= 0 ? 'var(--win)' : 'var(--loss)';
  let peak = -Infinity, ddPath = '';
  v.forEach((y, i) => { peak = Math.max(peak, y); ddPath += `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(peak).toFixed(1)}`; });
  for (let i = v.length - 1; i >= 0; i--) ddPath += `L${X(i).toFixed(1)},${Y(v[i]).toFixed(1)}`;
  const ticks = [0, 1, 2, 3].map(i => mn + rg * i / 3);
  const xl = [0, Math.floor(arr.length / 3), Math.floor(arr.length * 2 / 3), arr.length - 1];
  const anim = !eqShown && !reduceMotion; eqShown = true;
  svg.innerHTML = `<defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".30"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient>
      <clipPath id="eqc"><rect x="0" y="0" height="${h}" width="${anim ? 0 : w}">${anim ? `<animate attributeName="width" from="0" to="${w}" dur="1.8s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".2 .8 .2 1"/>` : ''}</rect></clipPath></defs>
    ${ticks.map(y => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${Y(y)}" y2="${Y(y)}" stroke="var(--line)"/><text x="${pad.l - 10}" y="${Y(y) + 4}" text-anchor="end">${fmt(y)}</text>`).join('')}
    <line x1="${pad.l}" x2="${w - pad.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--mute)" stroke-dasharray="3 4" opacity=".5"/>
    <g clip-path="url(#eqc)">
      <path d="${ddPath}Z" fill="var(--loss)" opacity=".22"/>
      <path d="${line}L${X(v.length - 1)},${Y(mn)}L${X(0)},${Y(mn)}Z" fill="url(#eqg)"/>
      <path d="${line}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(v.length - 1)}" cy="${Y(last)}" r="5" fill="${col}"/><circle cx="${X(v.length - 1)}" cy="${Y(last)}" r="11" fill="${col}" opacity=".18"/>
    </g>
    ${xl.map((k, i) => `<text x="${X(k + 1)}" y="${h - 4}" text-anchor="${i === 0 ? 'start' : i === 3 ? 'end' : 'middle'}">${dLabel(arr[k].date).split(',')[0]}</text>`).join('')}
    <g id="eqX" opacity="0"><line y1="${pad.t}" y2="${h - pad.b}" stroke="var(--mute)" stroke-dasharray="2 3"/><circle r="5" fill="var(--bg2)" stroke="${col}" stroke-width="2.5"/></g>`;
  eqData = {arr, v, X, Y, fmt, w, h, pad};
}
new ResizeObserver(() => { eqShown = true; drawEq(); }).observe($('#eq'));
$('#eqMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.dataset.m === eqMode) return; eqMode = b.dataset.m; $$('#eqMode button').forEach(x => x.classList.toggle('on', x === b)); drawEq(); if (!reduceMotion) $('#eq').animate([{opacity: .15, transform: 'translateY(6px)'}, {opacity: 1, transform: 'none'}], {duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)'}); });
$('#eq').addEventListener('pointermove', e => {
  if (!eqData) return;
  const {arr, v, X, Y, fmt, w, pad} = eqData, r = $('#eq').getBoundingClientRect(), x = e.clientX - r.left;
  const i = Math.max(1, Math.min(v.length - 1, Math.round((x - pad.l) / (w - pad.l - pad.r) * (v.length - 1))));
  const t = arr[i - 1], g = $('#eqX'); g.setAttribute('opacity', 1);
  g.querySelector('line').setAttribute('x1', X(i)); g.querySelector('line').setAttribute('x2', X(i));
  g.querySelector('circle').setAttribute('cx', X(i)); g.querySelector('circle').setAttribute('cy', Y(v[i]));
  const tip = $('#eqTip'); tip.hidden = false; tip.style.left = Math.max(80, Math.min(r.width - 80, X(i))) + 'px'; tip.style.top = Y(v[i]) + 'px';
  tip.innerHTML = `${dLabel(t.date)} ${esc(t.time || '')} · <b>${esc(t.ticker || '')}</b><br>Сделка <b class="${cls(t.pnl)}">${eqMode === 'r' ? rf(t.R) : money(t.pnl)}</b> · итог <b>${fmt(v[i])}</b>`;
});
$('#eq').addEventListener('pointerleave', () => { $('#eqTip').hidden = true; $('#eqX')?.setAttribute('opacity', 0); });

/* insights: plain-language findings from the user's own numbers */
function insights(a) {
  const out = [], all = stats(a);
  if (a.length < 5) return [['', 'Запиши хотя бы 5 сделок — и здесь появятся выводы: лучшее время входа, какие ошибки стоят дороже всего и работает ли полная схема.']];
  const ex = s => s.exp;
  // full vs partial schema
  const full = a.filter(t => t.full), part = a.filter(t => !t.full);
  if (full.length >= 3 && part.length >= 3) {
    const f = stats(full), p = stats(part);
    out.push([f.exp > p.exp ? 'good' : 'bad', `Полная схема (Sweep → BOS → OB/FVG): <b>${pct(f.win)}</b> прибыльных, ${money(f.exp)} на сделку. Без неё: ${pct(p.win)} и ${money(p.exp)}. ${f.exp <= p.exp ? 'Неполные входы пока не хуже — проверь, корректно ли размечаешь схему.' : p.net < 0 ? 'Входы без полной схемы обошлись тебе в ' + money(p.net) + '.' : 'Неполные входы тоже в плюсе, но каждый в среднем приносит на ' + money(f.exp - p.exp, false) + ' меньше.'}`]);
  }
  // own risk rules broken
  const br = a.filter(t => t.breaks?.length);
  if (br.length) { const s = stats(br), kinds = group(br, t => t.breaks).sort((x, y) => y.s.n - x.s.n).map(g => `${g.k.toLowerCase()} — ${g.s.n}`).join(', '); out.push([s.net < 0 ? 'bad' : '', `Сделок с нарушением твоих правил риска: <b>${br.length}</b> (${kinds}). Итог по ним ${money(s.net)}. ${s.net < 0 ? `Если бы ты соблюдал лимиты, итог был бы <b>${money(all.net - s.net)}</b> вместо ${money(all.net)}.` : 'Пока они не стоили денег, но это везение, а не система.'}`]); }
  // time buckets
  const tb = group(a, bucketOf).filter(g => g.s.n >= 3).sort((x, y) => ex(y.s) - ex(x.s));
  if (tb.length >= 2) {
    const b = tb[0], w = tb[tb.length - 1];
    out.push(['good', `Лучшее окно: <b>${b.k}</b> — ${money(b.s.exp)} в среднем за сделку (${b.s.n} ${plural(b.s.n, 'сделка', 'сделки', 'сделок')}, винрейт ${pct(b.s.win)}).`]);
    if (w.s.exp < 0) out.push(['bad', `Худшее окно: <b>${w.k}</b> — ${money(w.s.net)} за ${w.s.n} ${plural(w.s.n, 'сделку', 'сделки', 'сделок')}. Подумай, не прекращать ли торговлю в это время.`]);
  }
  // mistakes
  const mg = group(a.filter(t => t.mistakes.length), t => t.mistakes).sort((x, y) => x.s.net - y.s.net);
  if (mg.length) {
    const m = mg[0];
    if (m.s.net < 0) out.push(['bad', `Самая дорогая ошибка за всё время — <b>«${esc(m.k)}»</b>: ${money(m.s.net)} за ${m.s.n} ${plural(m.s.n, 'сделку', 'сделки', 'сделок')}.`]);
    const clean = stats(a.filter(t => !t.mistakes.length)), dirty = stats(a.filter(t => t.mistakes.length));
    if (clean.n >= 3 && dirty.n >= 3) out.push([clean.exp > dirty.exp && dirty.net < 0 ? 'good' : '', `Сделки без ошибок: ${money(clean.exp)} в среднем, с ошибками: ${money(dirty.exp)}.${dirty.net < 0 ? ` Если бы ты пропустил все сделки с ошибками, итог был бы <b>${money(clean.net)}</b> вместо ${money(all.net)}.` : clean.exp > dirty.exp ? ' Ошибочные сделки пока в плюсе, но заметно слабее — это везение, а не система.' : ''}`]);
  }
  // tilt: trades taken after 2+ losses in a row on the same day
  const after = []; let run = 0, day = '';
  for (const t of a) { if (t.date !== day) { day = t.date; run = 0; } if (run >= 2) after.push(t); run = t.pnl < 0 ? run + 1 : 0; }
  if (after.length >= 3) { const s = stats(after); out.push([s.exp < 0 ? 'bad' : 'good', `После двух убытков подряд ты сделал ${after.length} ${plural(after.length, 'сделку', 'сделки', 'сделок')}: итог ${money(s.net)}, винрейт ${pct(s.win)}. ${s.exp < 0 ? 'Это тильт — правило «2 стопа = пауза» сэкономило бы деньги.' : 'Держишь удар — отлично.'}`]); }
  // direction
  const L = stats(a.filter(t => t.dir === 'long')), Sh = stats(a.filter(t => t.dir === 'short'));
  if (L.n >= 3 && Sh.n >= 3 && Math.abs(L.exp - Sh.exp) > Math.abs(all.exp) * .5) out.push(['', `Long: ${money(L.net)} (${pct(L.win)}), Short: ${money(Sh.net)} (${pct(Sh.win)}). ${L.exp > Sh.exp ? 'Лонги' : 'Шорты'} получаются заметно лучше.`]);
  // R management
  if (all.avgW != null && all.avgL != null && all.avgL > 0) {
    const ratio = all.avgW / all.avgL, be = 1 / (1 + ratio);
    out.push([all.win > be ? 'good' : 'bad', `Средняя прибыль в ${ratio.toFixed(2).replace('.', ',')} раза ${ratio >= 1 ? 'больше' : 'меньше'} среднего убытка. При таком соотношении безубыточный винрейт — ${pct(be)}, у тебя ${pct(all.win)}.`]);
  }
  // weekday
  const wg = group(a, t => WDL[t.wd]).filter(g => g.s.n >= 3).sort((x, y) => x.s.exp - y.s.exp);
  if (wg.length >= 3 && wg[0].s.net < 0) out.push(['bad', `Самый слабый день недели — <b>${wg[0].k.toLowerCase()}</b>: ${money(wg[0].s.net)} за ${wg[0].s.n} ${plural(wg[0].s.n, 'сделку', 'сделки', 'сделок')}.`]);
  // emotion
  const eg = group(a.filter(t => t.emo), t => t.emo).filter(g => g.s.n >= 3).sort((x, y) => x.s.exp - y.s.exp);
  if (eg.length >= 2 && eg[0].s.net < 0) out.push(['bad', `В состоянии «${esc(eg[0].k)}» ты теряешь: ${money(eg[0].s.net)} за ${eg[0].s.n} ${plural(eg[0].s.n, 'сделку', 'сделки', 'сделок')}.`]);
  // risk discipline
  const maxR = S.account * S.riskPct / 100;
  const over = a.filter(t => t.riskUsd && t.riskUsd > maxR * 1.15);
  if (maxR > 0 && over.length) out.push(['bad', `${over.length} ${plural(over.length, 'сделка', 'сделки', 'сделок')} с риском выше нормы (${money(maxR, false)}). Итог по ним: ${money(sum(over, t => t.pnl))}.`]);
  const cap = a.filter(t => t.captured != null && t.pnl > 0);
  if (cap.length >= 3) { const avg = sum(cap, t => t.captured) / cap.length, left = sum(cap, t => Math.max(0, t.mfeR - t.R)) / cap.length; out.push([avg < .6 ? 'bad' : 'good', `В прибыльных сделках ты забираешь в среднем <b>${Math.round(avg * 100)}%</b> от максимального хода и оставляешь на столе ${left.toFixed(2)}R за сделку. ${avg < .6 ? 'Попробуй частичную фиксацию и перенос стопа вместо раннего полного выхода.' : 'Выходы хорошие.'}`]); }
  const noStop = a.filter(t => t.R == null && t.valid).length;
  if (noStop >= 3) out.push(['', `В ${noStop} ${plural(noStop, 'сделке', 'сделках', 'сделках')} не указан стоп или размер — для них нельзя посчитать R. Заполняй стоп, иначе статистика неполная.`]);
  return out;
}
function renderInsights() {
  const list = insights(T);
  $('#insights').innerHTML = list.map(([c, h]) => `<li class="${c}">${IC[c || 'info']}<span>${h}</span></li>`).join('');
}

/* session plan on the Today screen, stored with the calendar day */
let planT = null, planPending = null;
function renderPlan() {
  const ta = $('#tdPlan'), d = nyNow().date;
  if (document.activeElement !== ta && !planPending) ta.value = days[d]?.plan || '';
  ta.disabled = !daysCol;
  const prev = Object.keys(days).filter(k => k < d && days[k]?.review?.trim()).sort().pop();
  $('#tdPrev').innerHTML = prev ? `Вывод с прошлой сессии (${dLabel(prev)}): <i>«${esc(days[prev].review.trim().slice(0, 220))}${days[prev].review.trim().length > 220 ? '…' : ''}»</i>` : '';
}
const flushPlan = () => { clearTimeout(planT); planPending?.(); };
$('#tdPlan').addEventListener('input', () => {
  const d = nyNow().date, v = $('#tdPlan').value;
  days[d] = {...(days[d] || {}), plan: v}; clearTimeout(planT);
  planPending = () => { planPending = null; saveDay(d, {plan: v}); };
  planT = setTimeout(planPending, 700);
});
$('#tdPlan').addEventListener('blur', flushPlan);
addEventListener('pagehide', flushPlan);

/* pre-entry checklist */
// checklist lines come from settings; a leading * marks a required item
let CHECK = [], checkState = {}, checkSig = '';
function renderCheck() {
  const box = $('#check'), list = (S.check?.length ? S.check : DEF_CHECK), sig = list.join('\n');
  if (sig !== checkSig) {
    checkSig = sig; checkState = {};
    CHECK = list.map((l, i) => [String(i), l.replace(/^\*\s*/, ''), l.startsWith('*')]);
    box.innerHTML = CHECK.map(([k, l, need]) => `<label class="${need ? 'need' : ''}"><input type="checkbox" data-k="${k}"> ${esc(l)}</label>`).join('');
  }
  checkMsg();
}
$('#check').addEventListener('change', e => { checkState[e.target.dataset.k] = e.target.checked; checkMsg(); });
function checkSetups() {
  const on = CHECK.filter(([k]) => checkState[k]).map(c => c[1]), has = re => on.some(l => re.test(l)), su = {};
  if (has(/sweep|ликвидн|свип/i)) su.sweep = true;
  if (has(/\bbos\b|слом/i)) su.bos = true;
  if (has(/\bob\b|ордер/i)) su.ob = true; else if (has(/fvg|имбаланс/i)) su.fvg = true;
  if (has(/\beq\b|дисконт|премиум|50 ?%/i)) su.eq = true;
  return su;
}
function checkMsg() {
  const miss = CHECK.filter(([k, , need]) => need && !checkState[k]);
  const el = $('#checkMsg');
  if (!Object.values(checkState).some(Boolean)) { el.textContent = ''; return; }
  if (miss.length) { el.innerHTML = `<span class="loss">Не хватает: ${miss.map(m => m[1].split(' (')[0].toLowerCase()).join(', ')}. Это не твой сетап — пропусти.</span>`; return; }
  el.innerHTML = '<span class="win">Схема собрана. Можно входить по плану.</span><button class="primary" id="ckGo">Записать сделку</button><button id="ckReset">Сбросить</button>';
  $('#ckGo').onclick = () => openForm(null, {setups: checkSetups(), entry: $('#c-entry').value, stop: $('#c-stop').value, target: $('#c-target').value, qty: calcQty()});
  $('#ckReset').onclick = () => { checkState = {}; $$('#check input').forEach(i => i.checked = false); checkMsg(); };
}
function calcQty() {
  const e = num($('#c-entry').value), st = num($('#c-stop').value);
  if (!e || !st || e === st) return '';
  return Math.floor(S.account * S.riskPct / 100 / Math.abs(e - st)) || '';
}
function renderCalc() {
  const e = num($('#c-entry').value), st = num($('#c-stop').value), tg = num($('#c-target').value), el = $('#calcOut');
  if (!e || !st || e === st) { el.textContent = 'Введи вход и стоп — посчитаю размер позиции по твоему риску.'; return; }
  const risk = S.account * S.riskPct / 100, rps = Math.abs(e - st), q = Math.floor(risk / rps);
  const rr = tg ? Math.abs(tg - e) / rps : null, dir = st < e ? 'Long' : 'Short';
  if (q < 1) { el.innerHTML = `<span class="loss">Стоп слишком далеко: риск на 1 акцию ${money(rps, false)} больше твоей нормы ${money(risk, false)}.</span>`; return; }
  el.innerHTML = `${dir}: <b>${q} ${plural(q, 'акция', 'акции', 'акций')}</b> · риск ${money(q * rps, false)} (${S.riskPct}% от ${money(S.account, false)}) · позиция ${money(q * e, false)}${rr ? ` · R:R <b>1:${rr.toFixed(1)}</b>${rr < 2 ? ' <span class="loss">— меньше 1:2</span>' : ''}` : ''}${q * e > S.account * 4 ? ' <span class="loss">· позиция больше 4× счёта, проверь плечо</span>' : ''}`;
}
['#c-entry', '#c-stop', '#c-target'].forEach(s => $(s).addEventListener('input', renderCalc));

/* ============ journal ============ */
['#q', '#fPeriod', '#fSetup', '#fRes', '#fMist'].forEach(s => $(s).addEventListener('input', renderJournal));
function renderJournal() {
  const q = $('#q').value.trim().toLowerCase(), p = $('#fPeriod').value, su = $('#fSetup').value, r = $('#fRes').value, m = $('#fMist').value;
  const a = T.filter(t => inPeriod(t, p) && (!su || (su === 'full') === t.full) && (!r || (r === 'win' ? t.pnl > 0 : t.pnl < 0)) && (!m || (m === 'rules' ? t.breaks.length > 0 : (m === 'clean') === !t.mistakes.length))
    && (!q || (t.ticker || '').toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q) || t.tags.some(x => x.toLowerCase().includes(q))));
  const box = $('#jList');
  if (!loaded) { box.innerHTML = '<p class="empty">Загружаю сделки…</p>'; $('#jSum').textContent = ''; return; }
  if (!T.length) { box.innerHTML = emptyHtml(); bindEmpty(); $('#jSum').textContent = ''; return; }
  const s = stats(a);
  const jd = a.filter(t => t.demo).length;
  $('#jSum').textContent = a.length ? `${a.length} ${plural(a.length, 'сделка', 'сделки', 'сделок')} · ${money(s.net)} · ${rf(s.sumR)} · винрейт ${pct(s.win)}${jd ? ` · демо: ${jd}` : ''}` : 'Ничего не найдено. Поменяй или сбрось фильтры.';
  const byDay = new Map();
  for (const t of [...a].reverse()) { if (!byDay.has(t.date)) byDay.set(t.date, []); byDay.get(t.date).push(t); }
  queueMicrotask(() => { if (enterAnim.journal) { enterAnim.journal = false; staggerIn(box, '.tr'); } });
  box.innerHTML = [...byDay].map(([d, arr]) => { const ds = stats(arr); return `<div class="day"><div class="dayh"><b>${dLabel(d)}</b><span><span class="${cls(ds.net)}"><b>${money(ds.net)}</b></span> · ${arr.length} ${plural(arr.length, 'сделка', 'сделки', 'сделок')}<span class="wr"> · винрейт ${pct(ds.win)}</span></span></div>${arr.map(rowHtml).join('')}</div>`; }).join('');
}
const thumb = ids => { const u = shotUrl(ids[0]); return u ? `<span class="thumb"><img src="${esc(u)}" alt="" loading="lazy" decoding="async">${ids.length > 1 ? `<b>${ids.length}</b>` : ''}</span>` : '<span class="thumb miss" title="Скриншот не перенесён из старой версии"></span>'; };
function rowHtml(t) {
  const su = SETUPS.filter(([k]) => t.setups[k]).map(([k]) => `<i>${SHORT[k]}</i>`).join('');
  const mi = t.mistakes.map(x => `<i class="m">${esc(x)}</i>`).join('') + (t.breaks || []).map(x => `<i class="m brk">⚠ ${esc(x)}</i>`).join('');
  return `<button class="tr" data-id="${esc(t.id)}"><span>${esc(t.time || '')}</span><span class="tk">${esc(t.ticker || '—')}</span><span><span class="badge ${t.dir === 'short' ? 'short' : 'long'}">${t.dir === 'short' ? 'S' : 'L'}</span>${t.grade ? ` <span class="badge">${esc(t.grade)}</span>` : ''}</span><span class="tags tg">${su}${mi}${t.demo ? '<i>демо</i>' : ''}${t.notes ? `<span class="note">${esc(t.notes.slice(0, 90))}${t.notes.length > 90 ? '…' : ''}</span>` : ''}</span>${t.shots.length ? thumb(t.shots) : '<span class="thumb none" aria-hidden="true"></span>'}<span class="num rr ${cls(t.R)}">${rf(t.R)}</span><span class="num ${cls(t.pnl)}">${money(t.pnl)}</span></button>`;
}
document.addEventListener('click', e => { const r = e.target.closest('.tr'); if (r) { const t = raw.find(x => x.id === r.dataset.id); if (t) openForm(t); } });
function emptyHtml() { return `<div class="empty"><svg class="markmono" viewBox="0 0 64 64" aria-hidden="true"><use href="#mark-mono"/></svg><b>Здесь будут твои сделки</b>Нажми «+ Сделка» после каждого входа — это занимает 20 секунд.<div class="btns"><button class="primary" data-act="new">Записать первую сделку</button><button data-act="demo">Посмотреть на демо-данных</button></div></div>`; }
function bindEmpty() { $$('[data-act=new]').forEach(b => b.onclick = () => openForm()); $$('[data-act=demo]').forEach(b => b.onclick = addDemo); }

/* ============ stats ============ */
['#sPeriod', '#sDir'].forEach(s => $(s).addEventListener('input', renderStats));
function barRows(rows, opt = {}) {
  if (!rows.length) return '<p class="sub">Пока мало данных.</p>';
  const mx = Math.max(...rows.map(r => Math.abs(r.s.net)), 1);
  return rows.map(({k, s}) => { const w = Math.abs(s.net) / mx * 50; return `<div class="br" title="${esc(opt.label ? opt.label(k) : k)}: ${s.n} ${plural(s.n, 'сделка', 'сделки', 'сделок')}, винрейт ${pct(s.win)}, средний ${rf(s.avgR)}, итог ${money(s.net)}"><span class="lb">${esc(opt.label ? opt.label(k) : k)}<small>${pct(s.win)} · ${rf(s.avgR)}</small></span><span class="n">${s.n}</span><span class="bar"><i class="${s.net >= 0 ? 'p' : 'm'}" style="width:${w}%"></i></span><span class="v ${cls(s.net)}">${money(s.net)}</span></div>`; }).join('');
}
function renderStats() {
  const p = $('#sPeriod').value, d = $('#sDir').value;
  const a = T.filter(t => inPeriod(t, p) && (!d || t.dir === d));
  $('#sKpis').innerHTML = kpiHtml(stats(a));
  const nDemo = a.filter(t => t.demo).length;
  $('#sDemo').innerHTML = nDemo ? `<p class="notice"><b>Демо-данные.</b> ${nDemo} из ${a.length} ${plural(a.length, 'сделки', 'сделок', 'сделок')} в выборке вымышленные: они добавлены для примера и не отражают твою торговлю. Удалить их можно в настройках.</p>` : '';
  const combo = t => { const k = SETUPS.filter(([x]) => t.setups[x]).map(([x]) => SHORT[x]).join(' + '); return k || 'Без разметки'; };
  const order = (rows, keys) => keys ? keys.map(k => rows.find(r => r.k === k)).filter(Boolean) : rows.sort((x, y) => y.s.net - x.s.net);
  const G = [
    ['Схема', order(group(a, t => t.full ? 'Полная схема' : 'Неполная'), ['Полная схема', 'Неполная'])],
    ['Время после открытия (NY)', order(group(a, bucketOf), BUCKETS.map(b => b[2]))],
    ['Комбинации сетапа', order(group(a, combo)).slice(0, 8)],
    ['Каждый элемент схемы', order(group(a, t => SETUPS.filter(([x]) => t.setups[x]).map(([, l]) => l)))],
    ['Ошибки', order(group(a, t => t.mistakes.length ? t.mistakes : 'Без ошибок'))],
    ['Правила риска', order(group(a, t => t.breaks.length ? t.breaks : 'Соблюдены'))],
    ['Оценка сетапа', order(group(a, t => t.grade || 'Без оценки'), [...GRADES, 'Без оценки'])],
    ['День недели', order(group(a, t => WDL[t.wd]), WDL.slice(1, 6))],
    ['Тикеры', order(group(a, t => (t.ticker || '—').toUpperCase())).slice(0, 10)],
    ['Состояние', order(group(a, t => t.emo || 'Не указано'))],
    ['Теги', order(group(a.filter(t => t.tags.length), t => t.tags)).slice(0, 10)],
    ['Сколько хода забираешь (по MFE)', order(group(a.filter(t => t.captured != null), t => t.captured < 0 ? 'Ушёл в минус' : t.captured < .33 ? 'Меньше трети' : t.captured < .66 ? 'Треть — две трети' : 'Больше двух третей'), ['Ушёл в минус', 'Меньше трети', 'Треть — две трети', 'Больше двух третей'])],
    ['Long / Short', order(group(a, t => t.dir === 'short' ? 'Short' : 'Long'), ['Long', 'Short'])],
    ['Время удержания', order(group(a.filter(t => t.hold != null && t.hold >= 0), t => t.hold < 2 ? 'до 2 мин' : t.hold < 5 ? '2–5 мин' : t.hold < 15 ? '5–15 мин' : '15+ мин'), ['до 2 мин', '2–5 мин', '5–15 мин', '15+ мин'])],
    ['Номер сделки за день', order(group((() => { const c = {}; return a.map(t => ({...t, nth: (c[t.date] = (c[t.date] || 0) + 1)})); })(), t => t.nth >= 4 ? '4-я и дальше' : t.nth + '-я'), ['1-я', '2-я', '3-я', '4-я и дальше'])]
  ];
  renderSim(a);
  if (enterAnim.stats && loaded) { enterAnim.stats = false; queueMicrotask(() => staggerIn($('#sGroups'), '.grp')); }
  $('#sGroups').innerHTML = G.filter(([h, rows]) => rows.length || h === 'Схема').map(([h, rows]) => `<div class="grp"><h2>${h}</h2>${barRows(rows)}</div>`).join('');
  // R histogram
  const rs = a.filter(t => t.R != null).map(t => t.R);
  const edges = [-3, -2, -1.5, -1, -.5, 0, .5, 1, 1.5, 2, 3, 5];
  const bins = Array(edges.length + 1).fill(0);
  for (const r of rs) { let i = edges.findIndex(e => r < e); if (i < 0) i = edges.length; bins[i]++; }
  const mx = Math.max(...bins, 1);
  const lab = i => i === 0 ? '<−3' : i === edges.length ? '5+' : `${edges[i - 1]}…${edges[i]}`;
  $('#hist').innerHTML = rs.length ? bins.map((b, i) => `<div>${b || ''}<i class="${i <= 5 ? 'l' : ''}" style="height:${b / mx * 85}%"></i></div>`).join('') : '<p class="sub">Укажи стоп и размер в сделках — тогда появится распределение R.</p>';
  $('#hist').nextElementSibling?.classList.contains('histx') && $('#hist').nextElementSibling.remove();
  if (rs.length) $('#hist').insertAdjacentHTML('afterend', `<div class="histx">${bins.map((_, i) => `<span>${lab(i)}</span>`).join('')}</div>`);
}

/* generic multi-line chart */
function lines(svg, series, o = {}) {
  const w = svg.clientWidth || 600, h = svg.clientHeight || 200, pad = {l: 56, r: 10, t: 12, b: 24}, fmt = o.fmt || money;
  const n = Math.max(...series.map(s => s.v.length));
  if (n < 2) { svg.innerHTML = `<text x="${w / 2}" y="${h / 2}" text-anchor="middle">${o.empty || 'Мало данных для графика'}</text>`; return; }
  const all = series.flatMap(s => s.v), mn = Math.min(0, ...all), mx = Math.max(0, ...all), rg = mx - mn || 1;
  const X = i => pad.l + i / (n - 1) * (w - pad.l - pad.r), Y = y => pad.t + (mx - y) / rg * (h - pad.t - pad.b);
  const path = v => v.map((y, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(y).toFixed(1)}`).join('');
  svg.innerHTML = `<line x1="${pad.l}" x2="${w - pad.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--mute)" stroke-dasharray="3 4" opacity=".6"/>
    ${series.map(s => `<path d="${path(s.v)}" fill="none" stroke="${s.col}" stroke-width="${s.w || 2.5}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''} stroke-linejoin="round"/><circle cx="${X(s.v.length - 1)}" cy="${Y(s.v[s.v.length - 1])}" r="3.5" fill="${s.col}"/>`).join('')}
    <text x="${pad.l - 8}" y="${Y(mx) + 4}" text-anchor="end">${fmt(mx)}</text>
    <text x="${pad.l - 8}" y="${Y(mn) + 4}" text-anchor="end">${fmt(mn)}</text>
    ${o.x0 ? `<text x="${pad.l}" y="${h - 4}">${esc(o.x0)}</text>` : ''}${o.x1 ? `<text x="${w - pad.r}" y="${h - 4}" text-anchor="end">${esc(o.x1)}</text>` : ''}`;
}

/* what-if: replay the period as if the trader had followed chosen rules */
const SIM = [['max', () => `Не больше ${S.maxTrades} сделок в день`], ['loss', () => `Стоп на день после убытка ${money(S.maxLoss, false)}`], ['two', () => 'Стоп на день после 2 убытков подряд'], ['full', () => 'Только полная схема'], ['clean', () => 'Без сделок с ошибками'], ['ga', () => 'Только оценка A+ и A']];
let simOn = {max: true, loss: true, two: true}, simA = [];
function renderSim(a) {
  simA = a;
  const box = $('#simRules');
  box.innerHTML = SIM.map(([k, l]) => `<label><input type="checkbox" data-sim="${k}"${simOn[k] ? ' checked' : ''}><span>${esc(l())}</span></label>`).join('');
  const cut = $('#simCut').value === '' ? null : +$('#simCut').value;
  const sim = simulate(a, simOn, cut, S), A = stats(a), B = stats(sim), inSim = new Set(sim);
  if (!a.length) { $('#simOut').innerHTML = '<p class="sub">Нет сделок за выбранный период.</p>'; $('#simEq').innerHTML = ''; return; }
  const row = (l, x, y, f, better) => { let d = y - x; if (f === pct && Math.round(d * 100) === 0) d = 0; return `<tr><td>${l}</td><td>${f(x)}</td><td><b>${f(y)}</b></td><td class="${d === 0 || !isFinite(d) || better == null ? '' : (better ? d > 0 : d < 0) ? 'win' : 'loss'}">${!isFinite(d) || d === 0 ? '—' : (f === pct ? (d > 0 ? '+' : '−') + Math.abs(Math.round(d * 100)) + ' п.п.' : better === false ? (d < 0 ? 'меньше на ' : 'больше на ') + f(Math.abs(d)) : f(d))}</td></tr>`; };
  const pf = v => v == null ? '—' : v === Infinity ? '∞' : v.toFixed(2).replace('.', ',');
  const dn = B.net - A.net;
  $('#simOut').innerHTML = `<p class="simhead">${!Object.values(simOn).some(Boolean) && cut == null ? 'Отметь хотя бы одно правило.' : dn > 0 ? `По этим правилам ты заработал бы на <b class="win">${money(dn, false)}</b> больше, пропустив ${a.length - sim.length} ${plural(a.length - sim.length, 'сделку', 'сделки', 'сделок')}.` : dn < 0 ? `Эти правила стоили бы тебе <b class="loss">${money(-dn, false)}</b>: пропущенные сделки были прибыльными.` : 'Результат не изменился бы.'}</p>
    <table class="simt"><tr><th></th><th>Факт</th><th>С правилами</th><th>Разница</th></tr>
    ${row('Чистый P&L', A.net, B.net, money, true)}${row('Сделок', A.n, B.n, v => String(Math.round(v)).replace('-', '−'), null)}${row('Винрейт', A.win ?? 0, B.win ?? 0, pct, true)}${row('Макс. просадка', A.dd, B.dd, v => v ? '−' + money(v, false) : '$0', false)}${row('Ожидание / сделка', A.exp ?? 0, B.exp ?? 0, money, true)}
    <tr><td>Profit factor</td><td>${pf(A.pf)}</td><td><b>${pf(B.pf)}</b></td><td></td></tr></table>
    <p class="sub">Прикидка: если бы ты пропустил часть сделок, остальные могли пойти иначе.</p>`;
  let c1 = 0, c2 = 0; const v1 = [0], v2 = [0];
  for (const t of a) { c1 += t.pnl; if (inSim.has(t)) c2 += t.pnl; v1.push(c1); v2.push(c2); }
  lines($('#simEq'), [{v: v1, col: 'var(--mute)', w: 2, dash: '5 4'}, {v: v2, col: 'var(--win)'}], {x0: dLabel(a[0].date), x1: dLabel(a[a.length - 1].date)});
}
$('#simRules').addEventListener('change', e => { const k = e.target.dataset.sim; if (!k) return; simOn[k] = e.target.checked; renderSim(simA); });
$('#simCut').addEventListener('input', () => renderSim(simA));
new ResizeObserver(() => { if (view === 'stats' && simA.length) renderSim(simA); }).observe($('#simEq'));

/* ============ calendar ============ */
const calSlide = dir => { if (!reduceMotion) $('#cal').animate([{opacity: 0, transform: `translateX(${dir * 24}px)`}, {opacity: 1, transform: 'none'}], {duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)'}); };
$('#calPrev').onclick = () => { cal.m--; if (cal.m < 0) { cal.m = 11; cal.y--; } renderCal(); calSlide(-1); };
$('#calNext').onclick = () => { cal.m++; if (cal.m > 11) { cal.m = 0; cal.y++; } renderCal(); calSlide(1); };
function renderCal() {
  $('#calTitle').textContent = MONTHS[cal.m][0].toUpperCase() + MONTHS[cal.m].slice(1) + ' ' + cal.y;
  const byDay = {}; for (const t of T) (byDay[t.date] ||= []).push(t);
  const first = new Date(cal.y, cal.m, 1), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const today = nyNow().date, monthKey = ymd(first).slice(0, 7);
  const mt = T.filter(t => t.date.slice(0, 7) === monthKey), ms = stats(mt);
  $('#calSum').innerHTML = mt.length ? `За месяц: <b class="${cls(ms.net)}">${money(ms.net)}</b> · ${mt.length} ${plural(mt.length, 'сделка', 'сделки', 'сделок')} · ${new Set(mt.map(t => t.date)).size} торговых дней` : 'В этом месяце сделок нет';
  const mxAbs = Math.max(1, ...Object.entries(byDay).filter(([d]) => d.startsWith(monthKey)).map(([, a]) => Math.abs(sum(a, t => t.pnl))));
  let html = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт'].map(d => `<div class="wd">${d}</div>`).join('') + '<div class="wd wkc">Неделя</div>';
  const d = new Date(start);
  for (let w = 0; w < 6; w++) {
    if (w > 0 && d.getMonth() !== cal.m) break;
    let wk = 0, wn = 0, any = false;
    for (let i = 0; i < 7; i++) {
      const k = ymd(d), arr = byDay[k] || [], inM = d.getMonth() === cal.m;
      if (inM) any = true;
      if (i < 5) {
        const p = sum(arr, t => t.pnl); wk += p; wn += arr.length;
        const a = arr.length ? .12 + .45 * Math.abs(p) / mxAbs : 0;
        const bg = arr.length ? `background:color-mix(in srgb,var(${p >= 0 ? '--win' : '--loss'}) ${Math.round(a * 100)}%,var(--bg2))` : '';
        html += `<button class="cell${inM ? '' : ' out'}${k === today ? ' today' : ''}${k === selDay ? ' sel' : ''}" data-day="${k}" style="${bg}"><span class="d">${d.getDate()}${days[k]?.mood ? ' · ' + '★'.repeat(days[k].mood) : ''}${arr.some(t => t.breaks.length) ? ' <b class="brkd" title="Нарушены правила риска">⚠</b>' : ''}</span>${arr.length ? `<span class="p ${Math.abs(p) / mxAbs > .55 ? '' : cls(p)}" ${Math.abs(p) / mxAbs > .55 ? 'style="color:#fff"' : ''}>${money(p)}</span><span class="c" ${Math.abs(p) / mxAbs > .55 ? 'style="color:#fff"' : ''}>${arr.length} сд.</span>` : '<span></span>'}</button>`;
      } else { const arr2 = arr; wk += sum(arr2, t => t.pnl); wn += arr2.length; }
      d.setDate(d.getDate() + 1);
    }
    html += `<div class="cell wk wkc"><span class="d">${wn ? 'Итог' : ''}</span><span class="p ${cls(wk)}">${wn ? money(wk) : ''}</span><span class="c">${wn ? wn + ' сд.' : ''}</span></div>`;
  }
  $('#cal').innerHTML = html;
  renderDay();
}
$('#cal').addEventListener('click', e => { const c = e.target.closest('[data-day]'); if (!c) return; if (document.activeElement?.tagName === 'TEXTAREA') document.activeElement.blur(); flushDay(); selDay = selDay === c.dataset.day ? null : c.dataset.day; renderCal(); if (selDay) $('#dayPanel').scrollIntoView({behavior: 'smooth', block: 'nearest'}); });
let dayTimer, pendingDay = null;
const flushDay = () => { clearTimeout(dayTimer); pendingDay?.(); };
function renderDay() {
  const p = $('#dayPanel');
  if (!selDay) { p.hidden = true; return; }
  p.hidden = false;
  const arr = T.filter(t => t.date === selDay), s = stats(arr), dn = days[selDay] || {};
  const focused = p.contains(document.activeElement) && /TEXTAREA/.test(document.activeElement.tagName);
  if (focused) return; // don't rebuild while typing
  p.innerHTML = `<div class="dayh"><b>${dLabel(selDay)}</b><span class="${cls(s.net)}"><b>${money(s.net)}</b> · ${arr.length} сд. · ${rf(s.sumR)}</span></div>
    ${arr.length >= 2 ? '<svg id="dayEq" class="eq dayeq" role="img" aria-label="P&L за день по сделкам"></svg>' : ''}
    ${arr.length ? arr.map(rowHtml).join('') : '<p class="sub" style="margin-top:10px">Сделок в этот день нет.</p>'}
    <div class="daynotes"><label>План перед сессией: уровни, тикеры, новости<textarea id="dn-plan" rows="4">${esc(dn.plan || '')}</textarea></label>
    <label>Итоги дня: что получилось, что нет<textarea id="dn-review" rows="4">${esc(dn.review || '')}</textarea></label></div>
    <div class="mood"><span class="sub">Оценка дня:</span>${[1, 2, 3, 4, 5].map(i => `<button data-mood="${i}" class="${dn.mood === i ? 'on' : ''}">${'★'.repeat(i)}</button>`).join('')}<button id="dayAdd">+ Сделка в этот день</button></div>`;
  if (arr.length >= 2) { let c = 0; lines($('#dayEq'), [{v: [0, ...arr.map(t => (c += t.pnl))], col: s.net >= 0 ? 'var(--win)' : 'var(--loss)'}], {x0: arr[0].time || '', x1: arr[arr.length - 1].time || ''}); }
  const dd = selDay;
  const save = () => { const body = {plan: $('#dn-plan').value, review: $('#dn-review').value}; days[dd] = {...(days[dd] || {}), ...body}; clearTimeout(dayTimer); pendingDay = () => { pendingDay = null; saveDay(dd, body); }; dayTimer = setTimeout(pendingDay, 700); };
  $('#dn-plan').addEventListener('input', save); $('#dn-review').addEventListener('input', save);
  p.querySelectorAll('[data-mood]').forEach(b => b.onclick = () => { const cur = days[selDay]?.mood, m = +b.dataset.mood === cur ? 0 : +b.dataset.mood; p.querySelectorAll('[data-mood]').forEach(x => x.classList.toggle('on', +x.dataset.mood === m)); pendingDay = null; clearTimeout(dayTimer); saveDay(selDay, {mood: m, plan: $('#dn-plan').value, review: $('#dn-review').value}); });
  $('#dayAdd').onclick = () => openForm(null, {date: selDay});
}
let dayChain = Promise.resolve();
function saveDay(d, patch) {
  if (!daysCol) return;
  days[d] = {...(days[d] || {}), ...patch, updatedAt: Date.now()};
  const body = {...days[d]};
  dayChain = dayChain.then(() => daysCol.doc(d).set(body)).then(() => setSync('сохранено')).catch(dbErr);
  if ('mood' in patch) { const ae = document.activeElement; if (ae?.tagName === 'TEXTAREA') ae.blur(); renderCal(); }
}

/* ============ trade form ============ */
let editing = null, formShots = [];
const chip = (name, val, label, type, cl = '') => `<label><input type="${type}" name="${name}" value="${esc(val)}" id="f-${name}-${esc(String(val).replace(/[^a-z0-9а-я]/gi, '_'))}"${cl}><span>${esc(label)}</span></label>`;
function buildChips() {
  $('#fSetups').innerHTML = SETUPS.map(([k, l]) => chip('su', k, l, 'checkbox')).join('');
  $('#fGrades').innerHTML = GRADES.map(g => chip('grade', g, g, 'radio')).join('');
  $('#fMistakes').innerHTML = (S.mistakes || []).map(m => chip('mi', m, m, 'checkbox')).join('');
  $('#fMistakes').classList.add('m');
  $('#f-emo').innerHTML = '<option value="">—</option>' + EMOS.map(e => `<option>${e}</option>`).join('');
}
function openForm(t, preset = {}) {
  editing = t ? t.id : null; dirTouched = !!(t || preset.dir);
  buildChips();
  const nn = nyNow();
  const v = t ? {...t} : {date: nn.date, time: nn.time, dir: 'long', fees: S.fees, ...preset};
  if (!t && !preset.time) { const m = minsOf(nn.time); v.time = preset.date && preset.date !== nn.date ? '09:35' : (m >= -30 && m <= 390 ? nn.time : ''); }
  $('#tfTitle').textContent = t ? 'Сделка ' + (t.ticker || '') : 'Новая сделка';
  for (const k of ['date', 'time', 'time2', 'ticker', 'entry', 'stop', 'target', 'exit', 'mfe', 'qty', 'fees', 'pnl', 'notes', 'emo']) $('#f-' + k).value = v[k] ?? '';
  $('#f-tags').value = (v.tags || []).join(', ');
  $(v.dir === 'short' ? '#f-short' : '#f-long').checked = true;
  $$('[name=su]').forEach(i => i.checked = !!(v.setups || {})[i.value]);
  $$('[name=grade]').forEach(i => i.checked = i.value === v.grade);
  // mistakes not in current list still show
  const extra = (v.mistakes || []).filter(m => !(S.mistakes || []).includes(m));
  if (extra.length) $('#fMistakes').insertAdjacentHTML('beforeend', extra.map(m => chip('mi', m, m, 'checkbox')).join(''));
  $$('[name=mi]').forEach(i => i.checked = (v.mistakes || []).includes(i.value));
  formShots = [...(v.shots || [])];
  renderShots();
  $('#tradeAiBox').hidden = !t || !sample; $('#tradeAiOut').textContent = ''; tradeCtl?.abort();
  $('#tfDel').hidden = !t; $('#tfDup').hidden = !t; $('#tfErr').textContent = '';
  $('#datalist') ; $('#tickers').innerHTML = [...new Set(T.slice(-200).map(x => (x.ticker || '').toUpperCase()).filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('');
  $('#shotBtn').hidden = !assets; $('#shotHint').textContent = assets ? 'или вставь из буфера: ⌘V' : 'Скриншоты может добавлять только владелец дневника.';
  const sh = $('#sheet'); sh.hidden = false; requestAnimationFrame(() => requestAnimationFrame(() => sh.classList.add('open'))); document.body.style.overflow = 'hidden';
  live();
  setTimeout(() => (t ? $('#f-exit') : $('#f-ticker')).focus(), 30);
}
function closeForm() { tradeCtl?.abort(); const sh = $('#sheet'); sh.classList.remove('open'); setTimeout(() => { if (!sh.classList.contains('open')) sh.hidden = true; }, reduceMotion ? 0 : 260); document.body.style.overflow = ''; editing = null; }
$('#tfClose').onclick = closeForm; $('#tfCancel').onclick = closeForm;
$('#sheet').addEventListener('mousedown', e => { if (e.target.id === 'sheet') closeForm(); });
function readForm() {
  const g = k => $('#f-' + k).value.trim();
  return {date: g('date'), time: g('time'), time2: g('time2'), ticker: g('ticker').toUpperCase(), dir: $('#f-short').checked ? 'short' : 'long',
    entry: num(g('entry')), stop: num(g('stop')), target: num(g('target')), exit: num(g('exit')), mfe: num(g('mfe')), qty: num(g('qty')), fees: num(g('fees')), pnl: num(g('pnl')),
    setups: Object.fromEntries($$('[name=su]').map(i => [i.value, i.checked])), grade: $$('[name=grade]').find(i => i.checked)?.value || '',
    mistakes: $$('[name=mi]').filter(i => i.checked).map(i => i.value), emo: $('#f-emo').value, tags: g('tags').split(',').map(s => s.trim()).filter(Boolean), notes: $('#f-notes').value.trim(), shots: formShots};
}
function live() {
  const f = readForm(), c = calc(f), out = [];
  if (c.rps && f.entry) {
    const wrongSide = (f.dir === 'long' && f.stop > f.entry) || (f.dir === 'short' && f.stop < f.entry);
    if (wrongSide) out.push(`<span class="warnt">Стоп с неправильной стороны для ${f.dir === 'long' ? 'лонга' : 'шорта'}</span>`);
    const maxR = S.account * S.riskPct / 100, sugg = Math.floor(maxR / c.rps);
    if (c.riskUsd) out.push(`Риск <b>${money(c.riskUsd, false)}</b> (${(c.riskUsd / S.account * 100).toFixed(2)}%)`);
    if (c.riskUsd && c.riskUsd > maxR * 1.15) out.push(`<span class="warnt">выше нормы ${money(maxR, false)}</span>`);
    if (sugg < 1) out.push(`<span class="warnt">Стоп слишком далеко: даже 1 акция — риск больше ${money(maxR, false)}</span>`);
    else if (!f.qty || f.qty !== sugg) out.push(`По риску: ${sugg} ${plural(sugg, 'акция', 'акции', 'акций')} <button type="button" id="useQty">Подставить</button>`);
    if (c.rr) out.push(`План R:R <b>1:${c.rr.toFixed(1)}</b>`);
  }
  if (c.valid) { out.push(`Результат <b class="${cls(c.pnl)}">${money(c.pnl)}</b>`); if (c.R != null) out.push(`<b class="${cls(c.R)}">${rf(c.R)}</b>`); }
  if (c.mfeR != null) out.push(`максимум был ${rf(c.mfeR)}${c.captured != null ? `, забрал ${Math.round(c.captured * 100)}%` : ''}`);
  if (c.mins != null) out.push(c.mins < 0 ? 'до открытия' : `${c.mins} мин после открытия`);
  if (!editing && f.date) {
    const same = T.filter(t => t.date === f.date), dn = sum(same, t => t.pnl);
    if (S.maxTrades > 0 && same.length >= S.maxTrades) out.push(`<span class="warnt">Это сделка №${same.length + 1} за день — сверх лимита ${S.maxTrades}</span>`);
    if (S.maxLoss > 0 && dn <= -S.maxLoss) out.push(`<span class="warnt">Дневной лимит убытка уже пробит (${money(dn)})</span>`);
    const b = bucketOf(c), bs = b && stats(T.filter(t => bucketOf(t) === b));
    if (bs && bs.n >= 5 && bs.exp < 0) out.push(`<span class="warnt">Окно ${b} для тебя убыточно: ${money(bs.net)} за ${bs.n} ${plural(bs.n, 'сделку', 'сделки', 'сделок')}</span>`);
  }
  if (c.hold != null && c.hold >= 0) out.push(`удержание ${c.hold} мин`);
  $('#live').innerHTML = out.map(x => `<span>${x}</span>`).join('');
  const u = $('#useQty'); if (u) u.onclick = () => { $('#f-qty').value = Math.floor(S.account * S.riskPct / 100 / c.rps); live(); };
}
let dirTouched = false;
$('#tf').addEventListener('input', e => {
  if (e.target.name === 'dir') dirTouched = true;
  if (!dirTouched && !editing && (e.target.id === 'f-stop' || e.target.id === 'f-entry')) { const en = num($('#f-entry').value), st = num($('#f-stop').value); if (en > 0 && st > 0 && en !== st) $(st < en ? '#f-long' : '#f-short').checked = true; }
  live();
});
$('#tf').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('#tf').requestSubmit(); } });
$('#tf').addEventListener('change', live);
let saving = false;
$('#tf').addEventListener('submit', async e => {
  e.preventDefault(); if (saving) return;
  const f = readForm(), err = $('#tfErr');
  if (!f.ticker) return err.textContent = 'Укажи тикер.', $('#f-ticker').focus();
  if (!f.date) return err.textContent = 'Укажи дату.';
  if (!calc(f).valid) return err.textContent = 'Нужны вход, выход и количество акций — или впиши P&L вручную.';
  if (!tradesCol) return err.textContent = 'Хранилище браузера недоступно — проверь, не запрещено ли сохранение данных для сайта.';
  const prev = editing ? raw.find(t => t.id === editing) : null;
  const body = {...f, createdAt: prev?.createdAt || Date.now(), updatedAt: Date.now()};
  if (prev?.demo) body.demo = true;
  for (const k in body) if (body[k] === null || body[k] === undefined) delete body[k];
  saving = true; $('#tfSave').disabled = true; err.textContent = '';
  const ref = editing ? tradesCol.doc(editing) : tradesCol.doc();
  try { await ref.set(body); closeForm(); toast(prev ? 'Сделка обновлена' : `Сделка записана: ${f.ticker} ${money(calc(f).pnl)}`); }
  catch (x) { dbErr(x); err.textContent = 'Не сохранилось. Попробуй ещё раз.'; }
  finally { saving = false; $('#tfSave').disabled = false; }
});
$('#tfDup').onclick = () => {
  const f = readForm(), nn = nyNow();
  openForm(null, {...f, time: f.date === nn.date ? nn.time : f.time, exit: '', mfe: '', pnl: '', time2: '', mistakes: [], notes: '', shots: [], grade: f.grade});
  $('#tfTitle').textContent = 'Новая сделка (копия)';
};
$('#tfDel').onclick = async () => {
  const b = $('#tfDel');
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Точно удалить?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Удалить'; }, 4000); return; }
  b.dataset.sure = ''; b.textContent = 'Удалить';
  const t = raw.find(x => x.id === editing); if (!t) return closeForm();
  const {id, ...body} = t;
  try { await tradesCol.doc(id).delete(); closeForm(); toast(`Сделка ${t.ticker} удалена`, 'Вернуть', () => tradesCol.doc(id).set(body).catch(dbErr)); } catch (x) { dbErr(x); }
};
/* per-trade AI review, with chart screenshots when there are any */
let tradeCtl = null;
$('#tradeAi').onclick = async () => {
  if (!sample) return;
  if (!hasConsent()) { toast('Сначала разреши отправку данных в «Разборе ИИ»', 'Открыть', () => { closeForm(); location.hash = '#coach'; }); return; }
  const f = calc(readForm()), out = $('#tradeAiOut'), btn = $('#tradeAi');
  tradeCtl?.abort(); tradeCtl = new AbortController();
  btn.disabled = true; out.textContent = 'Смотрю сделку…'; out.classList.add('streaming');
  let images = [];
  try { images = (await Promise.all(formShots.slice(0, 3).map(id => shotStore.get(id).then(b => b ? blobToDataUrl(b) : null).catch(() => null)))).filter(Boolean); } catch {}
  const same = stats(T.filter(t => t.full === f.full && t.id !== editing));
  const prompt = `Ты — ментор по исполнению для скальпера акций (1-минутный график, открытие Нью-Йорка). Его схема: снятие ликвидности (sweep) → слом структуры (BOS) → вход от OB или FVG, лучше в зоне EQ 50%.
Разбери ОДНУ сделку по-русски, коротко: 1) соответствует ли вход схеме, 2) что было хорошо, 3) что можно было сделать лучше (вход, стоп, выход, размер), 4) один вывод на будущее. ${images.length ? 'Приложены скриншоты графика этой сделки — опиши, что на них видно (снятие, BOS, OB/FVG), и проверь разметку трейдера.' : 'Скриншотов нет — опирайся на цифры.'} Не давай инвестиционных рекомендаций. Без таблиц.
Сделка: ${f.date} ${f.time || ''} ET, ${f.ticker}, ${f.dir}, вход ${f.entry ?? '—'}, стоп ${f.stop ?? '—'}, тейк ${f.target ?? '—'}, выход ${f.exit ?? '—'}, лучшая цена ${f.mfe ?? '—'}, акций ${f.qty ?? '—'}, P&L $${f.pnl.toFixed(2)}, R ${f.R == null ? '—' : f.R.toFixed(2)}, план R:R ${f.rr == null ? '—' : f.rr.toFixed(1)}, ${f.mins == null ? '' : f.mins + ' мин после открытия'}, удержание ${f.hold ?? '—'} мин.
Разметка: ${SETUPS.filter(([k]) => f.setups[k]).map(([, l]) => l).join(', ') || 'нет'}; оценка ${f.grade || '—'}; ошибки: ${f.mistakes.join(', ') || 'нет'}; состояние: ${f.emo || '—'}; заметка: ${f.notes || '—'}.
Для сравнения, его сделки с ${f.full ? 'полной' : 'неполной'} схемой: ${same.n} шт., винрейт ${pct(same.win)}, ${money(same.exp)} в среднем.`;
  try {
    const r = await sample(prompt, {signal: tradeCtl.signal, cache: false, ...(images.length ? {images} : {}), onText: text => { out.textContent = text; }});
    out.textContent = r.text;
  } catch (x) {
    if (x?.name === 'AbortError') return;
    out.textContent = x?.code === 'rate_limited' ? 'Лимит запросов, попробуй через минуту.' : x?.code === 'not_granted' ? 'Доступ к ИИ не выдан.' : 'Не получилось получить разбор.';
  } finally { btn.disabled = false; out.classList.remove('streaming'); }
};

/* screenshots */
function renderShots() {
  $('#shotList').innerHTML = formShots.map((id, i) => `<div class="shot${shotUrl(id) ? '' : ' miss'}">${shotUrl(id) ? `<img src="${esc(shotUrl(id))}" alt="Скриншот ${i + 1}" data-full="${esc(shotUrl(id))}">` : '<span>Не перенесён</span>'}<button type="button" data-rm="${i}" aria-label="Убрать скриншот">×</button></div>`).join('');
}
$('#shotList').addEventListener('click', e => {
  const rm = e.target.closest('[data-rm]'); if (rm) { formShots.splice(+rm.dataset.rm, 1); renderShots(); return; }
  const img = e.target.closest('img'); if (img) openLight(img.dataset.full);
});
async function addShots(files) {
  if (!assets) return;
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    if (f.size > 20e6) { toast('Скриншот больше 20 МБ'); continue; }
    try { $('#shotHint').textContent = 'Загружаю…'; const r = await assets.upload(f); formShots.push(r.id); renderShots(); }
    catch (x) { console.error(x); toast(x?.message || 'Не удалось загрузить скриншот'); }
  }
  $('#shotHint').textContent = 'или вставь из буфера: ⌘V';
}
$('#f-shot').addEventListener('change', e => { addShots([...e.target.files]); e.target.value = ''; });
document.addEventListener('paste', e => { if ($('#sheet').hidden) return; const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); addShots(files); } });
function openLight(src) { const l = $('#lightbox'); l.replaceChildren(Object.assign(new Image(), {src, alt: 'Скриншот сделки'})); l.hidden = false; }
$('#lightbox').onclick = () => $('#lightbox').hidden = true;
$('#newBtn').onclick = () => openForm();
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('#lightbox').hidden) $('#lightbox').hidden = true; else if (!$('#sheet').hidden) closeForm(); }
  if ((e.key === 'n' || e.key === 'т') && !e.metaKey && !e.ctrlKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && $('#sheet').hidden) { e.preventDefault(); openForm(); }
});

/* ============ prefs ============ */
const PK = ['account', 'riskPct', 'maxLoss', 'maxTrades', 'fees', 'goal'];
function renderPrefs() {
  for (const k of PK) { const el = $('#p-' + k); if (document.activeElement !== el) el.value = S[k]; el.disabled = !profileLoaded; }
  const ta = $('#p-mistakes'); if (document.activeElement !== ta) ta.value = (S.mistakes || []).join('\n'); ta.disabled = !profileLoaded;
  const tc = $('#p-check'); if (document.activeElement !== tc) tc.value = (S.check?.length ? S.check : DEF_CHECK).join('\n'); tc.disabled = !profileLoaded;
  const demo = raw.filter(t => t.demo).length;
  $('#demoDel').disabled = !demo; $('#demoAdd').disabled = !!demo || !profileLoaded; $('#demoMsg').textContent = demo ? `Сейчас демо-сделок: ${demo}` : '';
  $('#expCsv').disabled = $('#expJson').disabled = $('#copyCsv').disabled = !T.length;
  renderBackup();
}
let prefTimer, prefChain = Promise.resolve();
function prefsChanged() {
  if (!profileLoaded) return;
  for (const k of PK) { const v = num($('#p-' + k).value); if (v != null && v >= 0) S[k] = v; }
  S.mistakes = [...new Set($('#p-mistakes').value.split('\n').map(s => s.trim()).filter(Boolean))].slice(0, 30);
  S.check = $('#p-check').value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 15);
  $('#pSaved').textContent = 'Сохраняю…';
  clearTimeout(prefTimer);
  prefTimer = setTimeout(() => { const body = {...S}; prefChain = prefChain.then(() => { localStorage.setItem('tj-onb-risk', '1'); return profileRef.set(body); }).then(() => $('#pSaved').textContent = 'Сохранено').catch(x => { dbErr(x); $('#pSaved').textContent = 'Не сохранилось'; }); }, 600);
}
[...PK.map(k => '#p-' + k), '#p-mistakes', '#p-check'].forEach(s => $(s).addEventListener('input', prefsChanged));

/* export */
const COLS = ['date', 'time', 'time2', 'ticker', 'dir', 'entry', 'stop', 'target', 'exit', 'mfe', 'qty', 'fees', 'pnl', 'R', 'setups', 'grade', 'mistakes', 'emo', 'tags', 'notes'];
const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function toCsv() {
  return [COLS.join(','), ...T.map(t => COLS.map(k => csvCell(k === 'setups' ? SETUPS.filter(([x]) => t.setups[x]).map(([x]) => SHORT[x]).join(' ') : k === 'mistakes' || k === 'tags' ? t[k].join('; ') : k === 'R' ? (t.R == null ? '' : t.R.toFixed(3)) : k === 'pnl' ? t.pnl.toFixed(2) : t[k])).join(','))].join('\n');
}
async function saveFile(name, text, type) {
  const blob = new Blob([text], {type});
  if (downloads) { try { await downloads.save({filename: name, data: blob}); return; } catch (x) { if (x?.code !== 'cancelled' && x?.code !== 'declined') console.error(x); return; } }
  try { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); } catch { toast('Скачивание недоступно — используй «Копировать CSV».'); }
}
$('#expCsv').onclick = () => saveFile(`trades-${nyNow().date}.csv`, toCsv(), 'text/csv');
/* backup: a timestamped, versioned file; the date of the last one drives the reminder */
const BK = {last: () => +localStorage.getItem('tj-last-backup') || 0, every: () => { const v = localStorage.getItem('tj-backup-every'); return v == null ? 7 : +v; }};
function ago(ts) { const d = Math.floor((Date.now() - ts) / 864e5); return d <= 0 ? 'сегодня' : d === 1 ? 'вчера' : `${d} ${plural(d, 'день', 'дня', 'дней')} назад`; }
function renderBackup() {
  const last = BK.last();
  $('#bkLast').textContent = last ? `Последняя копия: ${ago(last)}, ${new Date(last).toLocaleString('ru-RU', {day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'})}.` : 'Копию на этом устройстве ещё не делали.';
  $('#bkEvery').value = String(BK.every());
  const rp = localStorage.getItem('tj-restore-point-meta'); $('#bkUndo').hidden = !rp;
  if (rp && $('#bkUndo').dataset.sure !== '1') { try { const m = JSON.parse(rp); $('#bkUndo').textContent = `Отменить восстановление от ${new Date(m.at).toLocaleString('ru-RU', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})}`; } catch {} }
  const due = loaded && reminderDue({trades: raw.filter(t => !t.demo).length, lastBackup: last, every: BK.every(), snoozeUntil: +localStorage.getItem('tj-backup-snooze') || 0});
  const b = $('#bkRemind'); b.hidden = !due || view !== 'today';
  if (due) b.querySelector('span').textContent = last ? `Последняя резервная копия — ${ago(last)}. Сделки хранятся только в этом браузере.` : 'Резервной копии ещё нет, а сделки хранятся только в этом браузере.';
}
async function downloadBackup() {
  const withShots = $('#expShots').checked, shots = {};
  if (withShots) for (const id of new Set(raw.flatMap(t => t.shots || []))) { const b = await shotStore.get(id).catch(() => null); if (b) shots[id] = await blobToDataUrl(b); }
  const file = makeBackup({settings: S, trades: raw, days, shots: withShots ? shots : null});
  await saveFile(backupName(), JSON.stringify(file, null, 1), 'application/json');
  localStorage.setItem('tj-last-backup', String(Date.now())); localStorage.removeItem('tj-backup-snooze');
  $('#bkMsg').textContent = `Копия сохранена: ${raw.length} ${plural(raw.length, 'сделка', 'сделки', 'сделок')}, дней: ${Object.keys(days).length}${withShots ? `, скриншотов: ${Object.keys(shots).length}` : ''}.`;
  renderBackup();
}
$('#expJson').onclick = downloadBackup;
$('#bkRemindGo').onclick = downloadBackup;
$('#bkRemindLater').onclick = () => { localStorage.setItem('tj-backup-snooze', String(Date.now() + 3 * 864e5)); renderBackup(); };
$('#bkEvery').onchange = e => { localStorage.setItem('tj-backup-every', e.target.value); localStorage.removeItem('tj-backup-snooze'); renderBackup(); };
$('#copyCsv').onclick = async () => { try { await navigator.clipboard.writeText(toCsv()); toast('CSV скопирован'); } catch { toast('Браузер не дал скопировать'); } };
/* restore: read and check the file, show what it would change, write only what was confirmed */
let bkPending = null;
const tradeLine = t => `${esc(t.date)} ${esc(t.time || '')} · ${esc(t.ticker || '—')} · ${money(calc(t).pnl)}`;
const bkOpts = () => ({overwrite: !!$('#bkOver')?.checked, dups: !!$('#bkDups')?.checked, settings: !!$('#bkSet')?.checked});
$('#impJson').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const box = $('#bkPreview'); bkPending = null;
  try {
    if (f.size > 200 * 1024 * 1024) throw new BackupError('Файл больше 200 МБ: это не похоже на копию дневника.');
    const b = parseBackup(await f.text());
    const cmp = compareBackup(b, {trades: raw, days, settings: S, shotIds: new Set(Object.keys(shotStore.urls))});
    bkPending = {b, cmp, name: f.name};
    const n = (k, one, few, many) => `${k} ${plural(k, one, few, many)}`;
    const list = (arr, fmt) => arr.length ? `<ul class="bklist">${arr.slice(0, 5).map(fmt).join('')}${arr.length > 5 ? `<li class="sub">и ещё ${arr.length - 5}</li>` : ''}</ul>` : '';
    box.innerHTML = `<div class="bkhead"><b>${esc(f.name)}</b><span class="sub">${b.createdAt ? 'создана ' + esc(new Date(b.createdAt).toLocaleString('ru-RU')) : 'дата создания не указана'} · формат ${b.legacy ? 'старый (' + esc(b.schema) + ')' : esc(b.schema)}</span></div>
      <div class="bkgrid">
        <div><span>Новые сделки</span><b>${cmp.fresh.length}</b><em>будут добавлены</em></div>
        <div><span>Уже есть</span><b>${cmp.same.length}</b><em>совпадают, пропущу</em></div>
        <div class="${cmp.conflicts.length ? 'warn' : ''}"><span>Отличаются</span><b>${cmp.conflicts.length}</b><em>тот же id, другое содержимое</em></div>
        <div class="${cmp.likelyDup.length ? 'warn' : ''}"><span>Похожи на дубли</span><b>${cmp.likelyDup.length}</b><em>та же дата, тикер и цены</em></div>
      </div>
      <p class="sub">Дни календаря: новых ${cmp.days.fresh.length}, отличаются ${cmp.days.conflicts.length}. Скриншотов для добавления: ${cmp.shots.length}.${b.skipped.length ? ` <span class="loss">Пропущено повреждённых записей: ${b.skipped.length}</span> (${b.skipped.slice(0, 3).map(s => '№' + s.n + ': ' + esc(s.why)).join('; ')}${b.skipped.length > 3 ? '…' : ''}).` : ''}</p>
      ${cmp.conflicts.length ? `<details class="bkd"><summary>Какие сделки отличаются</summary>${list(cmp.conflicts, x => `<li>в дневнике: ${tradeLine(x.existing)}<br>в копии: ${tradeLine(x.incoming)}</li>`)}</details>` : ''}
      ${cmp.likelyDup.length ? `<details class="bkd"><summary>Какие похожи на дубли</summary>${list(cmp.likelyDup, x => `<li>${tradeLine(x.incoming)}</li>`)}</details>` : ''}
      <div class="bkopts">
        ${cmp.conflicts.length || cmp.days.conflicts.length ? `<label class="toggle"><input type="checkbox" id="bkOver"><span>Заменить отличающиеся записи версиями из копии (${n(cmp.conflicts.length + cmp.days.conflicts.length, 'запись', 'записи', 'записей')})</span></label>` : ''}
        ${cmp.likelyDup.length ? `<label class="toggle"><input type="checkbox" id="bkDups"><span>Всё равно добавить похожие на дубли</span></label>` : ''}
        ${cmp.settingsDiffer ? `<label class="toggle"><input type="checkbox" id="bkSet"><span>Взять настройки и правила из копии</span></label>` : ''}
      </div>
      <p class="sub" id="bkSum"></p>
      <div class="btns"><button class="primary" id="bkGo">Восстановить</button><button id="bkCancel">Отмена</button></div>`;
    box.hidden = false;
    const sum = () => {
      const p = restorePlan(cmp, b, bkOpts());
      $('#bkSum').innerHTML = `Будет добавлено или обновлено: сделок ${p.trades.length}, дней ${p.days.length}, скриншотов ${p.shots.length}${p.settings ? ', настройки' : ''}. Удалено: ничего.${p.replaces ? ` <b class="warn-t">Заменится записей: ${p.replaces}.</b>` : ''}`;
      const go = $('#bkGo'); go.disabled = !(p.trades.length || p.days.length || p.shots.length || p.settings); go.textContent = p.replaces ? 'Восстановить и заменить' : 'Восстановить'; go.dataset.sure = '';
    };
    box.querySelectorAll('input').forEach(i => i.onchange = sum); sum();
    $('#bkCancel').onclick = () => { box.hidden = true; box.innerHTML = ''; bkPending = null; };
    $('#bkGo').onclick = runRestore;
    box.scrollIntoView({block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth'});
  } catch (x) {
    if (!(x instanceof BackupError)) console.error(x);
    box.hidden = false; box.innerHTML = `<p class="loss"><b>Файл не восстановлен.</b> ${esc(x instanceof BackupError ? x.message : 'Не получилось прочитать файл.')} Данные дневника не изменены.</p>`;
  }
});
async function runRestore() {
  if (!bkPending) return;
  const {b, cmp} = bkPending, p = restorePlan(cmp, b, bkOpts()), go = $('#bkGo');
  if (p.replaces && go.dataset.sure !== '1') { go.dataset.sure = '1'; go.textContent = `Точно заменить записей: ${p.replaces}?`; return; }
  go.disabled = true;
  // restore point: the store as it was, so the whole restore can be undone in one step
  const before = localStorage.getItem('tj-store-v1') || '{}', addedShots = [];
  try { localStorage.setItem('tj-restore-point', before); localStorage.setItem('tj-restore-point-meta', JSON.stringify({at: Date.now(), file: bkPending.name, shots: []})); }
  catch {
    localStorage.removeItem('tj-restore-point'); localStorage.removeItem('tj-restore-point-meta');
    if (p.replaces) { toast('Мало места для точки отката: сначала скачай копию текущего дневника'); go.disabled = false; return; }
  }
  try {
    await writeMany(p.trades.map(({id, ...rest}) => [id, rest]), 'Восстанавливаю');
    for (const k of p.days) await daysCol.doc(k).set(b.days[k]);
    for (const id of p.shots) { await shotStore.put(await dataUrlToBlob(b.shots[id]), id); addedShots.push(id); }
    if (p.settings) await profileRef.set({...DEF, ...p.settings});
    try { const m = JSON.parse(localStorage.getItem('tj-restore-point-meta')); if (m) { m.shots = addedShots; localStorage.setItem('tj-restore-point-meta', JSON.stringify(m)); } } catch {}
    $('#bkPreview').innerHTML = `<p class="win-t"><b>Готово.</b> Добавлено или обновлено сделок: ${p.trades.length}, дней: ${p.days.length}, скриншотов: ${addedShots.length}${p.settings ? ', настройки обновлены' : ''}. Ничего не удалено.</p>`;
    toast(`Восстановлено сделок: ${p.trades.length}`, 'Отменить', undoRestore);
  } catch (x) { dbErr(x); $('#bkPreview').innerHTML = '<p class="loss"><b>Восстановление прервано.</b> Часть записей могла записаться. Нажми «Отменить восстановление», чтобы вернуть дневник как был.</p>'; }
  bkPending = null; renderBackup();
}
async function undoRestore() {
  const snap = localStorage.getItem('tj-restore-point'); if (!snap) return;
  let meta = {}; try { meta = JSON.parse(localStorage.getItem('tj-restore-point-meta')) || {}; } catch {}
  localStorage.setItem('tj-store-v1', snap); for (const id of meta.shots || []) await shotStore.del(id).catch(() => {});
  localStorage.removeItem('tj-restore-point'); localStorage.removeItem('tj-restore-point-meta');
  toast('Восстановление отменено: дневник как был'); setTimeout(() => location.reload(), 700);
}
$('#bkUndo').onclick = () => {
  const b = $('#bkUndo');
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; const t = b.textContent; b.textContent = 'Точно вернуть дневник как был до восстановления?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = t; }, 5000); return; }
  undoRestore();
};
async function writeMany(items, label) {
  let i = 0;
  for (const [id, body] of items) {
    i++; setSync(`${label}: ${i} из ${items.length}`);
    const ref = id ? tradesCol.doc(id) : tradesCol.doc();
    try { await ref.set(body); } catch (x) { if (x?.code === 'resource_exhausted' || x?.code === 'unavailable') { await sleep(2500); await ref.set(body); } else throw x; }
  }
  setSync('сохранено');
}

/* CSV import */
const FIELDS = [['date', 'Дата', /date|дата|day|time|opened|entry ?time/i], ['time', 'Время входа', /time|время|opened/i], ['time2', 'Время выхода', /exit ?time|close ?time|closed/i], ['ticker', 'Тикер', /symbol|ticker|тикер|instrument|инструмент/i],
  ['dir', 'Направление', /side|direction|type|направл|b\/s|action/i], ['entry', 'Цена входа', /entry|open ?price|avg ?buy|buy ?price|вход|price/i], ['exit', 'Цена выхода', /exit|close ?price|avg ?sell|sell ?price|выход/i],
  ['qty', 'Количество', /qty|quantity|shares|size|кол|volume|объ[её]м/i], ['stop', 'Стоп', /stop|стоп|sl\b/i], ['fees', 'Комиссия', /fee|commission|комис/i], ['pnl', 'P&L', /p&l|pnl|profit|net|realized|результат|прибыль/i], ['notes', 'Заметка', /note|comment|замет/i]];
let csvRows = null;
$('#csvFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  csvRows = parseCsv((await f.text()).replace(/^﻿/, ''));
  if (csvRows.length < 2) { $('#csvMap').innerHTML = '<p class="err">В файле нет строк с данными.</p>'; return; }
  const head = csvRows[0], used = new Set();
  const guess = {};
  for (const [k, , re] of FIELDS) { const i = head.findIndex((h, j) => !used.has(j) && re.test(h)); if (i >= 0) { guess[k] = i; if (!['date', 'time'].includes(k)) used.add(i); } }
  if (guess.date === guess.time) delete guess.time;
  $('#csvMap').innerHTML = `<div class="map">${FIELDS.map(([k, l]) => `<label>${l}<select data-f="${k}"><option value="">—</option>${head.map((h, i) => `<option value="${i}"${guess[k] === i ? ' selected' : ''}>${esc(h || 'Колонка ' + (i + 1))}</option>`).join('')}</select></label>`).join('')}</div>
    <div class="prev scroll"><table><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${csvRows.slice(1, 6).map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>
    <div class="btns"><button class="primary" id="csvGo">Импортировать ${csvRows.length - 1} ${plural(csvRows.length - 1, 'строку', 'строки', 'строк')}</button><button id="csvCancel">Отмена</button></div><p class="sub" id="csvMsg"></p>`;
  $('#csvCancel').onclick = () => { $('#csvMap').innerHTML = ''; $('#csvFile').value = ''; };
  $('#csvGo').onclick = importCsv;
});
async function importCsv() {
  const map = {}; $$('#csvMap [data-f]').forEach(s => { if (s.value !== '') map[s.dataset.f] = +s.value; });
  const msg = $('#csvMsg');
  if (map.ticker == null || map.date == null) { msg.textContent = 'Выбери хотя бы колонки «Дата» и «Тикер».'; return; }
  const key = t => [t.date, t.time, t.ticker, t.entry, t.exit, t.pnl].join('|');
  const have = new Set(T.map(key));
  const items = []; let bad = 0, dup = 0;
  for (const r of csvRows.slice(1)) {
    const g = k => map[k] != null ? r[map[k]] : '';
    const sideRaw = String(g('dir')).toLowerCase();
    const t = {date: normDate(g('date')), time: normTime(map.time != null ? g('time') : g('date')), time2: normTime(g('time2')), ticker: String(g('ticker')).trim().toUpperCase(),
      dir: /short|sell|sld|продаж|шорт|^s$/.test(sideRaw) ? 'short' : 'long', entry: pnum(g('entry')), exit: pnum(g('exit')), qty: pnum(g('qty')), stop: pnum(g('stop')), fees: pnum(g('fees')), pnl: pnum(g('pnl')), notes: String(g('notes') || '').trim(),
      setups: {}, mistakes: [], tags: ['импорт'], createdAt: Date.now(), updatedAt: Date.now()};
    if (t.qty != null) t.qty = Math.abs(t.qty);
    for (const k in t) if (t[k] === null || t[k] === '') delete t[k];
    if (!t.date || !t.ticker || !calc(t).valid) { bad++; continue; }
    if (have.has(key(calc(t)))) { dup++; continue; }
    have.add(key(calc(t))); items.push([null, t]);
  }
  if (!items.length) { msg.textContent = `Нечего импортировать: без нужных данных — ${bad}, дублей — ${dup}.`; return; }
  $('#csvGo').disabled = true;
  try { await writeMany(items, 'Импорт'); msg.textContent = `Готово: ${items.length} ${plural(items.length, 'сделка', 'сделки', 'сделок')}.${bad ? ` Пропущено без данных: ${bad}.` : ''}${dup ? ` Дублей: ${dup}.` : ''} Не забудь разметить сетапы.`; toast(`Импортировано: ${items.length}`); }
  catch (x) { dbErr(x); msg.textContent = 'Импорт прервался — часть сделок могла сохраниться. Повтори: дубли пропустятся.'; }
  $('#csvGo').disabled = false;
}

/* demo data */
async function addDemo() {
  if (!tradesCol) return toast('Хранилище недоступно');
  const btns = $$('#demoAdd,[data-act=demo]'); btns.forEach(b => b.disabled = true);
  const tick = {NVDA: 135, TSLA: 248, AMD: 152, AAPL: 228, META: 585, SPY: 590, QQQ: 505, PLTR: 72};
  const names = Object.keys(tick); let seed = 42; const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const items = []; const d = parseD(nyNow().date); d.setDate(d.getDate() - 1);
  let made = 0;
  while (made < 60) {
    if (d.getDay() === 0 || d.getDay() === 6) { d.setDate(d.getDate() - 1); continue; }
    const n = 1 + Math.floor(R() * 3);
    let losses = 0;
    for (let i = 0; i < n && made < 60; i++) {
      const tk = names[Math.floor(R() * names.length)], base = tick[tk] * (0.95 + R() * .1);
      const mins = Math.floor(Math.pow(R(), 1.8) * 110) + 1 + i * 6;
      const full = R() < .6, late = mins > 60, tilt = losses >= 2;
      const p = (full ? .58 : .36) - (late ? .14 : 0) - (tilt ? .3 : 0);
      const win = R() < p, dir = R() < .55 ? 'long' : 'short', s = dir === 'long' ? 1 : -1;
      const rps = +(base * (.0015 + R() * .002)).toFixed(2), qty = Math.max(1, Math.floor(125 / rps));
      const rmult = win ? .8 + R() * (full && !tilt ? 2.4 : tilt ? .6 : 1.4) : -(R() < .8 ? 1 : 1.2 + R() * .6);
      const entry = +base.toFixed(2), exit = +(entry + s * rmult * rps).toFixed(2), mfe = +(entry + s * (win ? rmult + R() * 1.6 : R() * .9) * rps).toFixed(2), stop = +(entry - s * rps).toFixed(2), target = +(entry + s * 3 * rps).toFixed(2);
      const mistakes = [];
      if (!full && R() < .6) mistakes.push(R() < .5 ? 'Вход без BOS' : 'Ранний вход');
      if (tilt && R() < .7) mistakes.push('Месть рынку');
      if (!win && R() < .2) mistakes.push('Передвинул стоп');
      if (win && rmult < 1.2 && R() < .4) mistakes.push('Рано закрыл');
      const h = 9 + Math.floor((30 + mins) / 60), m = (30 + mins) % 60, hold = 1 + Math.floor(R() * 14), m2 = m + hold;
      items.push([null, {date: ymd(d), time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, time2: `${String(h + Math.floor(m2 / 60)).padStart(2, '0')}:${String(m2 % 60).padStart(2, '0')}`,
        ticker: tk, dir, entry, stop, target, exit, mfe, qty, fees: 1, setups: {sweep: full || R() < .5, bos: full || R() < .3, ob: full ? R() < .6 : R() < .4, fvg: full ? R() < .6 : R() < .3, eq: R() < .5},
        grade: full ? (R() < .5 ? 'A+' : 'A') : (R() < .5 ? 'B' : 'C'), mistakes, emo: tilt ? 'Злость' : EMOS[Math.floor(R() * 4)], tags: [], notes: '', demo: true, createdAt: Date.now(), updatedAt: Date.now()}]);
      if (!win) losses++; else losses = 0;
      made++;
    }
    d.setDate(d.getDate() - 1);
  }
  $('#demoMsg').textContent = 'Добавляю…';
  try { await writeMany(items, 'Демо'); toast('Добавлено 60 демо-сделок'); } catch (x) { dbErr(x); }
  btns.forEach(b => b.disabled = false); renderPrefs();
}
$('#demoAdd').onclick = addDemo;
$('#demoDel').onclick = async () => {
  const b = $('#demoDel');
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Точно удалить все демо?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Удалить демо-сделки'; }, 4000); return; }
  b.dataset.sure = ''; b.textContent = 'Удалить демо-сделки'; b.disabled = true;
  const list = raw.filter(t => t.demo); let i = 0;
  try { for (const t of list) { i++; setSync(`Удаляю демо: ${i} из ${list.length}`); await tradesCol.doc(t.id).delete(); } toast('Демо-сделки удалены'); setSync('сохранено'); } catch (x) { dbErr(x); }
  renderPrefs();
};

/* ============ AI coach: facts here, interpretation from the user's own server (src/coach.js) ============ */
function coachData(scope, {notes = true, diary = true} = {}) {
  const ws = weekStart(nyNow().date);
  let a = scope === 'today' ? todayTrades() : scope === 'all' ? T : scope === 'week' ? T.filter(t => t.date >= ws) : scope === 'lweek' ? T.filter(t => t.date >= addDays(ws, -7) && t.date < ws) : T.slice(-+scope);
  const s = stats(a), lines = a.map(t => [t.date, t.time, t.ticker, t.dir, t.entry ?? '', t.stop ?? '', t.exit ?? '', t.qty ?? '', t.pnl.toFixed(0), t.R == null ? '' : t.R.toFixed(2), SETUPS.filter(([k]) => t.setups[k]).map(([k]) => SHORT[k]).join('+'), t.grade || '', [...t.mistakes, ...t.breaks].join('/'), t.emo || '', notes ? (t.notes || '').replace(/\s+/g, ' ').slice(0, 140) : ''].join(';'));
  const ins = insights(a).map(([, h]) => h.replace(/<[^>]+>/g, ''));
  return {a, text: `Счёт: $${S.account}, риск на сделку ${S.riskPct}%, дневной лимит убытка $${S.maxLoss}, максимум ${S.maxTrades} сделок в день.
Стратегия трейдера: скальпинг акций на 1-минутном графике после открытия Нью-Йорка (9:30 ET). Схема: снятие ликвидности (sweep) → слом структуры (BOS) → вход от ордер-блока (OB) или FVG, желательно в зоне EQ 50%.
Итог по выборке: ${s.n} сделок, P&L $${s.net.toFixed(0)}, винрейт ${pct(s.win)}, средний R ${s.avgR == null ? '—' : s.avgR.toFixed(2)}, profit factor ${s.pf == null ? '—' : s.pf === Infinity ? '∞' : s.pf.toFixed(2)}, макс. просадка $${s.dd.toFixed(0)}.
Автоматические выводы: ${ins.join(' | ') || 'нет'}
Дневниковые записи: ${diary ? (Object.entries(days).filter(([d]) => a.some(t => t.date === d)).slice(-10).map(([d, v]) => `${d}: план «${(v.plan || '').slice(0, 120)}», итог «${(v.review || '').slice(0, 160)}», оценка ${v.mood || '—'}`).join(' || ') || 'нет') : 'не передаются'}
Сделки (дата;время ET;тикер;направление;вход;стоп;выход;акций;P&L $;R;сетап;оценка;ошибки;состояние;заметка):
${lines.join('\n')}`};
}
const FOCUS = {general: 'Сделай общий разбор: 3 главные сильные стороны, 3 главные проблемы с цифрами, и 3 конкретных правила на следующую неделю.',
  mistakes: 'Сфокусируйся на ошибках и дисциплине: какие ошибки повторяются, сколько они стоят, в каких ситуациях возникают (время, состояние, после убытков) и как их предотвратить.',
  timing: 'Сфокусируйся на тайминге: в какие минуты после открытия вход работает, а в какие нет, как влияет время удержания, когда лучше прекращать торговлю.',
  setups: 'Сфокусируйся на сетапах: какие комбинации элементов схемы реально дают преимущество, какие стоит выкинуть, нужен ли EQ, насколько важна оценка сетапа.',
  week: 'Подведи итоги недели: результат по дням, лучший и худший день и почему, соблюдались ли лимиты, какие ошибки повторялись, что из дневниковых записей подтверждается цифрами. В конце — 3 правила на следующую неделю.',
  plan: 'Составь короткий план и набор жёстких правил на завтрашнюю сессию на основе этих данных: когда торговать, какие сетапы брать, когда останавливаться.'};
const SCOPE_NAMES = {20: 'последние 20', 50: 'последние 50', today: 'сегодня', week: 'эта неделя', lweek: 'прошлая неделя', all: 'всё время'};
const coachSubs = [];
initCoach({
  ai: ai ? (messages, {signal, onText}) => ai(messages, {signal, onText}) : null,
  endpoint: aiEndpoint,
  system: `Ты — опытный ментор по дисциплине и исполнению для внутридневного трейдера. Отвечай по-русски, коротко и конкретно, опирайся только на данные ниже и приводи цифры. Не давай инвестиционных рекомендаций и не советуй, какие бумаги покупать или продавать — разбирай исполнение, риск-менеджмент и психологию. Без Markdown-таблиц; используй короткие абзацы и списки с дефисом. Факты, которые ты получаешь, посчитаны программой; если вывод не следует из них, так и скажи.`,
  prompts: FOCUS,
  facts(scope) {
    const {a} = coachData(scope), s = stats(a);
    const cost = group(a, t => t.mistakes).filter(g => g.s.net < 0).sort((x, y) => x.s.net - y.s.net)[0];
    return {a, s, breaks: a.filter(t => t.breaks.length).length, topMistake: cost ? {k: cost.k, net: cost.s.net} : null, scopeName: SCOPE_NAMES[scope] || scope};
  },
  payload(scope, opts) { const d = coachData(scope, opts); return {n: d.a.length, text: d.text, scopeName: SCOPE_NAMES[scope] || scope}; },
  subscribe: fn => coachSubs.push(fn),
  fmt: {money, pct, rf, esc, plural},
  toast, onBusy: b => aiBusy(b)
});
/* ============ motion & atmosphere ============ */
const aiBusy = on => dispatchEvent(new CustomEvent('tj-ai', {detail: on}));
if (reduceMotion) document.documentElement.classList.add('reduce');
// sections are never hidden behind a scroll reveal: the journal is a tool, content must be there at once
$('#themeBtn').onclick = () => {
  const root = document.documentElement, next = (root.dataset.theme || 'dark') === 'dark' ? 'light' : 'dark';
  root.classList.add('theming'); root.dataset.theme = next; try { localStorage.setItem('tj-theme', next); } catch {}
  setTimeout(() => root.classList.remove('theming'), 500); dispatchEvent(new Event('tj-theme'));
  drawEq();
};
$('#addBig').onclick = () => openForm();
let sceneAsked = false;
function loadScene() {
  if (sceneAsked) return; sceneAsked = true;
  // low power or data saver: a still of the bull instead of WebGL (a few dozen KB instead of ~3 MB)
  const c = navigator.connection, lowPower = c?.saveData || /(^|-)2g$/.test(c?.effectiveType || '') || (navigator.deviceMemory && navigator.deviceMemory <= 2) || matchMedia('(prefers-reduced-data: reduce)').matches;
  if (lowPower) { document.documentElement.classList.add('lowpower', 'no3d'); return; }
  const go = () => import('./scene.js').catch(e => { console.warn('3D недоступно', e); document.documentElement.classList.add('no3d'); });
  'requestIdleCallback' in window ? requestIdleCallback(go, {timeout: 1200}) : setTimeout(go, 300);
}

/* ============ boot ============ */
let renderQueued = false;
function schedule() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); }
async function boot() {
  document.documentElement.classList.add('booting');
  route();
  db = localDB(); uid = 'local'; assets = {upload: f => shotStore.put(f)}; sample = ai;
  await shotStore.loadAll();
  profileRef = db.doc(`data/users/${uid}/profile`);
  tradesCol = profileRef.collection('trades'); daysCol = profileRef.collection('days');
  const slow = setTimeout(() => { if (!loaded) setSync('медленно грузится…'); }, 10000);
  profileRef.onSnapshot(s => { if (s.metadata.fromCache && !s.exists) return; if (s.exists) S = {...DEF, ...s.data()}; if (!s.metadata.fromCache) profileLoaded = true; rebuild(); schedule(); }, e => { console.error(e); profileLoaded = true; });
  tradesCol.onSnapshot(s => { raw = s.docs.map(d => ({id: d.id, ...d.data()})); rebuild(); if (!s.metadata.fromCache) { loaded = true; document.documentElement.classList.remove('booting'); clearTimeout(slow); setSync('сохранено в этом браузере'); } else if (raw.length) loaded = true; schedule(); },
    e => { console.error(e); clearTimeout(slow); loaded = true; setSync('ошибка хранилища'); schedule(); });
  daysCol.onSnapshot(s => { const nd = {}; s.docs.forEach(d => nd[d.id] = d.data()); days = nd; if (view === 'calendar') renderCal(); if (view === 'today') renderPlan(); }, e => console.error(e));
}
const nyFmt = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
function tickClock() {
  if (view !== 'today') return;
  const p = Object.fromEntries(nyFmt.formatToParts(new Date()).map(x => [x.type, x.value]));
  const secs = (+p.hour * 3600 + +p.minute * 60 + +p.second) - 34200, wknd = p.weekday === 'Sat' || p.weekday === 'Sun';
  const hms = v => { v = Math.abs(v); const h = Math.floor(v / 3600), m = Math.floor(v % 3600 / 60), s2 = v % 60; return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(s2).padStart(2, '0'); };
  const nd = nyNow().date, hol = HOLIDAYS[nd], len = EARLY[nd] ? 12600 : 23400, d = parseD(nd);
  $('#nyTime').textContent = `${p.hour}:${p.minute}:${p.second}`;
  $('#nyDate').textContent = `${WDL[d.getDay()]}, ${d.getDate()} ${MON_G[d.getMonth()]} ${d.getFullYear()}`;
  $('#sessHours').textContent = EARLY[nd] ? 'Короткий день: 9:30 – 13:00 ET' : 'Сессия: 9:30 – 16:00 ET';
  let title, small = '', c = '';
  if (wknd) { title = 'Рынок закрыт'; small = 'Выходной — время для разбора недели.'; }
  else if (hol) { title = 'Биржа закрыта'; small = `Праздник: ${esc(hol)}.`; }
  else if (secs < 0) { title = `До открытия ${hms(-secs)}`; small = 'Запиши план на сессию, пока рынок спит.'; }
  else if (secs < len) {
    c = 'live'; const m = Math.floor(secs / 60), b = bucketOf({mins: m}), bs = b && stats(T.filter(t => bucketOf(t) === b));
    title = 'Рынок открыт'; small = `${hms(secs)} с открытия · окно ${b}`;
    if (bs && bs.n >= 5) { small += bs.exp > 0 ? ` — <b>твоё прибыльное окно</b> (${money(bs.exp)}/сделку)` : ` — <b>для тебя убыточное</b> (${money(bs.exp)}/сделку)`; c += bs.exp > 0 ? ' best' : ' worst'; }
    if (len - secs < 1800) small += ` · до закрытия ${hms(len - secs)}`;
  } else { title = 'Сессия закрыта'; small = 'Запиши итоги дня в календаре.'; }
  const el = $('#clock'); el.className = 'clock ' + c; el.innerHTML = `<span class="dot"></span>${title}<small>${small}</small>`;
}
setInterval(tickClock, 1000);
setInterval(() => { if (view === 'today' && $('#sheet').hidden) renderToday(); renderHeader(); }, 60000);
boot();
initLayout({toast, onMode: m => { if (m === 'cinematic') loadScene(); }});
if (currentMode() === 'cinematic') loadScene();
initPWA({toast, beforeReload: async () => { flushPlan(); flushDay(); clearTimeout(prefTimer); await prefChain; }});
