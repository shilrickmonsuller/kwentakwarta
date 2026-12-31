/* Where data lives. Two stores with the same methods:
   - DemoStore: sample books kept only in this browser.
   - CloudStore: Firebase login and Firestore, one private set of books per company. */

const KINDS = ['items', 'entries', 'invoices', 'bills', 'bank'];
const emptyData = () => Object.fromEntries(KINDS.map((k) => [k, []]));
const newCompany = (id, v, user) => ({
  id, name: v.name, currency: v.currency, taxName: v.taxName || 'Tax', taxRate: Number(v.taxRate) || 0, start: v.start, lock: '', address: '', payInfo: '', cats: [], hook: '', events: [],
  ownerUid: user.uid, memberUids: [user.uid], members: { [user.uid]: { name: user.name, email: user.email, role: 'owner' } }, closing: false, createdAt: Date.now()
});
const codeError = (code) => Object.assign(new Error(code), { code });

/* ---------- Demo ---------- */
class DemoStore {
  constructor(onChange) {
    this.kind = 'demo'; this.key = 'kwentakwarta-demo-v1'; this.onChange = onChange;
    this.user = { uid: 'demo', name: 'Demo user', email: '' };
    this.invites = []; this.sentInvites = []; this.ready = true; this.full = true;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(this.key)); } catch (e) { /* start fresh */ }
    this.db = saved && saved.companies ? saved : demoData(this.user);
    this.active = this.db.active || this.db.companies[0]?.id || null;
  }
  get companies() { return this.db.companies; }
  get data() { return this.db.data[this.active] || (this.none ||= emptyData()); }
  persist() { this.db.active = this.active; try { localStorage.setItem(this.key, JSON.stringify(this.db)); } catch (e) { /* private mode: keep in memory */ } this.onChange(); }
  reset() { this.db = demoData(this.user); this.active = this.db.companies[0].id; this.persist(); }
  open(id) { this.active = id; this.persist(); }
  async commit(ops) {
    const next = { ...this.data }, shared = { ...this.db.shared };
    for (const o of ops) {
      if (o.kind === 'shared') { shared[o.id] = { ...shared[o.id], ...o.data }; continue; }
      const i = next[o.kind].findIndex((x) => x.id === o.id);
      if (o.op === 'set') { if (i >= 0) throw codeError('already-exists'); next[o.kind] = [...next[o.kind], { ...o.data, id: o.id }]; }
      else if (o.op === 'delete') next[o.kind] = next[o.kind].filter((x) => x.id !== o.id);
      else next[o.kind] = next[o.kind].map((x) => (x.id === o.id ? { ...x, ...o.data } : x));
    }
    this.db.data[this.active] = next; this.db.shared = shared; this.persist();
  }
  async readShared(id) { return this.db.shared?.[id] || null; }
  async createCompany(v) { const id = uid(); this.db.companies.push(newCompany(id, v, this.user)); this.db.data[id] = emptyData(); this.open(id); return id; }
  async updateCompany(id, patch) { this.db.companies = this.db.companies.map((c) => (c.id === id ? { ...c, ...patch } : c)); this.persist(); }
  async deleteCompany(id) { this.db.companies = this.db.companies.filter((c) => c.id !== id); delete this.db.data[id]; if (this.active === id) this.active = this.db.companies[0]?.id || null; this.persist(); }
  async signOut() { location.hash = ''; location.reload(); }
}

/* ---------- Firebase ---------- */
class CloudStore {
  constructor(fb, onChange, onError) {
    this.kind = 'cloud'; this.fb = fb; this.onChange = onChange; this.onError = onError;
    this.auth = fb.auth(); this.db = fb.firestore();
    this.user = null; this.companies = []; this.invites = []; this.sentInvites = []; this.data = emptyData(); this.active = null;
    this.ready = false;   // login state known
    this.loaded = false;  // list of companies known
    this.full = false;    // every part of the open company's books has arrived
    this.creating = false; this.stops = []; this.subStops = [];
    this.auth.onAuthStateChanged((u) => this.onUser(u));
  }
  company(id) { return this.db.collection('companies').doc(id); }
  async signIn() { const p = new this.fb.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); await this.auth.signInWithPopup(p); }
  onUser(u) {
    this.stopAll();
    this.ready = true; this.loaded = false; this.companies = []; this.invites = []; this.data = emptyData(); this.active = null;
    this.user = u ? { uid: u.uid, name: u.displayName || u.email, email: (u.email || '').toLowerCase() } : null;
    if (u) {
      this.stops.push(this.db.collection('companies').where('memberUids', 'array-contains', u.uid).onSnapshot((s) => {
        if (s.empty && s.metadata.fromCache && navigator.onLine) return; // wait for the server before saying "no companies"
        this.companies = s.docs.map((d) => ({ ...d.data(), id: d.id })).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        this.loaded = true;
        if (this.joining && this.companies.some((c) => c.id === this.joining)) { const id = this.joining; this.joining = null; this.open(id); } else if (!this.creating) this.pickActive();
        this.onChange();
      }, (e) => this.fail(e)));
      this.stops.push(this.db.collection('invites').where('email', '==', this.user.email).onSnapshot((s) => { this.invites = s.docs.map((d) => ({ ...d.data(), id: d.id })); this.onChange(); }, () => { this.invites = []; }));
    }
    this.onChange();
  }
  pickActive() {
    if (this.companies.some((c) => c.id === this.active)) return;
    const last = localStorage.getItem('kwentakwarta-active'), next = this.companies.find((c) => c.id === last) || this.companies[0];
    this.open(next ? next.id : null);
  }
  open(id) {
    this.subStops.forEach((f) => f()); this.subStops = [];
    this.data = emptyData(); this.sentInvites = []; this.active = id; this.full = false;
    if (id) {
      localStorage.setItem('kwentakwarta-active', id);
      const got = new Set();
      KINDS.forEach((k) => this.subStops.push(this.company(id).collection(k).onSnapshot((s) => {
        this.data = { ...this.data, [k]: s.docs.map((d) => ({ ...d.data(), id: d.id })) };
        // Never show half-loaded books: a wrong balance is worse than a short wait.
        if (!s.metadata.fromCache || !navigator.onLine || s.size) got.add(k);
        this.full = got.size === KINDS.length;
        this.onChange();
      }, (e) => this.fail(e))));
      const c = this.companies.find((x) => x.id === id);
      if (c && c.ownerUid === this.user.uid) this.subStops.push(this.db.collection('invites').where('ownerUid', '==', this.user.uid).where('cid', '==', id).onSnapshot((s) => { this.sentInvites = s.docs.map((d) => ({ ...d.data(), id: d.id })); this.onChange(); }, (e) => this.fail(e)));
    }
    this.onChange();
  }
  fail(e) { if (this.user) this.onError(e); }
  /* Money records are saved only when the server confirms them, so nobody walks away thinking an entry is in when it is not. */
  sure(promise) {
    if (!navigator.onLine) return Promise.reject(codeError('kwenta-offline'));
    return Promise.race([promise, new Promise((_, no) => setTimeout(() => no(codeError('kwenta-slow')), 20000))]);
  }
  async commit(ops) {
    if (!navigator.onLine) throw codeError('kwenta-offline');
    const b = this.db.batch(), cid = this.active;
    for (const o of ops) {
      const ref = o.kind === 'shared' ? this.db.collection('shared').doc(o.id) : this.company(cid).collection(o.kind).doc(o.id);
      if (o.op === 'set') b.set(ref, o.kind === 'shared' ? { ...o.data, cid } : o.data); else if (o.op === 'delete') b.delete(ref); else b.update(ref, o.data);
    }
    await this.sure(b.commit());
  }
  async readShared(id) { const s = await this.db.collection('shared').doc(id).get(); return s.exists ? s.data() : null; }
  async createCompany(v) {
    const ref = this.db.collection('companies').doc(), { id, ...body } = newCompany(ref.id, v, this.user);
    this.creating = true;
    try { await this.sure(ref.set(body)); } finally { this.creating = false; }
    if (!this.companies.some((c) => c.id === id)) this.companies.push({ ...body, id });
    this.open(id);
    return id;
  }
  async updateCompany(id, patch) { await this.sure(this.company(id).update(patch)); }
  async deleteCompany(id) {
    const wipe = async (q) => { for (;;) { const s = await q.limit(400).get({ source: 'server' }); if (s.empty) return; const b = this.db.batch(); s.docs.forEach((d) => b.delete(d.ref)); await b.commit(); } };
    const shares = this.data.invoices.map((v) => v.share).filter(Boolean);
    await this.updateCompany(id, { closing: true }); // the rules allow removing ledger entries only while the owner is deleting the company
    for (const s of shares) await this.db.collection('shared').doc(s).delete();
    for (const k of [...KINDS].reverse()) await wipe(this.company(id).collection(k));
    await wipe(this.db.collection('invites').where('ownerUid', '==', this.user.uid).where('cid', '==', id));
    if (this.active === id) { this.subStops.forEach((f) => f()); this.subStops = []; }
    await this.company(id).delete();
  }
  async invite(email, role) {
    const c = this.companies.find((x) => x.id === this.active);
    await this.sure(this.db.collection('invites').doc(c.id + '_' + email).set({ cid: c.id, cname: c.name, email, role, ownerUid: this.user.uid, invitedBy: this.user.name, createdAt: Date.now() }));
  }
  async cancelInvite(id) { await this.sure(this.db.collection('invites').doc(id).delete()); }
  async join(inv) {
    const F = this.fb.firestore.FieldValue, me = this.user;
    await this.sure(this.company(inv.cid).update({ memberUids: F.arrayUnion(me.uid), ['members.' + me.uid]: { name: me.name, email: me.email, role: inv.role } }));
    if (this.companies.some((c) => c.id === inv.cid)) this.open(inv.cid); else this.joining = inv.cid;
    await this.cancelInvite(inv.id);
  }
  async setRole(memberUid, role) { await this.updateCompany(this.active, { ['members.' + memberUid + '.role']: role }); }
  async removeMember(memberUid) {
    const F = this.fb.firestore.FieldValue, c = this.companies.find((x) => x.id === this.active);
    await this.sure(this.company(c.id).update({ memberUids: F.arrayRemove(memberUid), ['members.' + memberUid]: F.delete() }));
  }
  stopAll() { [...this.stops, ...this.subStops].forEach((f) => f()); this.stops = []; this.subStops = []; }
  async signOut() {
    this.stopAll();
    await this.auth.signOut();
    try { await this.db.terminate(); await this.db.clearPersistence(); } catch (e) { /* another tab is open */ }
    localStorage.removeItem('kwentakwarta-active'); location.hash = ''; location.reload();
  }
}

/* ---------- Sample books for the demo, made with the real engine ---------- */
function demoData(user) {
  const T = today(), d = (n) => addDays(T, -n), start = d(45);
  const make = (id, v, steps) => {
    const co = { ...newCompany(id, { ...v, start }, user), ...v }, data = emptyData();
    const run = (name, arg) => { const r = ACT[name]({ co, data, today: T, user, books: makeBooks(co, data) }, arg); r.ops.forEach((o) => { if (o.op === 'set') data[o.kind].push({ ...o.data, id: o.id }); else Object.assign(data[o.kind].find((x) => x.id === o.id), o.data); }); return r; };
    steps(run, data);
    return [co, data];
  };
  const line = (it, qty) => ({ item: it.id, desc: it.name, qty, price: it.price / 100 });
  const [c1, d1] = make('c1', { name: 'Harbor Coffee Supply', currency: 'USD', taxName: 'Sales tax', taxRate: 8, address: '12 Pier Road\nSample City', payInfo: 'Bank transfer to Sample Bank, account 000-DEMO' }, (run, x) => {
    run('opening', { date: start, bank: 9000 });
    [['House blend beans, 1 kg', 18, 50, 240, 9], ['Espresso beans, 1 kg', 22, 60, 90, 11], ['Paper cups, box of 500', 40, 15, 28, 24], ['Pour-over kettle', 55, 8, 14, 30]].forEach(([name, price, min, qty, cost]) => run('item', { name, kind: 'stock', price, min, qty, cost, date: start }));
    const [a, b, c, k] = x.items, inv = (who, ago, days, ...lines) => run('invoice', { who, email: '', date: d(ago), due: addDays(d(ago), days), rate: 8, lines });
    inv('Alder Street Cafe', 28, 14, line(a, 60), line(c, 6));
    run('bill', { who: 'Dockside Rentals', date: d(26), due: d(22), what: '6100', total: 950, tax: 0, paid: '1000' });
    inv('Corner Bakery', 22, 14, line(b, 40), line(a, 20));
    run('pay', { doc: x.invoices[0], amount: x.invoices[0].total / 100, date: d(16), method: '1000' });
    run('bill', { who: 'Highland Roasters', date: d(15), due: d(1), what: 'item:' + b.id, qty: 40, total: 475.2, tax: 35.2 });
    inv('Fern Hotel', 13, 30, line(b, 50), line(c, 10), line(k, 4));
    run('bill', { who: 'City Power', date: d(10), due: addDays(T, 5), what: '6200', total: 186, tax: 0 });
    run('bill', { who: 'Boxwell Packaging', date: d(9), due: addDays(T, 8), what: 'item:' + c.id, qty: 10, total: 259.2, tax: 19.2 });
    inv('Maple Office Services', 3, 14, line(a, 30));
    x.bank.push(...[[26, 'DOCKSIDE RENTALS', -95000, x.bills[0].id + '-p1'], [16, 'ALDER STREET CAFE', 142560, 'INV-0001-p1'], [2, 'TRANSFER CORNER BAKERY', 133920], [1, 'HIGHLAND ROASTERS', -47520], [1, 'CLOUDBOX SOFTWARE', -2900], [0, 'MONTHLY ACCOUNT FEE', -1200]].map(([ago, desc, amt, entry], i) => ({ id: 'demo' + i, date: d(ago), desc, amt, entry: entry || '' })));
  });
  const [c2, d2] = make('c2', { name: 'Northside Studio', currency: 'GBP', taxName: 'VAT', taxRate: 20 }, (run, x) => {
    run('opening', { date: start, bank: 4200 });
    run('item', { name: 'Logo design', kind: 'service', price: 600 }); run('item', { name: 'Website design, per day', kind: 'service', price: 450 });
    run('invoice', { who: 'Juniper Books', date: d(29), due: d(15), rate: 20, lines: [line(x.items[0], 1)] });
    run('pay', { doc: x.invoices[0], amount: 720, date: d(17), method: '1000' });
    run('invoice', { who: 'Penrose Architects', date: d(16), due: addDays(T, 12), rate: 20, lines: [line(x.items[1], 6)] });
    run('bill', { who: 'Pixelbench Software', date: d(12), due: addDays(T, 9), what: '6300', total: 57.6, tax: 9.6 });
    x.bank.push({ id: 'demo0', date: d(17), desc: 'JUNIPER BOOKS', amt: 72000, entry: 'INV-0001-p1' }, { id: 'demo1', date: d(1), desc: 'PENROSE ARCHITECTS', amt: 324000, entry: '' });
  });
  return { active: 'c1', companies: [c1, { ...c2, createdAt: Date.now() + 1 }], data: { c1: d1, c2: d2 }, shared: {} };
}
