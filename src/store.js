// Everything the journal keeps lives in this browser: trades, settings and day notes in
// localStorage (a small document store with the same doc/collection/onSnapshot shape the
// app was written against), chart screenshots as blobs in IndexedDB. Nothing leaves the device.

const KEY = 'tj-store-v1';
const LEGACY = 'tj-mock-v1'; // the local test store of the artifact version, same shape

export function localDB() {
  let store = {};
  const load = () => {
    try { store = JSON.parse(localStorage.getItem(KEY) || 'null') || JSON.parse(localStorage.getItem(LEGACY) || '{}'); }
    catch { store = {}; }
  };
  load();
  const subs = new Set();
  const notify = () => setTimeout(() => subs.forEach(f => f()), 0);
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(store)); }
    catch (e) { const err = new Error('Хранилище браузера переполнено'); err.code = 'quota'; err.cause = e; throw err; }
    notify();
  };
  // another tab of the journal wrote something: pick it up
  addEventListener('storage', e => { if (e.key === KEY) { load(); notify(); } });
  const snap = p => ({id: p.split('/').pop(), exists: p in store, data: () => store[p], metadata: {fromCache: false, hasPendingWrites: false}});
  const docRef = p => ({id: p.split('/').pop(), path: p,
    get: async () => snap(p),
    set: async d => { store[p] = JSON.parse(JSON.stringify(d)); save(); },
    update: async d => { store[p] = {...store[p], ...JSON.parse(JSON.stringify(d))}; save(); },
    delete: async () => { delete store[p]; save(); },
    onSnapshot(n) { const f = () => n(snap(p)); subs.add(f); setTimeout(f, 0); return () => subs.delete(f); },
    collection: c => colRef(p + '/' + c)});
  const colRef = c => {
    const list = () => Object.keys(store).filter(k => k.startsWith(c + '/') && k.split('/').length === c.split('/').length + 1).sort().map(snap);
    return {path: c, doc: id => docRef(c + '/' + (id || 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8))),
      get: async () => { const docs = list(); return {docs, size: docs.length, empty: !docs.length, metadata: {fromCache: false}}; },
      onSnapshot(n) { const f = () => { const docs = list(); n({docs, size: docs.length, empty: !docs.length, metadata: {fromCache: false}}); }; subs.add(f); setTimeout(f, 0); return () => subs.delete(f); }};
  };
  return {doc: docRef, collection: colRef, bytes: () => (localStorage.getItem(KEY) || '').length * 2};
}

/* ---------- screenshots: blobs in IndexedDB, keyed by id ---------- */
let dbp = null;
const idb = () => dbp ||= new Promise((res, rej) => {
  const r = indexedDB.open('tj-shots', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('shots');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => {
  const db = await idb();
  return new Promise((res, rej) => { const t = db.transaction('shots', mode), s = t.objectStore('shots'), out = fn(s); t.oncomplete = () => res(out?.result); t.onerror = () => rej(t.error); });
};
export const shotStore = {
  urls: {},
  async put(blob, id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)) {
    await tx('readwrite', s => s.put(blob, id));
    this.urls[id] = URL.createObjectURL(blob);
    return {id, url: this.urls[id]};
  },
  async get(id) { return tx('readonly', s => s.get(id)); },
  async loadAll() {
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const t = db.transaction('shots', 'readonly'), c = t.objectStore('shots').openCursor();
        c.onsuccess = () => { const cur = c.result; if (!cur) return; if (!this.urls[cur.key]) this.urls[cur.key] = URL.createObjectURL(cur.value); cur.continue(); };
        t.oncomplete = res; t.onerror = () => rej(t.error);
      });
    } catch (e) { console.warn('screenshots unavailable', e); }
    return this.urls;
  },
  async del(id) { await tx('readwrite', s => s.delete(id)); if (this.urls[id]) URL.revokeObjectURL(this.urls[id]); delete this.urls[id]; },
  has(id) { return !!this.urls[id]; }
};
export const blobToDataUrl = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
export const dataUrlToBlob = async u => (await fetch(u)).blob();

/* ---------- AI review: only through a backend you run yourself ----------
   GitHub Pages is static, so a model API key can never live here. Set VITE_AI_ENDPOINT at build
   time to a server of yours that accepts POST {messages:[{role,content}], images?:[dataUrl]} and
   answers {text}. Without it the AI screens show a clear "not connected" state and never invent text. */
const AI_URL = import.meta.env.VITE_AI_ENDPOINT || '';
export const aiConfigured = !!AI_URL;
export const aiEndpoint = AI_URL;
/* The server may answer JSON {text} in one piece, or stream plain text (text/plain or
   text/event-stream with "data:" lines); streamed text shows up as it arrives. */
export const ai = AI_URL ? async (input, {signal, images, onText} = {}) => {
  const messages = typeof input === 'string' ? [{role: 'user', content: input}] : input;
  let res;
  try { res = await fetch(AI_URL, {method: 'POST', headers: {'content-type': 'application/json', accept: 'application/json, text/plain, text/event-stream'}, body: JSON.stringify({messages, images}), signal}); }
  catch (e) { if (e?.name === 'AbortError') throw e; const err = new Error('network'); err.code = 'unavailable'; throw err; }
  if (res.status === 429) { const err = new Error('rate'); err.code = 'rate_limited'; throw err; }
  if (!res.ok) { const err = new Error('http ' + res.status); err.code = 'unavailable'; throw err; }
  const type = res.headers.get('content-type') || '';
  let text = '';
  if (res.body && /^text\/(plain|event-stream)/.test(type)) {
    const sse = type.startsWith('text/event-stream'), rd = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const {value, done} = await rd.read(); if (done) break;
      if (!sse) text += value;
      else { buf += value; const parts = buf.split('\n'); buf = parts.pop(); for (const l of parts) if (l.startsWith('data:') && l.slice(5).trim() !== '[DONE]') text += l.slice(5).replace(/^ /, '').replace(/\\n/g, '\n'); }
      onText?.(text);
    }
  } else { const body = await res.json().catch(() => ({})); text = typeof body.text === 'string' ? body.text : ''; }
  if (!text.trim()) { const err = new Error('empty'); err.code = 'empty'; throw err; }
  return {text};
} : null;
