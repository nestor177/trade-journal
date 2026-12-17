/* Cross-device sync: the architecture, switched off.
   Nothing here talks to a network. No adapter is registered, no key exists in this file, and the
   app never imports a backend SDK. See docs/SYNC.md for the evaluation and the plan.

   The contract any future backend must meet:
     - it stores only ciphertext: records are sealed in the browser with a key derived from a
       passphrase the server never sees (end-to-end encryption);
     - it only needs a public, rate-limited client key (e.g. a Supabase anon key protected by
       row-level security); a private/service key must never reach the frontend;
     - nothing is deleted on another device without the user seeing it: deletions travel as
       tombstones and both-sides edits surface as conflicts.

   Adapter shape:
     {id, name,
      connect({onAuth}) -> {userId},              // sign-in owned by the provider's own flow
      pull(sinceIso) -> [{id, kind, sealed, updatedAt, deleted}],
      push([{id, kind, sealed, updatedAt, deleted}]) -> void,
      exportAll() -> same as pull(null),           // the user's right to take their data
      deleteAll() -> void,                         // and to erase it from the server
      disconnect() -> void} */

export const SYNC_ENABLED = false;
export const adapters = Object.freeze({});

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/* passphrase → AES-GCM key; the salt is stored next to the data, the passphrase nowhere */
export async function deriveKey(passphrase, salt, iterations = 310000) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'PBKDF2', hash: 'SHA-256', salt: typeof salt === 'string' ? unb64(salt) : salt, iterations}, base, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}
export const newSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));

export async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, enc.encode(JSON.stringify(obj))));
  return {v: 1, iv: b64(iv), ct: b64(ct)};
}
export async function unseal(key, s) {
  if (!s || s.v !== 1) throw new Error('unknown envelope');
  const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: unb64(s.iv)}, key, unb64(s.ct));
  return JSON.parse(dec.decode(pt));
}

/* Decide what moves, from per-record timestamps. local and remote: Map id -> {updatedAt, deleted}.
   lastSync: when the two sides last agreed. Pure, so the rules are tested without a server. */
export function planSync(local, remote, lastSync = '') {
  const push = [], pull = [], conflicts = [], removals = [];
  for (const id of new Set([...local.keys(), ...remote.keys()])) {
    const l = local.get(id), r = remote.get(id);
    if (l && !r) { push.push(id); continue; }
    if (r && !l) { (r.deleted ? null : pull.push(id)); continue; }
    if (l.updatedAt === r.updatedAt && !!l.deleted === !!r.deleted) continue;
    const lc = l.updatedAt > lastSync, rc = r.updatedAt > lastSync;
    if (lc && rc) conflicts.push(id);                 // both edited since the last sync: the user decides
    else if (rc) (r.deleted ? removals : pull).push(id); // a deletion from elsewhere is shown, never applied silently
    else if (lc) push.push(id);
  }
  return {push, pull, conflicts, removals};
}
