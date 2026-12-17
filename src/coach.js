/* «Разбор ИИ»: facts computed here, in the browser, and the model's reading of them, never mixed.
   Nothing leaves the device until the user has seen what will be sent and allowed it. Without a
   configured endpoint the screen says so and generates nothing. */

const $ = s => document.querySelector(s);
const CONSENT = 'tj-ai-consent-v1', HIST = 'tj-ai-chat-v1';
const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

let ctx, log = readJSON(HIST, []), ctl = null, busy = false, pending = null;

export const consent = () => readJSON(CONSENT, null);
const host = () => { try { return new URL(ctx.endpoint).host; } catch { return 'твой сервер'; } };
const saveLog = () => { try { localStorage.setItem(HIST, JSON.stringify(log.slice(-60))); } catch {} };
const time = ts => new Date(ts).toLocaleString('ru-RU', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});

/* ---------- facts: deterministic, the same numbers as Analytics ---------- */
function renderFacts() {
  const {a, s, breaks, topMistake, scopeName} = ctx.facts($('#aScope').value);
  const {money, pct, rf, esc} = ctx.fmt;
  $('#aFacts').innerHTML = !a.length ? `<p class="sub">В выборке «${esc(scopeName)}» сделок нет.</p>` : `
    <dl class="facts">
      <div><dt>Сделок</dt><dd>${s.n}</dd></div>
      <div><dt>Итог</dt><dd class="${s.net >= 0 ? 'win-t' : 'loss'}">${money(s.net)}</dd></div>
      <div><dt>Винрейт</dt><dd>${pct(s.win)}</dd></div>
      <div><dt>Средний R</dt><dd>${s.avgR == null ? '—' : rf(s.avgR)}</dd></div>
      <div><dt>Profit factor</dt><dd>${s.pf == null ? '—' : s.pf === Infinity ? '∞' : s.pf.toFixed(2).replace('.', ',')}</dd></div>
      <div><dt>Макс. просадка</dt><dd>${money(-s.dd)}</dd></div>
      <div><dt>Нарушения лимитов</dt><dd>${breaks}</dd></div>
      <div><dt>Дороже всего обходится</dt><dd>${topMistake ? `${esc(topMistake.k)} <span class="sub">${money(topMistake.net)}</span>` : '—'}</dd></div>
    </dl>`;
}

/* ---------- conversation ---------- */
function bubble(m, i) {
  const {esc} = ctx.fmt;
  if (m.role === 'user') return `<li class="msg me"><div class="who">Ты · ${time(m.at)}${m.scope ? ` · ${esc(m.scope)}` : ''}</div><div class="body">${esc(m.content)}</div></li>`;
  const state = m.state || 'done';
  return `<li class="msg ai ${state}" data-i="${i}">
    <div class="who"><span class="chip ai">Интерпретация ИИ</span> ${time(m.at)}</div>
    <div class="body">${state === 'thinking' ? '<span class="dots" aria-label="Думаю"><i></i><i></i><i></i></span>' : esc(m.content)}</div>
    ${state === 'error' || state === 'stopped' ? `<div class="msgfoot"><span class="${state === 'error' ? 'loss' : 'sub'}">${esc(m.note || '')}</span><button type="button" class="retry">Повторить</button></div>` : ''}
    ${state === 'done' ? '<p class="disclaim">Это мнение модели по твоим цифрам, а не факт и не торговая рекомендация. Сверяй с блоком «Факты».</p>' : ''}
  </li>`;
}
function renderLog({scroll = true} = {}) {
  const box = $('#aLog');
  box.innerHTML = log.length ? log.map(bubble).join('') : '<li class="msg empty">Выбери тему разбора или задай свой вопрос. Перед первой отправкой я покажу, какие данные уйдут на сервер.</li>';
  $('#aClear').hidden = !log.length || busy;
  if (scroll) box.scrollTop = box.scrollHeight;
}
function setBusy(b) {
  busy = b;
  $('#aGo').disabled = $('#aAsk').disabled = b; $('#aStop').hidden = !b;
  ctx.onBusy?.(b); $('#aClear').hidden = !log.length || b;
}

async function send(prompt, {scopeVal, focusLabel, question}) {
  const c = consent();
  if (!c) { pending = {prompt, scopeVal, focusLabel, question}; showPerm(scopeVal); return; }
  const data = ctx.payload(scopeVal, {notes: c.notes, diary: c.diary});
  if (!data.n) { ctx.toast('В выбранной выборке нет сделок'); return; }
  const history = log.filter(m => m.role === 'user' || m.state === 'done').map(m => ({role: m.role === 'user' ? 'user' : 'assistant', content: m.wire || m.content}));
  const wire = (history.length ? '' : ctx.system + '\n\n') + 'Задача: ' + prompt + '\n\nДанные:\n' + data.text;
  log.push({role: 'user', content: question || focusLabel, wire, at: Date.now(), scope: data.scopeName});
  const ai = {role: 'assistant', content: '', at: Date.now(), state: 'thinking', retry: {prompt, scopeVal, focusLabel, question}};
  log.push(ai); renderLog(); setBusy(true);
  ctl?.abort(); ctl = new AbortController();
  const li = () => $(`#aLog li[data-i="${log.indexOf(ai)}"]`);
  try {
    const r = await ctx.ai([...history, {role: 'user', content: wire}], {signal: ctl.signal, onText: text => {
      ai.state = 'streaming'; ai.content = text;
      const el = li(); if (el) { el.className = 'msg ai streaming'; el.querySelector('.body').textContent = text; $('#aLog').scrollTop = $('#aLog').scrollHeight; }
    }});
    ai.content = r.text; ai.state = 'done';
  } catch (x) {
    if (x?.name === 'AbortError') { ai.state = 'stopped'; ai.note = 'Остановлено.'; }
    else { ai.state = 'error'; ai.note = x?.code === 'rate_limited' ? 'Сервер просит подождать: слишком много запросов. Попробуй через минуту.' : x?.code === 'empty' ? 'Сервер ответил пустым текстом.' : !navigator.onLine ? 'Нет сети. Разбор работает только онлайн.' : `Сервер ${host()} не ответил.`; }
  } finally { setBusy(false); saveLog(); renderLog(); }
}

/* ---------- permission: shown before the first send, revocable in place ---------- */
function showPerm(scopeVal) {
  const c = consent() || {notes: false, diary: false};
  const box = $('#aPerm');
  $('#pNotes').checked = c.notes; $('#pDiary').checked = c.diary;
  const sum = () => { const d = ctx.payload(scopeVal, {notes: $('#pNotes').checked, diary: $('#pDiary').checked}); $('#pWhat').textContent = `${d.n} ${ctx.fmt.plural(d.n, 'сделка', 'сделки', 'сделок')} (${d.scopeName}): дата, время, тикер, направление, цены, объём, P&L, R, сетап, оценка, ошибки. Плюс настройки риска и итоговые цифры. Примерно ${Math.max(1, Math.round(d.text.length / 1024))} КБ текста.`; };
  $('#pNotes').onchange = $('#pDiary').onchange = sum; sum();
  $('#pHost').textContent = host();
  box.hidden = false; $('#pAllow').focus();
}
function allow() {
  localStorage.setItem(CONSENT, JSON.stringify({notes: $('#pNotes').checked, diary: $('#pDiary').checked, at: Date.now(), host: host()}));
  $('#aPerm').hidden = true; renderConsent();
  if (pending) { const p = pending; pending = null; send(p.prompt, p); }
}
function renderConsent() {
  const c = consent();
  $('#aConsent').innerHTML = c ? `Отправка разрешена ${time(c.at)}: сделки${c.notes ? ', заметки к сделкам' : ''}${c.diary ? ', дневник дня' : ''}. <button type="button" class="linkbtn" id="aRevoke">Отозвать</button>` : 'Перед отправкой спрошу разрешение.';
  $('#aRevoke')?.addEventListener('click', () => { localStorage.removeItem(CONSENT); renderConsent(); ctx.toast('Разрешение отозвано: без него в ИИ ничего не уходит'); });
}

export function initCoach(c) {
  ctx = c;
  $('#aScope').addEventListener('change', renderFacts);
  ctx.subscribe(renderFacts);
  renderFacts();
  if (!ctx.ai) { $('#aChat').classList.add('off'); return; }
  $('#aOffline').hidden = true; $('#aConn').innerHTML = `<span class="pill ok"><i></i>Подключено</span> <span class="sub">${host()}</span>`;
  renderLog(); renderConsent();
  const focus = () => [$('#aFocus').value, $('#aFocus').selectedOptions[0].textContent];
  $('#aGo').onclick = () => { const [k, label] = focus(); send(ctx.prompts[k], {scopeVal: $('#aScope').value, focusLabel: label}); };
  const askQ = () => { const q = $('#aQ').value.trim(); if (!q) return; $('#aQ').value = ''; send('Ответь на вопрос трейдера: ' + q, {scopeVal: $('#aScope').value, question: q}); };
  $('#aAsk').onclick = askQ; $('#aQ').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) askQ(); });
  $('#aStop').onclick = () => ctl?.abort();
  $('#pAllow').onclick = allow;
  $('#pCancel').onclick = () => { pending = null; $('#aPerm').hidden = true; };
  $('#aLog').addEventListener('click', e => {
    const b = e.target.closest('.retry'); if (!b || busy) return;
    const i = +b.closest('li').dataset.i, m = log[i]; if (!m?.retry) return;
    log.splice(i - 1, 2); send(m.retry.prompt, m.retry);
  });
  $('#aClear').onclick = () => {
    const b = $('#aClear');
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Точно очистить?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Очистить историю'; }, 4000); return; }
    b.dataset.sure = ''; b.textContent = 'Очистить историю'; log = []; saveLog(); renderLog();
  };
  addEventListener('offline', () => { $('#aGo').disabled = $('#aAsk').disabled = true; });
  addEventListener('online', () => { if (!busy) $('#aGo').disabled = $('#aAsk').disabled = false; });
}
/* the per-trade review asks through the same permission */
export function hasConsent() { return !!consent(); }
