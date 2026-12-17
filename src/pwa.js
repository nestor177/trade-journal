/* Installable app: service worker registration, safe updates, install interface, network state.
   Nothing here touches journal data. */
const BASE = import.meta.env.BASE_URL;
const $ = s => document.querySelector(s);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isMacSafari = /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua) && !isIOS;
const isAndroid = /Android/.test(ua);

let deferred = null, reg = null, wantReload = false, ctx = null;

export function platform() { return isIOS ? 'ios' : isMacSafari ? 'mac-safari' : isAndroid ? 'android' : 'desktop'; }

function renderApp() {
  const st = $('#appState'); if (!st) return;
  const on = standalone();
  document.documentElement.classList.toggle('standalone', on);
  st.innerHTML = on
    ? '<span class="pill ok"><i></i>Установлено</span> Дневник открыт как приложение.' + (isIOS || isMacSafari ? ' У него своё хранилище, отдельно от браузера: сделки переносятся резервной копией.' : ' Данные те же, что и в браузере на этом устройстве.')
    : deferred
      ? '<span class="pill"><i></i>Можно установить</span> Дневник откроется в своём окне, без вкладок, и будет работать без интернета.'
      : '<span class="pill"><i></i>Открыто в браузере</span> Установи дневник как приложение: своё окно, иконка в Dock или на экране «Домой», работа без сети.';
  $('#installBtn').hidden = on || !deferred;
  $('#installTop').hidden = on || !deferred || localStorage.getItem('tj-install-dismissed') === '1';
  const p = platform();
  for (const d of document.querySelectorAll('#howto details')) d.open = !on && d.dataset.p === p;
  $('#howto').hidden = on;
}

async function install() {
  if (!deferred) return;
  deferred.prompt();
  const {outcome} = await deferred.userChoice.catch(() => ({outcome: 'dismissed'}));
  deferred = null;
  if (outcome === 'accepted') ctx.toast('Дневник установлен');
  else localStorage.setItem('tj-install-dismissed', '1');
  renderApp();
}

function showUpdate() {
  const bar = $('#updBar'); if (!bar || !reg?.waiting) return;
  bar.hidden = false; $('#updBtn').hidden = false;
}
async function applyUpdate() {
  if (!reg?.waiting) return;
  // never reload under an open trade form: the user would lose what they typed
  if (!$('#sheet').hidden) { ctx.toast('Сначала сохрани или закрой сделку, потом обнови'); return; }
  await ctx.beforeReload?.();
  wantReload = true;
  reg.waiting.postMessage('skip-waiting');
}

function net() {
  const off = !navigator.onLine;
  document.documentElement.classList.toggle('offline', off);
  const el = $('#net'); if (el) el.hidden = !off;
}

export function initPWA(c) {
  ctx = c;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; renderApp(); });
  addEventListener('appinstalled', () => { deferred = null; renderApp(); });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', renderApp);
  $('#installBtn').onclick = install;
  $('#installTop').onclick = install;
  $('#updBtn').onclick = applyUpdate;
  $('#updNow').onclick = applyUpdate;
  $('#updLater').onclick = () => { $('#updBar').hidden = true; };
  addEventListener('online', () => { net(); ctx.toast('Сеть снова есть'); });
  addEventListener('offline', () => { net(); ctx.toast('Нет сети. Дневник работает: всё сохраняется на этом устройстве.'); });
  net(); renderApp();
  $('#appVer').textContent = `Версия от ${new Date(__APP_BUILD__ + 'T12:00').toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', year: 'numeric'})}`;

  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (wantReload) location.reload(); });
  navigator.serviceWorker.register(BASE + 'sw.js', {scope: BASE}).then(r => {
    reg = r;
    if (r.waiting && navigator.serviceWorker.controller) showUpdate();
    r.addEventListener('updatefound', () => {
      const w = r.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate(); });
    });
    // look for a new deploy when the app comes back to the foreground, at most hourly
    let lastCheck = Date.now();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastCheck > 36e5) { lastCheck = Date.now(); r.update().catch(() => {}); } });
  }).catch(e => console.warn('service worker', e));
}
