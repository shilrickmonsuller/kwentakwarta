const fs = require('fs'), assert = require('assert'), { webcrypto } = require('crypto');
global.document = { createElement: () => ({}) }; if (!global.crypto) global.crypto = webcrypto;
const src = ['helpers', 'engine'].map((f) => fs.readFileSync(__dirname + '/../src/' + f + '.js', 'utf8')).join('\n');
const X = new Function(src + '\nreturn {ACT,makeBooks,reports,suggest,guessCsv,csvLines,parseCsv,readAmount,readDate,uid,UserError,chartOf};')();
const uid = X.uid;
const T = '2026-12-31';
let co, data;
const reset = () => { co = { start: '2026-01-01', taxName: 'VAT', taxRate: 12, cats: [], lock: '' }; data = { items: [], entries: [], invoices: [], bills: [], bank: [], shared: [] }; };
const ctx = () => ({ co, data, today: T, user: { uid: 'u', name: 'U' }, books: X.makeBooks(co, data) });
const run = (name, arg) => { const r = X.ACT[name](ctx(), arg); for (const o of r.ops) { const l = data[o.kind], i = l.findIndex((x) => x.id === o.id); if (o.op === 'set') { assert(i < 0, 'duplicate ' + o.id); l.push({ ...o.data, id: o.id }); } else { assert(i >= 0, 'missing ' + o.kind + o.id); l[i] = { ...l[i], ...o.data }; } } check(); return r; };
const fails = (name, arg, re) => assert.throws(() => X.ACT[name](ctx(), arg), (e) => e instanceof X.UserError && re.test(e.message) || assert.fail(name + ': ' + e.stack));
function check() {
  const b = X.makeBooks(co, data); let t = 0; Object.values(b.now).forEach((v) => { t += v; }); assert.strictEqual(t, 0, 'ledger balances');
  const r = X.reports(b, data, '2026-01-01', T, T); assert(r.sheet.ok && r.trial.ok, 'sheet');
  assert.strictEqual(data.invoices.reduce((s, v) => s + b.leftOn(v), 0), b.now[1100] || 0, 'AR agrees'); assert.strictEqual(data.bills.reduce((s, v) => s + b.leftOn(v), 0), -(b.now[2000] || 0) || 0, 'AP agrees');
  assert.strictEqual(data.items.reduce((s, i) => s + b.stock(i.id).val, 0), b.now[1200] || 0, 'stock agrees');
  data.items.forEach((i) => { const s = b.stock(i.id); assert(s.qty >= 0 && s.val >= 0, 'stock not negative'); if (s.qty === 0) assert.strictEqual(s.val, 0, 'empty shelf has no value'); });
  data.shared.forEach((s) => { const v = data.invoices.find((x) => x.share === s.id); assert.strictEqual(s.left, b.leftOn(v), 'shared page agrees'); });
}
reset();
run('opening', { date: '2026-01-01', bank: 1000, cash: 50, loan: 200 }); fails('opening', { date: T, bank: 1 }, /already/);
run('item', { name: 'Beans', kind: 'stock', price: 18, min: 5, qty: 10, cost: 9 }); run('item', { name: 'Hour', kind: 'service', price: 33.33 });
const [beans, hour] = data.items;
run('bill', { who: 'Roaster', date: '2026-02-01', due: '2026-03-01', what: 'item:' + beans.id, qty: 10, total: 123.2, tax: 13.2 });
assert.deepStrictEqual([ctx().books.stock(beans.id).qty, ctx().books.stock(beans.id).val], [20, 20000]);
const L = (it, q, p) => ({ item: it.id, desc: it.name, qty: q, price: p });
fails('invoice', { who: 'Cafe', date: T, due: T, rate: 12, lines: [L(beans, 15, 18), L(beans, 6, 18)] }, /Only 20 left/);
run('invoice', { who: 'Cafe', date: '2026-12-01', due: '2026-12-15', rate: 12, lines: [L(beans, 3, 18), L(hour, 1.5, 33.33)] });
let v = data.invoices[0]; assert.strictEqual(v.id, 'INV-0001'); assert.strictEqual(v.sub, 5400 + 5000); assert.strictEqual(v.tax, 1248); assert.strictEqual(v.total, 11648);
v.share = 'S'; data.shared.push({ id: 'S', left: v.total });
fails('pay', { doc: v, amount: 200, date: T, method: '1000' }, /more than/); fails('pay', { doc: v, amount: 1, date: '2026-11-01', method: '1000' }, /before/);
run('pay', { doc: v, amount: 16.48, date: '2026-12-05', method: '1010' }); fails('undo', data.entries.find((e) => e.id === v.id), /payments first/);
data.bank.push({ id: 'l1', date: '2026-12-20', desc: 'TRF CAFE 991', amt: 10000, entry: '' }, { id: 'l2', date: '2026-12-21', desc: 'CLOUD CO 12', amt: -2900, entry: '' }, { id: 'l3', date: '2026-12-22', desc: 'CLOUD CO 13', amt: -2900, entry: '' });
const sg = (i) => X.suggest(ctx().books, data, data.bank[i]);
assert.strictEqual(sg(0)[0].value, 'invoice:INV-0001'); assert(sg(0)[0].sure);
run('match', { line: data.bank[0], choice: sg(0)[0].value }); assert.strictEqual(ctx().books.leftOn(v), 0); assert.strictEqual(data.bank[0].entry, 'INV-0001-p2');
run('match', { line: data.bank[1], choice: 'account:6300' }); assert.strictEqual(sg(2)[0].value, 'account:6300'); fails('match', { line: data.bank[1], choice: 'account:6300' }, /already/);
fails('match', { line: data.bank[2], choice: 'account:1100' }, /Choose/);
run('unmatch', data.bank[1]); assert.strictEqual(data.bank[1].entry, ''); run('match', { line: data.bank[1], choice: 'account:6300' }); assert(data.bank[1].entry.endsWith('-b2'));
run('unmatch', data.bank[0]); assert.strictEqual(ctx().books.leftOn(v), 0); assert.strictEqual(sg(0)[0].value, 'entry:INV-0001-p2'); run('match', { line: data.bank[0], choice: 'entry:INV-0001-p2' });
run('undo', data.entries.find((e) => e.id === 'INV-0001-p2')); assert.strictEqual(data.bank[0].entry, ''); assert.strictEqual(ctx().books.leftOn(v), 10000);
run('undo', data.entries.find((e) => e.id === 'INV-0001-p1')); run('undo', data.entries.find((e) => e.id === 'INV-0001')); assert(ctx().books.voided(v)); assert.strictEqual(ctx().books.stock(beans.id).qty, 20); fails('undo', data.entries.find((e) => e.id === 'INV-0001'), /already/);
run('bill', { who: 'Shop', date: T, due: T, what: '6400', total: 10, tax: 0, paid: '1010' }); let bl = data.bills[1]; run('voidBill', bl); assert.strictEqual(ctx().books.leftOn(bl), 0); assert(ctx().books.voided(bl));
run('count', { id: beans.id, qty: 17, date: T }); run('count', { id: beans.id, qty: 18, date: T });
run('invoice', { who: 'All', date: T, due: T, rate: 0, lines: [L(beans, 18, 20)] }); fails('voidBill', data.bills[0], /already sold/);
run('manual', { debit: '3100', credit: '1000', amount: 25, memo: 'Drawings', date: T }); fails('manual', { debit: '1100', credit: '1000', amount: 1, memo: 'x', date: T }, /account/); fails('manual', { debit: '6100', credit: '1000', amount: 1, memo: 'x', date: '2027-01-01' }, /future/);
co.lock = '2026-12-31'; fails('manual', { debit: '6100', credit: '1000', amount: 1, memo: 'x', date: T }, /closed/); co.lock = '';
fails('invoice', { who: ' ', date: T, due: T, rate: 0, lines: [L(hour, 1, 1)] }, /name/); fails('bill', { who: 'x', date: T, due: T, what: '6400', total: 0, tax: 0 }, /above zero/); fails('bill', { who: 'x', date: T, due: T, what: '6400', total: 5, tax: 5 }, /less than/);
// CSV shapes
const csv = (t) => { const g = X.guessCsv(X.parseCsv(t)); return [g, X.csvLines(g, co, new Set(), T).lines.map((l) => [l.date, l.desc, l.amt])]; };
assert.deepStrictEqual(csv('Date,Description,Amount,Balance\n31/12/2026,Fee,-12.00,100\n30/12/2026,"Cafe, Ltd","1,339.20",112')[1], [['2026-12-31', 'Fee', -1200], ['2026-12-30', 'Cafe, Ltd', 133920]]);
assert.deepStrictEqual(csv('Account 123\nPeriod: Dec\nPosting Date;Details;Debit;Credit;Balance\n12/31/2026;Shop;45,10;;1.000,00\n12/30/2026;Pay;;1.250,00;1.045,10')[1], [['2026-12-31', 'Shop', -4510], ['2026-12-30', 'Pay', 125000]]);
assert.deepStrictEqual(csv('2026-12-01,Rent,(950.00)\n2026-12-02,Sale,$20')[1], [['2026-12-01', 'Rent', -95000], ['2026-12-02', 'Sale', 2000]]);
{ const [g] = csv('Date,Name,Amount\n01/02/2026,A,1\n03/04/2026,B,2'); assert(g.unsure); }
{ const t = 'Date,Description,Amount\n2026-12-01,Coffee,-3\n2026-12-01,Coffee,-3', g = X.guessCsv(X.parseCsv(t)), a = X.csvLines(g, co, new Set(), T).lines; assert.strictEqual(new Set(a.map((l) => l.id)).size, 2); assert.strictEqual(X.csvLines(g, co, new Set(a.map((l) => l.id)), T).skip.dup, 2); }
assert.strictEqual(X.guessCsv(X.parseCsv('a,b\nc,d')), null); assert.strictEqual(X.readDate('31 Dec 2026'), '2026-12-31'); assert.strictEqual(X.readDate('31/02/2026', 'dmy'), '');
// Many random actions: the books must balance after every one.
reset(); let seed = 7; const R = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }; let ok = 0, no = 0;
run('opening', { date: '2026-01-01', bank: 5000 }); for (let i = 0; i < 4; i++) run('item', { name: 'I' + i, kind: i ? 'stock' : 'service', price: R(5000) / 100 + 1, qty: i ? R(50) + 1 : 0, cost: R(900) / 100 + 0.5 });
const day = () => '2026-' + String(R(12) + 1).padStart(2, '0') + '-' + String(R(28) + 1).padStart(2, '0');
for (let n = 0; n < 1500; n++) {
  const it = data.items[R(4)], inv = data.invoices[R(data.invoices.length || 1)], bill = data.bills[R(data.bills.length || 1)], e = data.entries[R(data.entries.length)], d = day();
  const acts = [() => run('invoice', { who: 'C' + R(5), date: d, due: T, rate: R(3) * 6, lines: [L(it, (R(400) + 1) / 100, it.price / 100), L(data.items[R(4)], R(3) + 1, 3.33)] }), () => run('bill', { who: 'S', date: d, due: T, what: R(2) ? '6400' : 'item:' + it.id, qty: R(20) / 3, total: R(9000) / 100, tax: R(200) / 100, paid: ['', '1000', '1010'][R(3)] }), () => inv && run('pay', { doc: inv, amount: R(8000) / 100, date: T, method: '1000' }), () => bill && run('pay', { doc: bill, amount: R(8000) / 100, date: T, method: '1010' }), () => run('undo', e), () => bill && run('voidBill', bill), () => run('count', { id: it.id, qty: R(40), date: d }),
    () => { data.bank.push({ id: 'z' + n, date: T, desc: 'C' + R(5) + 'xx', amt: (R(2) ? 1 : -1) * (R(5000) + 1), entry: '' }); const l = data.bank.at(-1), s = X.suggest(ctx().books, data, l); run('match', { line: l, choice: s[0] ? s[0].value : 'account:4100' }); }, () => { const l = data.bank[R(data.bank.length || 1)]; if (l && l.entry) run('unmatch', l); }];
  try { acts[R(acts.length)](); ok++; } catch (x) { if (!(x instanceof X.UserError)) throw x; no++; }
}
console.log('engine ok:', ok, 'random actions saved,', no, 'refused,', data.entries.length, 'entries');
