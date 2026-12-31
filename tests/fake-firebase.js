/* Stands in for Firebase in tests: an in-memory database that obeys firestore.rules (window.__RULES). */
(() => {
  const R = RulesSim.parse(window.__RULES), saved = JSON.parse(sessionStorage.getItem('__db') || '[]'); let db = new Map(saved), user = JSON.parse(sessionStorage.getItem('__user') || 'null'); const subs = new Set(), authSubs = [];
  window.__db = () => db; window.__denied = [];
  const persist = () => { sessionStorage.setItem('__db', JSON.stringify([...db])); sessionStorage.setItem('__user', JSON.stringify(user)); };
  const auth = () => (user ? { uid: user.uid, token: { email: user.email, email_verified: true } } : null), deny = (w) => { window.__denied.push(w); return Object.assign(new Error('denied ' + w), { code: 'permission-denied' }); };
  const F = { arrayUnion: (x) => ({ __f: 'u', x }), arrayRemove: (x) => ({ __f: 'r', x }), delete: () => ({ __f: 'd' }) };
  const apply = (old, patch) => { const o = structuredClone(old); for (const [k, v] of Object.entries(patch)) { const ps = k.split('.'); let t = o; ps.slice(0, -1).forEach((p) => { t = t[p] ||= {}; }); const l = ps.at(-1); if (v && v.__f === 'u') t[l] = t[l].includes(v.x) ? t[l] : [...t[l], v.x]; else if (v && v.__f === 'r') t[l] = t[l].filter((y) => y !== v.x); else if (v && v.__f === 'd') delete t[l]; else t[l] = v; } return o; };
  const wait = () => new Promise((r) => setTimeout(r, 5));
  async function write(ops) {
    await wait(); const after = new Map(db), list = [];
    for (const [op, path, data] of ops) { const has = after.has(path); if (op === 'delete') { list.push(['delete', path]); after.delete(path); } else if (op === 'update') { if (!has) throw Object.assign(new Error('nf ' + path), { code: 'not-found' }); const n = apply(after.get(path), data); list.push(['update', path, n]); after.set(path, n); } else { const n = JSON.parse(JSON.stringify(data)); if (Object.values(data).includes(undefined)) throw Error('undefined value in ' + path); list.push([has ? 'update' : 'create', path, n]); after.set(path, n); } }
    for (const [op, path, data] of list) { if (op === 'delete' && !db.has(path)) continue; const r = RulesSim.allowed(R, { op, path, auth: auth(), db, after, data }); if (!r.ok) throw deny(op + ' ' + path + ' ' + r.why); }
    db = after; persist(); subs.forEach((f) => f());
  }
  const snap = (p, d) => ({ id: p.split('/').at(-1), exists: d !== undefined, data: () => structuredClone(d), ref: docRef(p) });
  const docRef = (path) => ({ id: path.split('/').at(-1), path, collection: (n) => col(path + '/' + n), set: (d) => write([['set', path, d]]), update: (d) => write([['update', path, d]]), delete: () => write([['delete', path]]), get: async () => { await wait(); const r = RulesSim.allowed(R, { op: 'get', path, auth: auth(), db }); if (!r.ok) throw deny('get ' + path); return snap(path, db.get(path)); } });
  const col = (path, wh = [], lim = 1e9) => {
    const run = () => { const n = path.split('/').length + 1, l = [...db].filter(([k, d]) => k.startsWith(path + '/') && k.split('/').length === n && wh.every(([f, o, v]) => (o === '==' ? d[f] === v : d[f].includes(v)))).slice(0, lim); for (const [k] of l) if (!RulesSim.allowed(R, { op: 'list', path: k, auth: auth(), db }).ok) throw deny('list ' + k); return { docs: l.map(([k, d]) => snap(k, d)), size: l.length, empty: !l.length, metadata: { fromCache: false } }; };
    return { doc: (id) => docRef(path + '/' + (id || Math.random().toString(36).slice(2, 14))), where: (...w) => col(path, [...wh, w], lim), limit: (n) => col(path, wh, n), get: async () => { await wait(); return run(); }, onSnapshot: (ok, no) => { let last = null, on = true; const f = () => { if (!on) return; try { const s = run(), k = JSON.stringify(s.docs.map((d) => [d.id, d.data()])); if (k !== last) { last = k; ok(s); } } catch (e) { on = false; no && no(e); } }; subs.add(f); setTimeout(f, 5); return () => { on = false; subs.delete(f); }; } };
  };
  const fs = { enablePersistence: async () => {}, collection: (n) => col(n), batch: () => { const ops = []; return { set: (r, d) => ops.push(['set', r.path, d]), update: (r, d) => ops.push(['update', r.path, d]), delete: (r) => ops.push(['delete', r.path]), commit: () => write(ops) }; }, terminate: async () => {}, clearPersistence: async () => {} };
  const a = { onAuthStateChanged: (f) => { authSubs.push(f); setTimeout(() => f(user), 5); }, signInWithPopup: async () => { user = window.__next || JSON.parse(sessionStorage.getItem('__next')); persist(); authSubs.forEach((f) => f(user)); }, signOut: async () => { user = null; persist(); } };
  window.firebase = { initializeApp() {}, auth: Object.assign(() => a, { GoogleAuthProvider: class { setCustomParameters() {} } }), firestore: Object.assign(() => fs, { FieldValue: F }) };
})();
