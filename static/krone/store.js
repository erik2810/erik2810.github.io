// Speicher: Claude-Datenbank, falls vorhanden, sonst localStorage.
// Jede Eingabe liegt zuerst lokal im Postausgang, damit bei schlechtem Netz nichts verloren geht.
const CACHE = 'krone-cache', OUT = 'krone-outbox', COLS = ['krone', 'matches'];
const load = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ohne lokalen Speicher weiter */ } };

let docs = load(CACHE), outbox = load(OUT), remote = {}, db = null, notify = () => {}, busy = false;
const seen = new Set();
export const status = { mode: 'local', ready: true, readOnly: false, late: false };

const isNew = (path) => !remote[path] || (outbox[path].t || 0) >= (remote[path].t || 0);
function merge() {
  docs = { ...remote };
  for (const p in outbox) { if (!isNew(p)) { delete outbox[p]; continue; } if (outbox[p].gone) delete docs[p]; else docs[p] = outbox[p]; }
  save(CACHE, docs); save(OUT, outbox);
}
export const all = () => docs;
export function put(path, data) {
  if (status.readOnly) { notify('readonly'); return; }
  const d = { ...data, t: Date.now() };
  docs = { ...docs, [path]: d }; save(CACHE, docs);
  if (status.mode !== 'local') { outbox[path] = d; save(OUT, outbox); flush(); }
  notify();
}
export function remove(path) {
  if (status.readOnly) { notify('readonly'); return; }
  docs = { ...docs }; delete docs[path]; save(CACHE, docs);
  if (status.mode !== 'local') { outbox[path] = { gone: true, t: Date.now() }; save(OUT, outbox); flush(); }
  notify();
}
async function flush() {
  if (busy || !db || status.mode !== 'online' || seen.size < COLS.length) return;
  busy = true;
  let wait = 0;
  while (!wait) {
    const path = Object.keys(outbox)[0];
    if (!path) break;
    const d = outbox[path];
    try {
      if (d.gone) await db.doc(path).delete(); else await db.doc(path).set(d);
      if (d.gone) delete remote[path]; else remote[path] = d;
      if (outbox[path] === d) delete outbox[path];
      save(OUT, outbox);
    } catch (e) {
      if (e?.code === 'invalid_argument') { outbox = {}; status.readOnly = true; merge(); notify('readonly'); break; }
      if (['revoked', 'not_granted', 'capability_disabled', 'quota_exceeded'].includes(e?.code)) { status.mode = 'offline'; break; }
      wait = 3000 + Math.random() * 2000;
    }
  }
  busy = false; notify();
  if (wait) setTimeout(flush, wait);
}
export const pending = () => Object.keys(outbox).length;
export async function init(cb) {
  notify = cb;
  if (!window.claude?.use) return;
  status.mode = 'connecting'; status.ready = Object.keys(docs).length > 0;
  const timer = setTimeout(() => { status.late = true; notify(); }, 10000);
  try { db = await window.claude.use('db'); } catch { db = null; }
  if (!db) { clearTimeout(timer); status.mode = 'offline'; status.ready = true; notify(); return; }
  status.mode = 'online';
  for (const col of COLS) db.collection(col).onSnapshot(snap => {
    if (snap.metadata.fromCache && !snap.docs.length) return;
    for (const p in remote) if (p.startsWith(col + '/')) delete remote[p];
    for (const d of snap.docs) remote[col + '/' + d.id] = d.data();
    if (!snap.metadata.fromCache) seen.add(col);
    if (seen.size === COLS.length) { clearTimeout(timer); status.late = false; status.ready = true; merge(); flush(); notify(); }
  }, () => { clearTimeout(timer); status.mode = 'offline'; status.ready = true; notify(); });
}
