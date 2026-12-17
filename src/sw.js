/* Service worker of the journal. Built into dist/sw.js by vite.config.js, which fills in the
   version and the shell list.
   - It caches the application only: code, styles, fonts, icons, the 3D files.
   - It never stores trades, notes, screenshots or backups: those live in localStorage and
     IndexedDB and never travel over the network. Only same-origin GET requests are handled;
     anything else (an AI server, a POST) goes straight to the network untouched.
   - A new version waits until the user presses "Обновить" in the app, so nothing reloads
     under an open form. */
const VERSION = '__VERSION__';
const SHELL = __SHELL__;
const SHELL_CACHE = 'tj-shell-' + VERSION;
const RT_CACHE = 'tj-runtime-' + VERSION;
const scope = new URL(self.registration.scope);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL.map(u => new URL(u, scope).href))));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('tj-') && k !== SHELL_CACHE && k !== RT_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  if (e.data === 'skip-waiting') self.skipWaiting();
  if (e.data === 'version') e.source?.postMessage({version: VERSION});
});

// files worth keeping once fetched: hashed build output, fonts, models, environment map, icons
const cacheable = p => /\/(assets|models|env|icons|brand)\//.test(p) || /\.(woff2|glb|hdr|svg|png)$/.test(p);

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  // pages: network first so a reload picks up a new deploy, the cached shell when offline
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) (await caches.open(SHELL_CACHE)).put(new URL('./', scope).href, res.clone());
        return res;
      } catch {
        return (await caches.match(new URL("./", scope).href, {ignoreVary: true})) || new Response('Нет сети', {status: 503, headers: {'content-type': 'text/plain; charset=utf-8'}});
      }
    })());
    return;
  }

  if (!cacheable(url.pathname) && !SHELL.some(u => new URL(u, scope).pathname === url.pathname)) return;
  e.respondWith((async () => {
    const hit = await caches.match(req, {ignoreSearch: true, ignoreVary: true});
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') (await caches.open(RT_CACHE)).put(req, res.clone());
    return res;
  })());
});
