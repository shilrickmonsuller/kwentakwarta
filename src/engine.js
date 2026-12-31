/* The accounting engine. No screens and no saving here: each action returns a list of changes ("ops")
   that the store writes together, so an invoice and its ledger entry can never be saved apart.
   All money is in whole cents. Entries are never edited or deleted, only reversed. */

class UserError extends Error {}
const stop = (m) => { throw new UserError(m); };

// A: has, L: owes, E: owner, R: income, X: cost
const CHART = {
  1000: ['Bank account', 'A'], 1010: ['Cash', 'A'], 1100: ['Customers owe you', 'A'], 1200: ['Stock on hand', 'A'], 1500: ['Equipment', 'A'],
  2000: ['You owe suppliers', 'L'], 2200: ['Tax to pay', 'L'], 2500: ['Loans', 'L'],
  3000: ["Owner's money put in", 'E'], 3100: ['Taken out by owner', 'E'],
  4000: ['Sales', 'R'], 4100: ['Other income', 'R'],
  5000: ['Cost of items sold', 'X'], 5100: ['Stock differences', 'X'],
  6050: ['Advertising', 'X'], 6100: ['Rent', 'X'], 6200: ['Utilities', 'X'], 6300: ['Software', 'X'], 6400: ['Supplies', 'X'], 6500: ['Wages', 'X'],
  6600: ['Travel', 'X'], 6700: ['Repairs', 'X'], 6800: ['Professional fees', 'X'], 6900: ['Bank fees', 'X'], 6990: ['Other expenses', 'X']
};
// These are kept in step with invoices, bills, stock and the bank, so nobody posts to them by hand.
const CONTROL = ['1100', '1200', '2000'];
const chartOf = (co) => ({ ...CHART, ...Object.fromEntries((co.cats || []).map((c) => [c.id, [c.name, c.type]])) });
const spendCodes = (co) => { const ch = chartOf(co); return Object.keys(ch).filter((k) => (ch[k][1] === 'X' && k !== '5000' && k !== '5100') || k === '1500').sort((a, b) => ch[a][0].localeCompare(ch[b][0])); };

const toCents = (v) => { const n = Math.round(Number(String(v ?? '').replace(/,/g, '')) * 100); return Number.isFinite(n) ? n : 0; };
const qtyOf = (v) => { const n = Math.round(Number(v) * 1000) / 1000; return Number.isFinite(n) ? n : 0; };
const taxOf = (sub, rate) => Math.round((sub * rate) / 100 + 1e-7);
const validDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s || '') && !Number.isNaN(Date.parse(s)) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

/* Everything the screens show is worked out from the entries. */
function makeBooks(co, data) {
  const entries = [...data.entries].sort((a, b) => a.date.localeCompare(b.date) || (a.at || 0) - (b.at || 0) || a.id.localeCompare(b.id));
  const undone = new Set(entries.filter((e) => e.rev).map((e) => e.rev));
  const refs = new Map(), stock = new Map();
  for (const e of entries) {
    if (e.ref) { if (!refs.has(e.ref)) refs.set(e.ref, []); refs.get(e.ref).push(e); }
    for (const m of e.m || []) { const s = stock.get(m.i) || { qty: 0, val: 0, moves: 0 }; s.qty = qtyOf(s.qty + m.q); s.val += m.v; s.moves++; stock.set(m.i, s); }
  }
  const on = (e, code) => e.a.reduce((t, a, i) => t + (a === code ? e.d[i] - e.c[i] : 0), 0);
  const refSum = (id, code) => (refs.get(id) || []).reduce((t, e) => t + on(e, code), 0);
  const balances = (from, to) => { const b = {}; for (const e of entries) if ((!from || e.date >= from) && (!to || e.date <= to)) e.a.forEach((a, i) => { b[a] = (b[a] || 0) + e.d[i] - e.c[i]; }); return b; };
  return {
    co, chart: chartOf(co), entries, undone, balances, on,
    now: balances(),
    of: (ref) => refs.get(ref) || [],
    stock: (id) => stock.get(id) || { qty: 0, val: 0, moves: 0 },
    leftOn: (doc) => (doc.kind === 'bill' ? 0 - refSum(doc.id, '2000') : refSum(doc.id, '1100')),
    voided: (doc) => undone.has(doc.id),
    payments: (doc) => (refs.get(doc.id) || []).filter((e) => e.type === 'payment' && !undone.has(e.id)),
    matched: new Map(data.bank.filter((l) => l.entry).map((l) => [l.entry, l]))
  };
}

function entryOp(ctx, id, date, memo, type, lines, extra = {}) {
  if (!validDate(date)) stop('Choose a valid date.');
  if (date > ctx.today) stop('The date can’t be in the future.');
  if (ctx.co.start && date < ctx.co.start) stop('These books start on ' + showDate(ctx.co.start) + '. Use that date or later.');
  if (ctx.co.lock && date <= ctx.co.lock) stop('The books are closed up to ' + showDate(ctx.co.lock) + '. Use a later date, or ask the owner to reopen them.');
  const net = new Map();
  for (const [a, amt] of lines) net.set(String(a), (net.get(String(a)) || 0) + amt);
  const keep = [...net].filter(([, v]) => v !== 0);
  if (keep.length < 2 || keep.length > 6 || keep.some(([, v]) => !Number.isSafeInteger(v)) || keep.reduce((t, [, v]) => t + v, 0) !== 0) stop('This does not balance, so it was not saved.');
  return { op: 'set', kind: 'entries', id, data: { date, memo: memo.slice(0, 200), type, ref: '', rev: '', m: [], ...extra, a: keep.map((x) => x[0]), d: keep.map((x) => Math.max(0, x[1])), c: keep.map((x) => Math.max(0, -x[1])), by: ctx.user.uid, byName: ctx.user.name.slice(0, 100), at: Date.now() } };
}
const takeOut = (ctx, itemId, qty) => { const s = ctx.books.stock(itemId); return qty >= s.qty ? s.val : Math.round((s.val * qty) / s.qty); };
const need = (v, what) => { const s = (v || '').trim(); if (!s) stop('Add ' + what + '.'); return s; };
const itemOf = (ctx, id) => ctx.data.items.find((i) => i.id === id);
const nextNo = (data) => 'INV-' + String(data.invoices.reduce((t, v) => Math.max(t, Number(v.id.slice(4)) || 0), 0) + 1).padStart(4, '0');

const invoiceTotals = (lines, rate) => { const sub = lines.reduce((t, l) => t + Math.round(l.qty * l.price + 1e-7), 0); const tax = taxOf(sub, rate); return { sub, tax, total: sub + tax }; };

const ACT = {
  opening(ctx, v) {
    if (ctx.books.entries.some((e) => e.type === 'opening' && !ctx.books.undone.has(e.id))) stop('Opening balances are already saved. Undo them in the ledger first.');
    const n = ctx.books.entries.filter((e) => e.type === 'opening').length;
    const bank = toCents(v.bank), cash = toCents(v.cash), loan = toCents(v.loan);
    return { ops: [entryOp(ctx, 'opening' + (n ? '-' + (n + 1) : ''), v.date, 'Opening balances', 'opening', [['1000', bank], ['1010', cash], ['2500', -loan], ['3000', loan - bank - cash]])], msg: 'Opening balances saved.' };
  },

  item(ctx, v) {
    const name = need(v.name, 'a name'), price = toCents(v.price);
    if (price < 0) stop('The price can’t be below zero.');
    const old = v.id && itemOf(ctx, v.id), id = v.id || uid();
    const row = { name: name.slice(0, 120), price, min: Math.max(0, qtyOf(v.min)), kind: old ? old.kind : v.kind, off: false };
    const ops = [old ? { op: 'update', kind: 'items', id, data: row } : { op: 'set', kind: 'items', id, data: { ...row, at: Date.now() } }];
    const qty = qtyOf(v.qty), cost = toCents(v.cost);
    if (!old && v.kind === 'stock' && qty > 0) {
      if (cost <= 0) stop('Add what each one cost you.');
      const val = Math.round(qty * cost);
      ops.push(entryOp(ctx, uid(), v.date || ctx.today, 'Starting stock: ' + name, 'stock', [['1200', val], ['3000', -val]], { m: [{ i: id, q: qty, v: val }] }));
    }
    return { ops, msg: name + ' saved.' };
  },

  count(ctx, { id, qty, date }) {
    const it = itemOf(ctx, id), s = ctx.books.stock(id), real = qtyOf(qty);
    if (!it || it.kind !== 'stock') stop('Only stock items are counted.');
    if (real < 0) stop('The count can’t be below zero.');
    const diff = qtyOf(real - s.qty);
    if (!diff) stop('That is already the number in stock.');
    if (diff > 0 && !(s.qty > 0 && s.val > 0)) stop('There is no cost on record for this item. Add the extra stock as a bill instead.');
    const val = diff < 0 ? -takeOut(ctx, id, -diff) : Math.round((s.val * diff) / s.qty);
    if (!val) stop('The difference is too small to record.');
    return { ops: [entryOp(ctx, uid(), date, 'Stock count: ' + it.name, 'stock', [['1200', val], ['5100', -val]], { m: [{ i: id, q: diff, v: val }] })], msg: it.name + ' is now ' + real + '.' };
  },

  invoice(ctx, v) {
    const who = need(v.who, 'the customer’s name'), rate = Number(v.rate) || 0;
    if (rate < 0 || rate > 100) stop('The tax rate must be from 0 to 100.');
    if (!validDate(v.due) || v.due < v.date) stop('The due date can’t be before the invoice date.');
    const lines = v.lines.map((l) => ({ item: l.item || '', desc: need(l.desc, 'a description on each line').slice(0, 200), qty: qtyOf(l.qty), price: toCents(l.price) }));
    if (!lines.length || lines.length > 30) stop('An invoice needs 1 to 30 lines.');
    if (lines.some((l) => l.qty <= 0)) stop('Each line needs a quantity above zero.');
    if (lines.some((l) => l.price < 0)) stop('A price can’t be below zero.');
    const t = invoiceTotals(lines, rate);
    if (t.total <= 0) stop('The invoice total must be above zero.');
    const want = new Map();
    lines.forEach((l) => { const it = l.item && itemOf(ctx, l.item); if (it && it.kind === 'stock') want.set(it.id, qtyOf((want.get(it.id) || 0) + l.qty)); });
    const m = []; let cost = 0;
    for (const [id, q] of want) {
      const s = ctx.books.stock(id);
      if (q > s.qty) stop('Only ' + s.qty + ' left of ' + itemOf(ctx, id).name + '. Lower the quantity or buy more stock.');
      const val = takeOut(ctx, id, q); cost += val; m.push({ i: id, q: -q, v: -val });
    }
    const no = nextNo(ctx.data);
    const doc = { kind: 'invoice', who: who.slice(0, 120), email: (v.email || '').trim().slice(0, 200), date: v.date, due: v.due, lines, rate, taxName: ctx.co.taxName, ...t, note: (v.note || '').trim().slice(0, 1000), share: '', by: ctx.user.uid, at: Date.now() };
    return {
      id: no, doc: { ...doc, id: no }, msg: no + ' saved for ' + who + '.',
      ops: [{ op: 'set', kind: 'invoices', id: no, data: doc }, entryOp(ctx, no, v.date, no + ' to ' + who, 'invoice', [['1100', t.total], ['4000', -t.sub], ['2200', -t.tax], ['5000', cost], ['1200', -cost]], { ref: no, m })]
    };
  },

  bill(ctx, v) {
    const who = need(v.who, 'who you paid or bought from'), total = toCents(v.total), tax = toCents(v.tax);
    if (total <= 0) stop('Add a total above zero.');
    if (tax < 0 || tax >= total) stop('The tax must be less than the total.');
    if (!validDate(v.due) || v.due < v.date) stop('The due date can’t be before the bill date.');
    const net = total - tax, it = v.what.startsWith('item:') ? itemOf(ctx, v.what.slice(5)) : null, qty = it ? qtyOf(v.qty) : 0;
    if (it && it.kind !== 'stock') stop('Only stock items can be bought in.');
    if (it && qty <= 0) stop('Add how many you bought.');
    const code = it ? '1200' : v.what;
    if (!it && !spendCodes(ctx.co).includes(code)) stop('Choose what it was for.');
    const id = uid();
    const doc = { kind: 'bill', who: who.slice(0, 120), no: (v.no || '').trim().slice(0, 60), date: v.date, due: v.due, what: code, item: it ? it.id : '', label: it ? qty + ' × ' + it.name : ctx.books.chart[code][0], qty, net, tax, total, note: (v.note || '').trim().slice(0, 1000), by: ctx.user.uid, at: Date.now() };
    const ops = [{ op: 'set', kind: 'bills', id, data: doc }, entryOp(ctx, id, v.date, 'Bill from ' + who, 'bill', [[code, net], ['2200', tax], ['2000', -total]], { ref: id, m: it ? [{ i: it.id, q: qty, v: net }] : [] })];
    if (v.paid) ops.push(entryOp(ctx, id + '-p1', v.date, 'Paid ' + who, 'payment', [['2000', total], [v.paid, -total]], { ref: id }));
    return { id, ops, msg: 'Saved: ' + who + '.' };
  },

  pay(ctx, { doc, amount, date, method, line }) {
    const left = ctx.books.leftOn(doc), amt = toCents(amount), bill = doc.kind === 'bill';
    if (!['1000', '1010'].includes(method)) stop('Choose bank or cash.');
    if (amt <= 0) stop('Add an amount above zero.');
    if (amt > left) stop('That is more than what is still owed on it.');
    if (date < doc.date) stop('The payment can’t be before the ' + (bill ? 'bill' : 'invoice') + ' date.');
    // Numbering payments means two people can't record the same one at the same moment.
    const id = doc.id + '-p' + (ctx.books.of(doc.id).filter((e) => e.type === 'payment').length + 1);
    const ops = [entryOp(ctx, id, date, (bill ? 'Paid ' : 'Payment from ') + doc.who, 'payment', bill ? [['2000', amt], [method, -amt]] : [[method, amt], ['1100', -amt]], { ref: doc.id })];
    if (line) ops.push({ op: 'update', kind: 'bank', id: line.id, data: { entry: id } });
    if (doc.share) ops.push({ op: 'update', kind: 'shared', id: doc.share, data: { left: left - amt } });
    return { ops, left: left - amt, msg: (bill ? 'Payment to ' : 'Payment from ') + doc.who + ' recorded.' };
  },

  manual(ctx, v) {
    const amt = toCents(v.amount), ch = ctx.books.chart;
    if (amt <= 0) stop('Add an amount above zero.');
    if (v.debit === v.credit) stop('Choose two different accounts.');
    if ([v.debit, v.credit].some((a) => !ch[a] || CONTROL.includes(a))) stop('Choose an account for each side.');
    return { ops: [entryOp(ctx, uid(), v.date, need(v.memo, 'a short description'), 'manual', [[v.debit, amt], [v.credit, -amt]])], msg: 'Entry saved.' };
  },

  undo(ctx, e) {
    const b = ctx.books;
    if (e.rev || b.undone.has(e.id)) stop('This was already undone.');
    if ((e.type === 'invoice' || e.type === 'bill') && b.payments({ id: e.ref }).length) stop('Undo its payments first.');
    for (const m of e.m || []) if (m.q > 0 && b.stock(m.i).qty < m.q) stop('Some of this stock is already sold, so it can’t be undone. Use a stock count instead.');
    const date = ctx.co.lock && e.date <= ctx.co.lock ? ctx.today : e.date;
    // Average cost may have moved since the stock came in. Take out what is really there and book the rest as a stock difference.
    let gap = 0;
    const back = (e.m || []).map((m) => {
      let v = -m.v; const s = b.stock(m.i);
      if (m.q > 0 && (qtyOf(s.qty - m.q) === 0 || m.v >= s.val)) v = -takeOut(ctx, m.i, m.q);
      gap += v + m.v;
      return { i: m.i, q: -m.q, v };
    });
    const ops = [entryOp(ctx, 'rev-' + e.id, date, 'Undo: ' + e.memo, 'undo', [...e.a.map((a, i) => [a, e.c[i] - e.d[i]]), ['1200', gap], ['5100', -gap]], { ref: e.ref || '', rev: e.id, m: back })];
    const line = b.matched.get(e.id);
    if (line) ops.push({ op: 'update', kind: 'bank', id: line.id, data: { entry: '' } });
    const inv = e.ref && ctx.data.invoices.find((x) => x.id === e.ref);
    if (inv && inv.share) ops.push(e.type === 'invoice' ? { op: 'update', kind: 'shared', id: inv.share, data: { left: 0, voided: true } } : { op: 'update', kind: 'shared', id: inv.share, data: { left: b.leftOn(inv) - b.on(e, '1100') } });
    return { ops, msg: 'Undone. The ledger keeps both entries.' };
  },

  // A bill typed by mistake was often marked paid at the same time, so both are undone together.
  voidBill(ctx, doc) {
    const b = ctx.books, main = b.entries.find((e) => e.id === doc.id);
    for (const m of main.m || []) if (b.stock(m.i).qty < m.q) stop('Some of this stock is already sold, so the bill can’t be cancelled. Use a stock count instead.');
    const pays = b.payments(doc), ops = pays.flatMap((p) => ACT.undo(ctx, p).ops);
    const later = { ...ctx, books: { ...b, payments: () => [] } };
    return { ops: [...ops, ...ACT.undo(later, main).ops], msg: 'Bill cancelled.' };
  },

  match(ctx, { line, choice }) {
    if (line.entry) stop('This line is already matched.');
    const [how, id] = [choice.slice(0, choice.indexOf(':')), choice.slice(choice.indexOf(':') + 1)];
    if (how === 'entry') {
      const e = ctx.books.entries.find((x) => x.id === id);
      if (!e || ctx.books.matched.has(id) || ctx.books.undone.has(id) || ctx.books.on(e, '1000') !== line.amt) stop('That entry no longer fits this line.');
      return { ops: [{ op: 'update', kind: 'bank', id: line.id, data: { entry: id } }], msg: 'Matched to a payment you already recorded.' };
    }
    if (how === 'invoice' || how === 'bill') {
      const doc = ctx.data[how + 's'].find((x) => x.id === id);
      if (!doc) stop('Choose what this was for.');
      return ACT.pay(ctx, { doc, amount: Math.abs(line.amt) / 100, date: line.date, method: '1000', line });
    }
    if (how !== 'account' || !ctx.books.chart[id] || CONTROL.includes(id) || id === '1000') stop('Choose what this was for.');
    // The entry takes the bank line's own name, so confirming the same line twice can't count it twice.
    const n = ctx.books.of(line.id).filter((e) => e.type === 'bank').length;
    const eid = line.id + '-b' + (n + 1);
    return { ops: [entryOp(ctx, eid, line.date, line.desc, 'bank', [['1000', line.amt], [id, -line.amt]], { ref: line.id }), { op: 'update', kind: 'bank', id: line.id, data: { entry: eid } }], msg: 'Recorded under ' + ctx.books.chart[id][0] + '.' };
  },

  unmatch(ctx, line) {
    const e = ctx.books.entries.find((x) => x.id === line.entry);
    if (e && e.type === 'bank') return ACT.undo(ctx, e);
    return { ops: [{ op: 'update', kind: 'bank', id: line.id, data: { entry: '' } }], msg: 'Unmatched. The payment itself is still recorded.' };
  }
};

/* ---------- Bank lines ---------- */
const words = (s) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter((w) => w.length > 2);
const sameName = (desc, who) => { const d = words(desc), w = words(who); return w.length > 0 && w.filter((x) => d.includes(x)).length >= Math.ceil(w.length / 2); };
const plainDesc = (s) => words(s).filter((w) => !/\d/.test(w)).join(' ');
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
function suggest(books, data, line) {
  const out = [], b = books, seen = new Set(), add = (value, label, sure) => { if (!seen.has(value)) { seen.add(value); out.push({ value, label, sure }); } };
  b.entries.filter((e) => !e.rev && !b.undone.has(e.id) && !b.matched.has(e.id) && b.on(e, '1000') === line.amt && e.type !== 'opening' && daysApart(e.date, line.date) <= 14)
    .forEach((e) => add('entry:' + e.id, 'Already recorded: ' + e.memo, true));
  const kind = line.amt > 0 ? 'invoice' : 'bill', abs = Math.abs(line.amt);
  const open = data[kind + 's'].map((v) => ({ v, left: b.leftOn(v) })).filter((x) => x.left >= abs && x.v.date <= line.date);
  open.sort((x, y) => (sameName(line.desc, y.v.who) - sameName(line.desc, x.v.who)) || ((y.left === abs) - (x.left === abs)) || x.v.date.localeCompare(y.v.date));
  open.forEach(({ v, left }) => { const named = sameName(line.desc, v.who) || (kind === 'invoice' && line.desc.toUpperCase().includes(v.id)); add(kind + ':' + v.id, (kind === 'invoice' ? v.id + ', ' : 'Bill from ') + v.who + (left === abs ? '' : ' (part payment)'), left === abs ? (named || open.filter((o) => o.left === abs).length === 1) : false); });
  const key = plainDesc(line.desc);
  const past = key && [...data.bank].reverse().find((l) => l.entry && l.id !== line.id && (l.amt > 0) === (line.amt > 0) && plainDesc(l.desc) === key && b.entries.some((e) => e.id === l.entry && e.type === 'bank'));
  if (past) { const e = b.entries.find((x) => x.id === past.entry), code = e.a.find((a) => a !== '1000'); add('account:' + code, b.chart[code] ? b.chart[code][0] + ' (same as last time)' : '', !!b.chart[code]); }
  if (line.amt < 0 && /\b(fee|charge|charges|fees)\b/i.test(line.desc)) add('account:6900', 'Bank fees', true);
  return out.filter((o) => o.label).sort((x, y) => !!y.sure - !!x.sure);
}

/* Reading a bank's CSV. Every bank writes them differently. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function readDate(s, order) {
  s = (s || '').trim().replace(/[T ]\d{1,2}:\d\d.*$/, '');
  let y, m, d, x;
  if ((x = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)) || (x = s.match(/^(\d{4})(\d\d)(\d\d)$/))) [, y, m, d] = x;
  else if ((x = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ ,-]+(\d{2,4})$/))) { d = x[1]; m = MONTHS.indexOf(x[2].toLowerCase()) + 1; y = x[3]; }
  else if ((x = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{2,4})$/))) { m = MONTHS.indexOf(x[1].toLowerCase()) + 1; d = x[2]; y = x[3]; }
  else if ((x = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) { y = x[3]; [d, m] = order === 'mdy' ? [x[2], x[1]] : [x[1], x[2]]; }
  else return '';
  if (String(y).length === 2) y = '20' + y;
  const out = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  return validDate(out) ? out : '';
}
function readAmount(s) {
  s = (s || '').trim();
  if (!/\d/.test(s) || /[a-z]{4,}/i.test(s)) return null;
  const neg = /^\(.*\)$/.test(s) || /-/.test(s) || /\bDR\b/i.test(s);
  let n = s.replace(/[^\d.,]/g, '');
  if (/,\d{1,2}$/.test(n)) n = n.replace(/\./g, '').replace(',', '.'); else n = n.replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(n) || n === '.' || n === '') return null;
  const c = Math.round(Number(n) * 100);
  return neg ? -c : c;
}
function guessCsv(rows) {
  const width = Math.max(...rows.map((r) => r.length)), isDate = (x) => !!(readDate(x, 'dmy') || readDate(x, 'mdy'));
  let first = rows.findIndex((r) => r.some(isDate) && r.some((x) => !isDate(x) && readAmount(x) !== null));
  if (first < 0) return null;
  const head = (first > 0 ? rows[first - 1] : []).map((x) => x.trim().toLowerCase()), body = rows.slice(first);
  const find = (re, not) => head.findIndex((x) => re.test(x) && !(not && not.test(x)));
  const names = Array.from({ length: width }, (_, i) => (first > 0 && rows[first - 1][i]?.trim()) || 'Column ' + (i + 1));
  let date = find(/date/); if (date < 0 || !isDate(body[0][date])) date = body[0].findIndex(isDate);
  let desc = find(/descr|detail|narrat|memo|payee|particular|name|transaction/, /date|amount|type|id|ref/);
  if (desc < 0) { const len = Array.from({ length: width }, (_, i) => (i === date ? -1 : body.slice(0, 20).reduce((t, r) => t + (/[a-z]{3}/i.test(r[i] || '') ? r[i].length : 0), 0))); desc = len.indexOf(Math.max(...len)); }
  const amount = find(/^(amount|value|transaction amount|amt)\b/, /balance/), out = find(/debit|money out|paid out|withdraw/, /balance|card/), inn = find(/credit|money in|paid in|deposit/, /balance|card/);
  const g = { names, date, desc, amount: -1, out: -1, in: -1, order: 'dmy', unsure: false, body };
  if (out >= 0 && inn >= 0 && out !== inn) { g.out = out; g.in = inn; } else if (amount >= 0) g.amount = amount;
  else g.amount = body[0].findIndex((x, i) => i !== date && i !== desc && readAmount(x) !== null);
  const parts = body.map((r) => (r[date] || '').match(/^\s*(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/)).filter(Boolean);
  if (parts.some((p) => Number(p[2]) > 12)) g.order = 'mdy'; else if (parts.length && !parts.some((p) => Number(p[1]) > 12)) g.unsure = true;
  return g;
}
const hash = (s) => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); };
function csvLines(g, co, have, todayIs) {
  const seen = {}, lines = [], skip = { old: 0, dup: 0, bad: 0 };
  for (const r of g.body) {
    const date = readDate(r[g.date], g.order), desc = uncell(r[g.desc]).replace(/\s+/g, ' ').slice(0, 200) || 'No description';
    let amt = g.amount >= 0 ? readAmount(r[g.amount]) : (Math.abs(readAmount(r[g.in]) || 0) - Math.abs(readAmount(r[g.out]) || 0));
    if (g.flip && amt) amt = -amt;
    if (!date || !amt || date > todayIs) { skip.bad++; continue; }
    if (co.start && date < co.start) { skip.old++; continue; }
    // Same day, words and amount can really happen twice, so repeats inside one file get their own number.
    const k = date + '|' + desc.toLowerCase() + '|' + amt; seen[k] = (seen[k] || 0) + 1;
    const id = 'b' + hash(k + '|' + seen[k]);
    if (have.has(id)) { skip.dup++; continue; }
    lines.push({ id, date, desc, amt });
  }
  return { lines, skip };
}

/* ---------- Reports: rows of [label, cents, style] ---------- */
function reports(books, data, from, to, todayIs) {
  const ch = books.chart, code = (t) => Object.keys(ch).filter((k) => ch[k][1] === t).sort(), P = books.balances(from, to), S = books.balances(null, to), sum = (b, l) => l.reduce((t, k) => t + (b[k] || 0), 0);
  const inc = code('R').filter((k) => P[k]), exp = code('X').filter((k) => k !== '5000' && P[k]), sales = -sum(P, code('R')), cost = P[5000] || 0, profit = sales - sum(P, code('X'));
  const pnl = [...inc.map((k) => [ch[k][0], -P[k]]), ['Total income', sales, 'b'], ['Cost of items sold', -cost], ['Gross profit', sales - cost, 'b'], ...exp.map((k) => [ch[k][0], -P[k]]), ['Total expenses', -sum(P, exp), 'b'], ['Profit', profit, 'total']];
  const A = code('A').filter((k) => S[k]), L = code('L').filter((k) => S[k]), E = code('E').filter((k) => S[k]), kept = -sum(S, [...code('R'), ...code('X')]);
  const assets = sum(S, A), owes = -sum(S, L), own = -sum(S, E) + kept;
  const sheet = [['What the business has', null, 'b'], ...A.map((k) => [ch[k][0], S[k], 'in']), ['Total', assets, 'b'], ['What it owes', null, 'b'], ...L.map((k) => [ch[k][0], -S[k], 'in']), ['Total', owes, 'b'], ['The owner’s share', null, 'b'], ...E.map((k) => [ch[k][0], -S[k], 'in']), ['Profit kept in the business', kept, 'in'], ['Total', own, 'b'], ['Owed plus owner’s share', owes + own, 'total']];
  const aging = (kind) => {
    const rows = data[kind].map((v) => [v, books.leftOn(v)]).filter((x) => x[1] > 0).sort((a, b) => a[0].due.localeCompare(b[0].due));
    const late = (v) => Math.round((Date.parse(todayIs) - Date.parse(v.due)) / 864e5);
    const group = (name, ok) => { const r = rows.filter(([v]) => ok(late(v))); return r.length ? [[name, r.reduce((t, x) => t + x[1], 0), 'b'], ...r.map(([v, n]) => [(kind === 'invoices' ? v.id + ', ' : '') + v.who + ', due ' + showDate(v.due), n, 'in'])] : []; };
    return [...group('Not due yet', (n) => n <= 0), ...group('1 to 30 days late', (n) => n > 0 && n <= 30), ...group('31 to 60 days late', (n) => n > 30 && n <= 60), ...group('More than 60 days late', (n) => n > 60), ['Total', rows.reduce((t, x) => t + x[1], 0), 'total']];
  };
  let charged = 0, claimed = 0;
  books.entries.forEach((e) => { if (e.date < from || e.date > to) return; const n = books.on(e, '2200'), first = e.rev ? books.entries.find((x) => x.id === e.rev) : e; if (first && first.type === 'invoice') charged -= n; else if (first && first.type === 'bill') claimed += n; });
  const keys = Object.keys(S).filter((k) => S[k]).sort(), dr = keys.reduce((t, k) => t + Math.max(0, S[k]), 0), cr = keys.reduce((t, k) => t + Math.max(0, -S[k]), 0);
  return {
    pnl: { name: 'Profit and loss', period: true, rows: pnl, sales, cost, other: sum(P, exp), profit },
    sheet: { name: 'Balance sheet', rows: sheet, ok: assets === owes + own },
    owed: { name: 'Who owes you', now: true, rows: aging('invoices') },
    owe: { name: 'Who you owe', now: true, rows: aging('bills') },
    tax: { name: 'Tax', period: true, rows: [['Tax you charged customers', charged], ['Tax on your bills', -claimed], [charged - claimed < 0 ? 'More paid than charged' : 'Difference for this period', charged - claimed, 'b'], ['Tax to pay in your books at the end', -(S[2200] || 0), 'total']] },
    trial: { name: 'Trial balance', table: keys.map((k) => [k.length === 4 ? k : '', ch[k] ? ch[k][0] : k, Math.max(0, S[k]), Math.max(0, -S[k])]), dr, cr, ok: dr === cr }
  };
}
