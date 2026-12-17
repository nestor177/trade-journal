/* The «Экран» panel: mode, order, size and visibility of the Today blocks. */
import {MODES, WIDGETS, load, save, sanitize, move, presetFor, isDefault} from './layout.js';

const $ = s => document.querySelector(s);
const html = document.documentElement;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let state = load(), onMode = () => {};
const L = () => state.layouts[state.mode];

/* move the page's own sections; FLIP so a reordered block glides to its new place */
function apply({animate = false} = {}) {
  const l = L(), els = {};
  for (const w of WIDGETS) els[w.id] = document.querySelector(`[data-w="${w.id}"]`);
  const before = animate && !calm() && !$('#v-today').hidden ? Object.fromEntries(Object.entries(els).map(([k, e]) => [k, e?.getBoundingClientRect()])) : null;
  html.dataset.mode = state.mode; html.dataset.hero = l.hero;
  try { localStorage.setItem('tj-mode', state.mode); } catch {}
  l.order.forEach((id, i) => { if (els[id]) els[id].style.order = i + 1; });
  for (const w of WIDGETS) {
    const e = els[w.id]; if (!e) continue;
    e.hidden = !!l.hidden[w.id];
    if (w.sizes) e.dataset.size = l.size[w.id] || 'full';
  }
  els.disc?.querySelector('.two')?.classList.toggle('solo', !!l.hidden.ins);
  if (before) for (const [k, e] of Object.entries(els)) {
    const a = before[k]; if (!e || e.hidden || !a || !a.height) continue;
    const b = e.getBoundingClientRect(), dy = a.top - b.top;
    if (Math.abs(dy) > 2) e.animate([{transform: `translateY(${dy}px)`}, {transform: 'none'}], {duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)'});
  }
  $('#modeName').textContent = MODES[state.mode].name + (isDefault(state.mode, l) ? '' : ', настроен');
  for (const r of document.querySelectorAll('input[name="mode"],input[name="mode2"]')) r.checked = r.value === state.mode;
  dispatchEvent(new Event('resize')); // 3D stages re-measure
}

function commit(next, opts) {
  const prevMode = state.mode;
  state = next; save(state); apply(opts); renderList();
  if (state.mode !== prevMode) onMode(state.mode);
}
const setL = (l, opts = {animate: true}) => commit({...state, layouts: {...state.layouts, [state.mode]: sanitize(state.mode, l)}}, opts);

function renderList() {
  const box = $('#wList'); if (!box) return;
  const l = L(), byId = Object.fromEntries(WIDGETS.map(w => [w.id, w]));
  const row = (w, i, n) => `<li data-id="${w.id}" class="${w.child ? 'child' : ''}${l.hidden[w.id] ? ' off' : ''}">
      ${w.child ? '<span class="grip ghost"></span>' : `<span class="grip" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></span>`}
      <div class="wname"><b>${w.name}</b><span class="sub">${w.about}</span></div>
      ${w.sizes ? `<div class="seg size" role="group" aria-label="Размер: ${w.name}"><button type="button" data-s="full" class="${(l.size[w.id] || 'full') === 'full' ? 'on' : ''}" aria-pressed="${(l.size[w.id] || 'full') === 'full'}">Крупно</button><button type="button" data-s="compact" class="${l.size[w.id] === 'compact' ? 'on' : ''}" aria-pressed="${l.size[w.id] === 'compact'}">Компактно</button></div>` : '<span></span>'}
      ${w.child ? '<span></span><span></span>' : `<button type="button" class="icon mv" data-by="-1" aria-label="Выше: ${w.name}" ${i === 0 ? 'disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg></button><button type="button" class="icon mv" data-by="1" aria-label="Ниже: ${w.name}" ${i === n - 1 ? 'disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button>`}
      <label class="toggle sw"><input type="checkbox" ${l.hidden[w.id] ? '' : 'checked'} aria-label="Показывать: ${w.name}"></label>
    </li>`;
  const out = [];
  l.order.forEach((id, i) => { out.push(row(byId[id], i, l.order.length)); for (const c of WIDGETS.filter(c => c.child === id)) out.push(row(c, i, l.order.length)); });
  box.innerHTML = out.join('');
  $('#heroBig').checked = l.hero === 'full';
  $('#heroBigLbl').textContent = state.mode === 'cinematic' ? 'Большая шапка с 3D-быком' : 'Большая шапка';
  $('#layoutReset').disabled = isDefault(state.mode, l);
}

/* pointer drag by the grip; the arrow buttons do the same from the keyboard */
function drag(e) {
  const li = e.target.closest('li'), box = $('#wList');
  if (!li || li.classList.contains('child') || !e.target.closest('.grip')) return;
  e.preventDefault(); li.setPointerCapture(e.pointerId); li.classList.add('lift');
  const y0 = e.clientY; let target = null;
  const tops = () => [...box.querySelectorAll('li:not(.child)')];
  const mv = ev => {
    li.style.transform = `translateY(${ev.clientY - y0}px)`;
    const mid = ev.clientY, rows = tops().filter(r => r !== li);
    target = rows.findIndex(r => { const b = r.getBoundingClientRect(); return mid < b.top + b.height / 2; });
    if (target < 0) target = rows.length;
  };
  const up = () => {
    li.removeEventListener('pointermove', mv); li.removeEventListener('pointerup', up); li.removeEventListener('pointercancel', up);
    li.classList.remove('lift'); li.style.transform = '';
    if (target == null) return;
    const order = L().order.filter(id => id !== li.dataset.id); order.splice(target, 0, li.dataset.id);
    setL({...L(), order});
  };
  li.addEventListener('pointermove', mv); li.addEventListener('pointerup', up); li.addEventListener('pointercancel', up);
}

function openPanel() {
  const d = $('#layoutDlg'); renderList();
  d.showModal(); d.classList.remove('closing');
}
function closePanel() {
  const d = $('#layoutDlg'); if (!d.open) return;
  if (calm()) { d.close(); return; }
  d.classList.add('closing');
  setTimeout(() => { d.close(); d.classList.remove('closing'); }, 180);
}

export function initLayout(cb) {
  onMode = cb.onMode || onMode;
  apply();
  $('#layoutBtn').onclick = openPanel;
  $('#layoutBtn2').onclick = openPanel;
  $('#layoutDone').onclick = closePanel; $('#layoutX').onclick = closePanel;
  $('#layoutDlg').addEventListener('cancel', e => { e.preventDefault(); closePanel(); });
  // backdrop click closes; a drag that ends on a re-rendered row also lands on the dialog, so check the point
  $('#layoutDlg').addEventListener('click', e => {
    if (e.target !== e.currentTarget || !e.detail) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closePanel();
  });
  $('#layoutReset').onclick = () => setL(presetFor(state.mode));
  $('#heroBig').onchange = e => setL({...L(), hero: e.target.checked ? 'full' : 'compact'});
  for (const r of document.querySelectorAll('input[name="mode"],input[name="mode2"]')) r.onchange = e => { if (e.target.checked) { commit({...state, mode: e.target.value}, {animate: false}); cb.toast?.(`Режим: ${MODES[state.mode].name}`); } };
  const box = $('#wList');
  box.addEventListener('pointerdown', drag);
  box.addEventListener('click', e => {
    const li = e.target.closest('li'); if (!li) return; const id = li.dataset.id;
    const mv = e.target.closest('.mv'), sz = e.target.closest('.size button');
    if (mv) { setL(move(L(), id, +mv.dataset.by)); box.querySelector(`li[data-id="${id}"] .mv[data-by="${mv.dataset.by}"]:not(:disabled)`)?.focus() || box.querySelector(`li[data-id="${id}"] .mv:not(:disabled)`)?.focus(); }
    if (sz) setL({...L(), size: {...L().size, [id]: sz.dataset.s}});
  });
  box.addEventListener('change', e => {
    const li = e.target.closest('li'); if (!li || !e.target.matches('.sw input')) return;
    const hidden = {...L().hidden}; if (e.target.checked) delete hidden[li.dataset.id]; else hidden[li.dataset.id] = true;
    setL({...L(), hidden});
    box.querySelector(`li[data-id="${li.dataset.id}"] .sw input`)?.focus();
  });
}
export const currentMode = () => state.mode;
