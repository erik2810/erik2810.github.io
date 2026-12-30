// Firebase-Anbindung: Anmeldung mit Gruppenpasswort und Firestore in der Form, die store.js erwartet.
const SDK = 'https://www.gstatic.com/firebasejs/12.14.0/firebase-';
const LOST = { 'permission-denied': 'not_granted', unauthenticated: 'not_granted', 'invalid-argument': 'quota_exceeded' };
const wrap = e => ({ code: LOST[e?.code] || 'unavailable', message: e?.message });

export function adapter(fs, db) {
  const at = p => fs.doc(db, ...p.split('/'));
  return {
    doc: p => ({ set: d => fs.setDoc(at(p), d).catch(e => { throw wrap(e); }), delete: () => fs.deleteDoc(at(p)).catch(e => { throw wrap(e); }) }),
    collection: c => ({ onSnapshot: (next, error) => fs.onSnapshot(fs.collection(db, c), { includeMetadataChanges: true }, next, e => error(wrap(e))) }),
  };
}

let auth, A;
export const login = (email, password) => A.signInWithEmailAndPassword(auth, email, password);
export const logout = () => A.signOut(auth);

/** Lädt Firebase und liefert die Datenbank, sobald jemand angemeldet ist. `onUser(false)` verlangt die Anmeldung. */
export async function connect(config, onUser) {
  const [app, au, fs] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(`${SDK}${m}.js`)));
  const a = app.getApps().length ? app.getApp() : app.initializeApp(config);
  A = au; auth = au.getAuth(a);
  return new Promise(done => { au.onAuthStateChanged(auth, u => { onUser(!!u); if (u) done(adapter(fs, fs.getFirestore(a))); }); });
}
