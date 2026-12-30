// Speicher: Claude-Datenbank oder Firebase (über `connect`), sonst localStorage.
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
/** `connect` liefert eine Datenbank oder null; ohne `connect` gilt die Claude-Datenbank, falls es sie gibt. */
export async function init(cb, connect) {
  notify = cb;
  const open = connect || (window.claude?.use ? () => window.claude.use('db') : null);
  if (!open) return;
  status.mode = 'connecting'; status.ready = Object.keys(docs).length > 0;
  const timer = setTimeout(() => { status.late = true; notify(); }, 10000);
  try { db = await open(); } catch { db = null; }
  // Ohne Firebase-Verbindung keine leere Saison anbieten: sie würde später die echte überschreiben.
  if (!db) { clearTimeout(timer); status.mode = 'offline'; status.ready = !connect || Object.keys(docs).length > 0; status.late = !status.ready; notify(); return; }
  status.mode = 'online';
  for (const col of COLS) db.collection(col).onSnapshot(snap => {
    if (snap.metadata.fromCache && !snap.docs.length) return;
    for (const p in remote) if (p.startsWith(col + '/')) delete remote[p];
    for (const d of snap.docs) remote[col + '/' + d.id] = d.data();
    if (!snap.metadata.fromCache) seen.add(col);
    if (seen.size === COLS.length) { clearTimeout(timer); status.late = false; status.ready = true; merge(); flush(); notify(); }
  }, () => { clearTimeout(timer); status.mode = 'offline'; status.ready = !connect || Object.keys(docs).length > 0; status.late = !status.ready; notify(); });
}

const BACKUP = 'krone-local-backup', CLOUD = 'krone-cloud';
/** Beim ersten Wechsel auf die gemeinsame Speicherung: bisherige Gerätedaten beiseitelegen, nicht vermischen. */
export function enterCloud() {
  try {
    if (localStorage.getItem(CLOUD)) return;
    if (Object.keys(docs).length) localStorage.setItem(BACKUP, JSON.stringify(docs));
    localStorage.setItem(CLOUD, '1');
  } catch { return; }
  docs = {}; save(CACHE, docs);
}
export const backup = () => { const b = load(BACKUP); return b['krone/meta'] ? b : null; };
/** Abmelden: Kopie auf diesem Gerät entfernen. */
export function forget() { docs = {}; outbox = {}; save(CACHE, docs); save(OUT, outbox); }
