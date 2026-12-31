/* Screens and actions. */

const CURRENCIES = ['USD', 'GBP', 'CAD', 'AUD', 'EUR', 'NZD', 'SGD', 'PHP'];
const NAV = [['home', 'Home'], ['invoices', 'Invoices'], ['bills', 'Bills and expenses'], ['bank', 'Bank'], ['items', 'Items and stock'], ['reports', 'Reports'], ['ledger', 'Ledger'], ['autos', 'Automations'], ['settings', 'Settings']];
const ROLES = { owner: 'Owner', bookkeeper: 'Bookkeeper', accountant: 'Accountant, view only' };
const EVENTS = [['invoice.created', 'A new invoice is saved', 'Email it to the customer from n8n'], ['invoice.reminder', 'You press Send reminder on a late invoice', 'Send the reminder by email or text'], ['payment.received', 'A customer payment is recorded', 'Send a thank-you or tell your team'], ['stock.low', 'An item drops below its minimum', 'Message whoever buys stock']];

let store = null;
const ui = { busy: false, invTab: 'Open', billTab: 'Open', bankTab: 'To match', q: '', limit: 100, pick: {}, rep: 'pnl', period: 'This month', from: '', to: '', acct: '', view: null, w: {} };
const app = document.getElementById('app');
const C = () => store.companies.find((c) => c.id === store.active);
const D = () => store.data;
let memo = {};
const B = () => { if (memo.data !== store.data || memo.co !== C()) memo = { data: store.data, co: C(), books: makeBooks(C(), store.data) }; return memo.books; };
const isOwner = () => C().ownerUid === store.user.uid;
const can = () => ['owner', 'bookkeeper'].includes(C().members[store.user.uid]?.role);
const cash = (n) => money(n, C().currency);
const plain = (n) => (n / 100).toFixed(2);
const btn = (label, onclick, cls = '', extra = {}) => h('button', { type: 'button', class: 'btn ' + cls, onclick, ...extra }, label);
const chip = (text, tone) => h('span', { class: 'chip ' + tone }, text);
const field = (label, input, hint) => h('label', { class: 'field' }, label, input, hint && h('span', { class: 'mute small-text' }, hint));
const options = (list) => list.map((o) => (Array.isArray(o) ? h('option', { value: o[0] }, o[1]) : o));
const select = (value, list, onchange, extra = {}) => { const el = h('select', { class: 'in', ...extra, onchange: (e) => onchange && onchange(e.target.value) }, options(list)); el.value = value; return el; };
const many = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const run = (p) => Promise.resolve(p).catch(showError);

/* ---------- Messages and dialogs ---------- */
function toast(text, action) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: 'toast', role: 'status' }, h('span', {}, text), action && btn(action[0], () => { el.remove(); action[1](); }, 'small'));
  document.body.append(el);
  setTimeout(() => el.remove(), action ? 9000 : 5000);
}
function explain(e) {
  if (e instanceof UserError) return e.message;
  const code = e && e.code ? String(e.code) : '';
  if (code === 'kwenta-offline') return 'You are offline. Records are saved only with internet, so nothing was saved.';
  if (code === 'kwenta-slow') return 'The server is slow to answer. Check your internet, then look for this record in the list before saving it again.';
  if (code.includes('popup-closed') || code.includes('cancelled-popup')) return '';
  if (code.includes('popup-blocked')) return 'Your browser blocked the Google window. Allow pop-ups for this site, then try again.';
  if (code.includes('unauthorized-domain')) return 'This web address is not allowed to use the login yet. Add it in Firebase, under Authentication, Settings, Authorized domains.';
  if (code.includes('operation-not-allowed') || code.includes('configuration-not-found')) return 'Google login is not turned on yet in Firebase, under Authentication.';
  if (code.includes('already-exists') || code.includes('permission-denied')) return 'Not saved. Someone may have saved the same thing just now, or you may not have permission. Check the list, then try again.';
  if (code.includes('unavailable') || code.includes('network')) return 'No connection to the server. Check your internet and try again.';
  if (code.includes('resource-exhausted')) return 'The free daily limit for saving has been reached. Try again tomorrow.';
  console.error(e);
  return 'Something went wrong. Please try again.';
}
const showError = (e) => { const m = explain(e); if (m) toast(m); };
function dialog(title, body, buttons, cls = '') {
  const el = h('dialog', { class: 'dialog ' + cls, 'aria-label': title }, h('h2', {}, title), body, buttons && h('div', { class: 'actions' }, buttons));
  el.addEventListener('close', () => el.remove());
  document.body.append(el); el.showModal();
  return el;
}
/* A form that stays open until the save has really worked. */
function sheet(title, body, label, onSave, cls = '') {
  const err = h('div', { role: 'alert' }), save = h('button', { class: 'btn go', type: 'submit' }, label);
  const el = h('dialog', { class: 'dialog ' + cls, 'aria-label': title }, h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (save.disabled) return;
      save.disabled = true; save.textContent = 'Saving...'; err.replaceChildren();
      try { const after = await onSave(); el.close(); if (typeof after === 'function') after(); }
      catch (x) { const m = explain(x); err.replaceChildren(h('p', { class: 'warn bad' }, m)); err.scrollIntoView({ block: 'nearest' }); }
      save.disabled = false; save.textContent = label;
    }
  }, h('h2', {}, title), body, h('div', { class: 'gap-top' }, err), h('div', { class: 'actions' }, btn('Cancel', () => el.close()), save)));
  el.addEventListener('close', () => el.remove());
  document.body.append(el); el.showModal();
  return el;
}
/* Simple forms from a list of fields. */
function form(title, fields, values, onSave, label = 'Save') {
  const v = {}, make = (f) => {
    v[f.key] = values[f.key] ?? f.value ?? '';
    const set = (e) => { v[f.key] = e.target.value; };
    if (f.options) { if (!v[f.key]) v[f.key] = f.options[0][0] ?? f.options[0]; return field(f.label, select(v[f.key], f.options.map((o) => (Array.isArray(o) ? o : [o, o])), (x) => { v[f.key] = x; }), f.hint); }
    if (f.type === 'textarea') return field(f.label, h('textarea', { class: 'in', rows: 4, maxlength: 1000, value: v[f.key], oninput: set }), f.hint);
    return field(f.label, h('input', { class: 'in', value: v[f.key], oninput: set, onchange: set, maxlength: f.max || 200, autocomplete: 'off', placeholder: f.ph, ...(f.type === 'money' ? { type: 'number', min: 0, step: '0.01', inputmode: 'decimal' } : f.type === 'qty' ? { type: 'number', min: 0, step: 'any', inputmode: 'decimal' } : { type: f.type || 'text' }) }), f.hint);
  };
  return sheet(title, h('div', { class: 'stack' }, fields.filter(Boolean).map(make)), label, () => onSave(v));
}
function ask(title, text, label, onYes, mustType) {
  if (!mustType) return sheet(title, h('p', {}, text), label, onYes, 'ask');
  const input = h('input', { class: 'in', autocomplete: 'off' });
  return sheet(title, h('div', { class: 'stack' }, h('p', {}, text), field('Type ' + mustType + ' to confirm', input)), label, () => { if (input.value.trim() !== mustType) stop('The name does not match yet.'); return onYes(); }, 'ask');
}

/* ---------- Saving ---------- */
const context = () => ({ co: C(), data: D(), books: B(), user: store.user, today: today() });
async function act(name, arg) {
  if (!can()) stop('You can look at these books but not change them.');
  const before = B(), r = ACT[name](context(), arg);
  await store.commit(r.ops);
  toast(r.msg);
  if (name === 'invoice') {
    hook('invoice.created', invoiceFacts(r.doc, r.doc.total));
    r.doc.lines.forEach((l) => { const it = D().items.find((i) => i.id === l.item); if (it && it.kind === 'stock' && it.min > 0) { const was = before.stock(it.id).qty, now = qtyOf(was - l.qty); if (was >= it.min && now < it.min) hook('stock.low', { item: it.name, left: now, minimum: it.min }); } });
  }
  if (r.left !== undefined && arg.doc?.kind === 'invoice') hook('payment.received', { ...invoiceFacts(arg.doc, r.left), paid: plain(toCents(arg.amount)) });
  return r;
}
const shareLink = (id) => location.origin + location.pathname + '#view/' + id;
const invoiceFacts = (v, left) => ({ invoice: v.id, customer: v.who, email: v.email || '', date: v.date, due: v.due, total: plain(v.total), left: plain(left), link: v.share ? shareLink(v.share) : '' });
/* A plain form post, so n8n's Webhook node accepts it from any website without extra settings. */
async function hook(event, facts, test) {
  const c = C();
  if (store.kind !== 'cloud' || !c.hook || (!test && !(c.events || []).includes(event))) return false;
  try { await fetch(c.hook, { method: 'POST', mode: 'no-cors', body: new URLSearchParams({ event, company: c.name, currency: c.currency, ...facts }) }); return true; } catch (e) { toast('Saved here, but n8n could not be reached.'); return false; }
}

/* ---------- Forms ---------- */
const names = (id, list) => h('datalist', { id }, [...new Set(list)].sort().map((n) => h('option', { value: n })));
function newInvoice(copy) {
  const c = C(), first = D().items.find((i) => !i.off), blank = () => (first ? { item: first.id, desc: first.name, qty: '1', price: plain(first.price) } : { item: '', desc: '', qty: '1', price: '' });
  const v = { who: copy?.who || '', email: copy?.email || '', date: today(), due: addDays(today(), 14), rate: String(copy ? copy.rate : c.taxRate), note: copy?.note || '', lines: copy ? copy.lines.map((l) => ({ ...l, qty: String(l.qty), price: plain(l.price) })) : [blank()] };
  const rows = h('div', { class: 'stack' }), total = h('div', { class: 'totals', 'aria-live': 'polite' });
  const sums = () => { const t = invoiceTotals(v.lines.map((l) => ({ qty: qtyOf(l.qty), price: toCents(l.price) })), Number(v.rate) || 0); total.replaceChildren(h('span', {}, 'Subtotal ' + cash(t.sub)), h('span', {}, c.taxName + ' ' + cash(t.tax)), h('b', {}, 'Total ' + cash(t.total))); };
  const draw = () => {
    rows.replaceChildren(...v.lines.map((l, i) => {
      const it = D().items.find((x) => x.id === l.item);
      const inp = (key, label, extra) => field(label, h('input', { class: 'in', value: l[key], oninput: (e) => { l[key] = e.target.value; sums(); }, ...extra }));
      return h('div', { class: 'inv-line' },
        field('Item', select(l.item, [...D().items.filter((x) => !x.off || x.id === l.item).map((x) => [x.id, x.name]), ['', 'Something else']], (id) => { const n = D().items.find((x) => x.id === id); Object.assign(l, n ? { item: id, desc: n.name, price: plain(n.price) } : { item: '', desc: '' }); draw(); }), it && it.kind === 'stock' ? B().stock(it.id).qty + ' in stock' : null),
        !l.item && inp('desc', 'Description', { maxlength: 200 }), inp('qty', 'Quantity', { type: 'number', min: 0, step: 'any', inputmode: 'decimal' }), inp('price', 'Price each', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal' }),
        v.lines.length > 1 && btn('Remove', () => { v.lines.splice(i, 1); draw(); }, 'small'));
    }));
    sums();
  };
  const f = (key, label, extra) => field(label, h('input', { class: 'in', value: v[key], oninput: (e) => { v[key] = e.target.value; if (key === 'rate') sums(); }, onchange: (e) => { v[key] = e.target.value; }, autocomplete: 'off', ...extra }));
  draw();
  sheet('New invoice', h('div', { class: 'stack' }, names('customers', D().invoices.map((x) => x.who)),
    h('div', { class: 'pair' }, f('who', 'Customer', { list: 'customers', maxlength: 120 }), f('email', 'Their email (optional)', { type: 'email' })),
    h('div', { class: 'pair' }, f('date', 'Invoice date', { type: 'date' }), f('due', 'Pay by', { type: 'date' })),
    rows, h('div', {}, btn('Add another line', () => { if (v.lines.length < 30) { v.lines.push(blank()); draw(); } }, 'small')),
    h('div', { class: 'pair' }, f('rate', c.taxName + ' in percent', { type: 'number', min: 0, max: 100, step: 'any' }), f('note', 'Note on the invoice (optional)', { maxlength: 1000 })), total),
    'Save invoice', async () => { const r = await act('invoice', v); return () => go('invoices/' + r.id); }, 'wide');
}
function newBill() {
  const c = C(), v = { who: '', no: '', date: today(), due: today(), what: '6400', qty: '1', total: '', tax: '', paid: '1000', note: '' };
  const stock = D().items.filter((i) => i.kind === 'stock' && !i.off), tax = h('input', { class: 'in', type: 'number', min: 0, step: '0.01', inputmode: 'decimal', oninput: (e) => { v.tax = e.target.value; } });
  const qty = field('How many', h('input', { class: 'in', type: 'number', min: 0, step: 'any', value: v.qty, oninput: (e) => { v.qty = e.target.value; } })), due = field('Pay by', h('input', { class: 'in', type: 'date', value: v.due, onchange: (e) => { v.due = e.target.value; } }));
  qty.hidden = true; due.hidden = true;
  const f = (key, label, extra) => field(label, h('input', { class: 'in', value: v[key], oninput: (e) => { v[key] = e.target.value; }, onchange: (e) => { v[key] = e.target.value; if (key === 'date' && v.due < v.date) { v.due = v.date; due.querySelector('input').value = v.due; } }, autocomplete: 'off', ...extra }));
  sheet('Add bill or expense', h('div', { class: 'stack' }, names('suppliers', D().bills.map((x) => x.who)),
    f('who', 'Paid to or bought from', { list: 'suppliers', maxlength: 120 }),
    h('div', { class: 'pair' }, field('What it was for', select(v.what, [h('optgroup', { label: 'Expenses' }, options(spendCodes(c).map((k) => [k, B().chart[k][0]]))), stock.length > 0 && h('optgroup', { label: 'Stock you sell' }, options(stock.map((i) => ['item:' + i.id, i.name])))].filter(Boolean), (x) => { v.what = x; qty.hidden = !x.startsWith('item:'); })), qty),
    h('div', { class: 'pair' }, f('total', 'Total paid or owed', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal' }), h('div', { class: 'stack tight' }, field(c.taxName + ' you can claim back', tax, 'Leave empty if there is none'), c.taxRate > 0 && btn('Work out ' + c.taxRate + '%', () => { const t = toCents(v.total); v.tax = plain(Math.round((t * c.taxRate) / (100 + c.taxRate))); tax.value = v.tax; }, 'small'))),
    h('div', { class: 'pair' }, f('date', 'Date', { type: 'date' }), field('Payment', select(v.paid, [['1000', 'Already paid from the bank'], ['1010', 'Already paid in cash'], ['', 'Not paid yet']], (x) => { v.paid = x; due.hidden = !!x; }))), due,
    h('div', { class: 'pair' }, f('no', 'Bill or receipt number (optional)', { maxlength: 60 }), f('note', 'Note (optional)', { maxlength: 1000 }))),
    'Save', async () => { await act('bill', { ...v, due: v.paid ? v.date : v.due }); if (location.hash.startsWith('#bills')) { ui.billTab = v.paid ? 'Paid' : 'Open'; render(); } }, 'wide');
}
function payForm(doc) {
  const left = B().leftOn(doc);
  form(doc.kind === 'bill' ? 'Pay ' + doc.who : 'Payment for ' + doc.id, [{ key: 'amount', label: 'Amount', type: 'money', value: plain(left), hint: cash(left) + ' is still owed' }, { key: 'date', label: 'Date', type: 'date', value: today() }, { key: 'method', label: doc.kind === 'bill' ? 'Paid from' : 'Received in', options: [['1000', 'Bank account'], ['1010', 'Cash']] }], {}, (v) => act('pay', { doc, ...v }), 'Record payment');
}
function editItem(it) {
  const save = async (v) => { await act('item', { ...v, id: it?.id }); };
  if (it) return form('Edit item', [{ key: 'name', label: 'Name' }, { key: 'price', label: 'Selling price', type: 'money' }, it.kind === 'stock' && { key: 'min', label: 'Warn me below', type: 'qty' }], { ...it, price: plain(it.price) }, save);
  const pick = dialog('Add item', h('div', { class: 'stack' }, h('p', {}, 'Do you count how many you have left?'), btn('Yes, it is a product I stock', () => { pick.close(); form('Add product', [{ key: 'name', label: 'Name', ph: 'Paper cups, box of 500' }, { key: 'price', label: 'Selling price', type: 'money' }, { key: 'qty', label: 'How many you have now', type: 'qty', value: '0' }, { key: 'cost', label: 'What each one cost you', type: 'money', hint: 'Only needed if you have some now' }, { key: 'min', label: 'Warn me below', type: 'qty', value: '0' }], {}, (v) => save({ ...v, kind: 'stock' })); }, 'go'), btn('No, it is a service', () => { pick.close(); form('Add service', [{ key: 'name', label: 'Name', ph: 'Website design, per day' }, { key: 'price', label: 'Price', type: 'money' }], {}, (v) => save({ ...v, kind: 'service' })); })), [btn('Cancel', () => pick.close())]);
}
function manualEntry() {
  const list = Object.entries(B().chart).filter(([k]) => !CONTROL.includes(k)).sort((a, b) => a[1][0].localeCompare(b[1][0])).map(([k, x]) => [k, x[0]]);
  form('Add ledger entry', [{ key: 'memo', label: 'What happened', ph: 'Owner took money out' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'debit', label: 'Debit', options: list, value: '3100' }, { key: 'credit', label: 'Credit', options: list, value: '1000' }, { key: 'date', label: 'Date', type: 'date', value: today() }], {}, (v) => act('manual', v));
}
const confirmUndo = (e) => ask('Undo this entry?', '"' + e.memo + '" stays in the ledger, and a second entry cancels it out. That way your history is never lost.', 'Undo it', () => act('undo', e));

function importBank() {
  const input = h('input', { type: 'file', accept: '.csv,text/csv' });
  input.addEventListener('change', async () => {
    const file = input.files[0]; if (!file) return;
    const rows = parseCsv(await file.text()), g = rows.length ? guessCsv(rows) : null;
    if (!g) return toast('No dates and amounts found in that file. Download the CSV version from your bank, not PDF or Excel.');
    const cols = g.names.map((n, i) => [String(i), n]), none = [['-1', 'Not in this file']], out = h('div', { class: 'stack tight' });
    let res;
    const draw = () => {
      res = csvLines(g, C(), new Set(D().bank.map((l) => l.id)), today());
      const s = res.skip;
      out.replaceChildren(h('b', {}, many(res.lines.length, 'new line')), ...res.lines.slice(0, 4).map((l) => h('div', { class: 'between small-text' }, h('span', { class: 'break' }, showDate(l.date) + ', ' + l.desc), h('b', {}, cash(l.amt)))),
        ...[s.dup && many(s.dup, 'line') + ' already imported, skipped', s.old && many(s.old, 'line') + ' from before your books start, skipped', s.bad && many(s.bad, 'line') + ' without a usable date or amount, skipped'].filter(Boolean).map((x) => h('span', { class: 'mute small-text' }, x)));
    };
    const pick = (key, label, extra = []) => field(label, select(String(g[key]), [...extra, ...cols], (x) => { g[key] = Number(x); draw(); }));
    draw();
    sheet('Check your bank file', h('div', { class: 'stack' }, h('p', { class: g.unsure ? 'warn' : 'mute' }, g.unsure ? 'The dates could be read two ways. Please choose the right order.' : 'Make sure the lines below look right.'),
      h('div', { class: 'pair' }, pick('date', 'Date'), field('Date order', select(g.order, [['dmy', 'Day, month, year'], ['mdy', 'Month, day, year']], (x) => { g.order = x; draw(); }))), pick('desc', 'Description'),
      h('div', { class: 'pair' }, pick('amount', 'Amount', none), h('div', { class: 'pair' }, pick('out', 'Money out', none), pick('in', 'Money in', none))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { g.flip = e.target.checked; draw(); } }), 'Swap money in and money out'), h('div', { class: 'tpl' }, out)),
      'Import', async () => {
        if (!res.lines.length) stop('There is nothing new to import.');
        for (let i = 0; i < res.lines.length; i += 400) await store.commit(res.lines.slice(i, i + 400).map(({ id, ...l }) => ({ op: 'set', kind: 'bank', id, data: { ...l, entry: '', at: Date.now() } })));
        ui.bankTab = 'To match'; toast(many(res.lines.length, 'line') + ' imported.');
      }, 'wide');
  });
  input.click();
}

/* ---------- Shared bits ---------- */
const head = (title, sub, ...actions) => h('div', { class: 'head' }, h('div', {}, h('h1', {}, title), sub && h('div', { class: 'mute' }, sub)), h('div', { class: 'row' }, actions));
const tabs = (list, current, set) => h('div', { class: 'row', role: 'group' }, list.map((t) => { const [k, n] = Array.isArray(t) ? t : [t, t]; return btn(n, () => { set(k); ui.limit = 100; render(); }, k === current ? 'go' : '', { 'aria-pressed': String(k === current) }); }));
const empty = (title, text, action) => h('div', { class: 'empty' }, h('b', {}, title), h('p', {}, text), action);
/* Cells are [class, content]; on a phone the classes decide where each one sits. */
const table = (heads, rows) => h('div', { class: 'card scroll' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, heads.map((x) => h('th', { scope: 'col', class: /^>/.test(x) ? 'num' : '' }, x.replace('>', ''))))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map(([cls, x], i) => h(i ? 'td' : 'th', { class: cls, scope: i ? null : 'row' }, x)))))));
const more = (n) => n > ui.limit && h('div', {}, btn('Show more', () => { ui.limit += 200; render(); }));
const search = (label) => h('input', { class: 'in search', type: 'search', 'data-key': 'search', 'aria-label': label, placeholder: label, value: ui.q, oninput: (e) => { ui.q = e.target.value; ui.limit = 100; render(); } });
const has = (...xs) => xs.join(' ').toLowerCase().includes(ui.q.trim().toLowerCase());
const status = (v) => { const b = B(), left = b.leftOn(v); return b.voided(v) ? ['Cancelled', 'grey'] : left <= 0 ? ['Paid', 'green'] : v.due < today() ? ['Late', 'red'] : left < v.total ? ['Part paid', 'gold'] : ['Waiting', 'blue']; };
const inTab = (v, tab) => { const s = status(v)[0]; return tab === 'All' || (tab === 'Open' ? !['Paid', 'Cancelled'].includes(s) : s === tab); };
const newest = (a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0);

/* ---------- Screens ---------- */
function homeScreen() {
  const b = B(), T = today(), d = D(), month = T.slice(0, 8) + '01', r = reports(b, d, month, T, T).pnl;
  const open = d.invoices.filter((v) => b.leftOn(v) > 0), owe = d.bills.filter((v) => b.leftOn(v) > 0), late = open.filter((v) => v.due < T), lateB = owe.filter((v) => v.due < T), lines = d.bank.filter((l) => !l.entry), low = d.items.filter((i) => i.kind === 'stock' && !i.off && b.stock(i.id).qty < i.min);
  const list = (l) => l.slice(0, 2).map((v) => v.who + ', ' + cash(b.leftOn(v))).join('; ') + (l.length > 2 ? '; and ' + (l.length - 2) + ' more' : '');
  const todo = [late.length && [many(late.length, 'late invoice'), list(late), 'View', 'invoices'], lateB.length && [many(lateB.length, 'late bill'), list(lateB), 'View', 'bills'], lines.length && [many(lines.length, 'bank line') + ' to match', 'Confirm what each one was for', 'Match', 'bank'], low.length && [many(low.length, 'item') + ' running low', low.slice(0, 2).map((i) => i.name + ' (' + b.stock(i.id).qty + ' left)').join('; '), 'View', 'items']].filter(Boolean);
  const stat = (label, value, sub) => h('div', { class: 'stat' }, h('div', { class: 'mute small-text' }, label), h('div', { class: 'num-big' }, value), h('div', { class: 'mute small-text' }, sub));
  const mx = Math.max(1, r.sales, r.cost, r.other), bar = (label, n, tone) => h('div', {}, h('div', { class: 'between' }, h('span', {}, label), h('b', {}, cash(n))), h('div', { class: 'bar' }, h('div', { class: tone, style: 'width:' + Math.max(0, Math.min(100, Math.round((n / mx) * 100))) + '%' })));
  return [
    head(C().name, new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }), can() && btn('Add bill or expense', newBill), can() && btn('New invoice', () => newInvoice(), 'go')),
    h('div', { class: 'card stats' }, stat('In the bank', cash(b.now[1000]), lines.length ? many(lines.length, 'line') + ' to match' : b.now[1010] ? 'Plus ' + cash(b.now[1010]) + ' in cash' : 'By your books'), stat('Owed to you', cash(b.now[1100]), many(open.length, 'open invoice')), stat('You owe', cash(-(b.now[2000] || 0)), many(owe.length, 'open bill')), stat('Profit this month', cash(r.profit), 'After all costs')),
    h('div', { class: 'cols' },
      h('section', { class: 'card pad' }, h('h2', {}, 'Needs your attention'), todo.length ? todo.map(([t, sub, a, to]) => h('div', { class: 'line' }, h('div', { class: 'grow break' }, h('b', {}, t), h('div', { class: 'mute small-text' }, sub)), btn(a, () => { ui.bankTab = 'To match'; ui.invTab = ui.billTab = 'Open'; go(to); }, 'small'))) : h('p', { class: 'gap-top' }, d.entries.length < 2 ? 'Start with your first invoice or expense. Your products and services go under Items and stock.' : 'All caught up.')),
      h('section', { class: 'card pad stack' }, h('h2', {}, 'This month'), bar('Income', r.sales, 'b1'), bar('Cost of items sold', r.cost, 'b2'), bar('Other expenses', r.other, 'b3'), bar(r.profit < 0 ? 'Loss' : 'Profit', r.profit, 'b4'))),
    h('section', { class: 'card pad' }, h('h2', {}, 'Latest activity'), [...b.entries].reverse().slice(0, 6).map((e) => h('div', { class: 'line' }, h('span', { class: 'mute when' }, showDate(e.date)), h('span', { class: 'grow break' }, e.memo), h('b', {}, cash(Math.max(...e.d, ...e.c))))), !b.entries.length && h('p', { class: 'mute gap-top' }, 'Everything you record will show here.'))
  ];
}

function invoicesScreen(id) {
  const v = id && D().invoices.find((x) => x.id === id);
  if (v) return invoiceDetail(v);
  const list = D().invoices.filter((x) => inTab(x, ui.invTab) && has(x.id, x.who)).sort(newest);
  return [
    head('Invoices', cash(B().now[1100]) + ' owed to you', can() && btn('New invoice', () => newInvoice(), 'go')),
    h('div', { class: 'row' }, search('Search invoices'), tabs(['Open', 'Paid', 'Cancelled', 'All'], ui.invTab, (t) => { ui.invTab = t; })),
    list.length ? table(['Invoice', 'Customer', 'Pay by', '>Total', '>Still owed', 'Status'], list.slice(0, ui.limit).map((x) => { const s = status(x); return [['lead', h('a', { href: '#invoices/' + x.id }, x.id)], ['sub', x.who], ['sub2 due', showDate(x.due)], ['num extra', cash(x.total)], ['num', cash(B().leftOn(x))], ['tag', chip(...s)]]; }))
      : h('div', { class: 'card' }, D().invoices.length ? empty('Nothing here', 'Try another tab or clear the search.') : empty('No invoices yet', 'An invoice asks a customer to pay you.', can() && btn('Make your first invoice', () => newInvoice(), 'go'))), more(list.length)
  ];
}
/* The invoice as a customer sees it: on screen, on paper and at the shared link. */
function paper(c, v, left, voided) {
  const m = (n) => money(n, c.currency);
  return h('article', { class: 'card paper' },
    h('div', { class: 'between top-line' }, h('div', { class: 'break' }, h('h2', {}, c.name), c.address && h('div', { class: 'mute pre' }, c.address)), h('div', { class: 'right' }, h('h2', {}, 'Invoice ' + v.id), h('div', { class: 'mute' }, showDate(v.date, true)))),
    h('div', { class: 'between top-line' }, h('div', { class: 'break' }, h('div', { class: 'mute' }, 'Billed to'), h('b', {}, v.who)), h('div', { class: 'right' }, voided ? h('b', {}, 'Cancelled. Please do not pay.') : left <= 0 ? h('b', {}, 'Paid. Thank you.') : [h('div', { class: 'mute' }, 'Please pay by ' + showDate(v.due, true)), h('div', { class: 'num-big' }, m(left))])),
    h('div', { class: 'scroll' }, h('table', { class: 'lines' }, h('thead', {}, h('tr', {}, ['Item', 'Quantity', 'Price', 'Amount'].map((x, i) => h('th', { scope: 'col', class: i ? 'num' : '' }, x)))), h('tbody', {}, v.lines.map((l) => h('tr', {}, h('th', { scope: 'row' }, l.desc), h('td', { class: 'num' }, l.qty), h('td', { class: 'num' }, m(l.price)), h('td', { class: 'num' }, m(Math.round(l.qty * l.price + 1e-7))))))),
      ),
    h('div', { class: 'sum' }, h('div', {}, h('span', {}, 'Subtotal'), h('span', {}, m(v.sub))), v.rate > 0 && h('div', {}, h('span', {}, v.taxName + ', ' + v.rate + '%'), h('span', {}, m(v.tax))), h('div', { class: 'big' }, h('span', {}, 'Total'), h('span', {}, m(v.total))), !voided && left < v.total && left > 0 && [h('div', {}, h('span', {}, 'Already paid'), h('span', {}, m(v.total - left))), h('div', { class: 'big' }, h('span', {}, 'Still to pay'), h('span', {}, m(left)))]),
    v.note && h('p', { class: 'pre' }, v.note), c.payInfo && left > 0 && !voided && h('div', { class: 'tpl' }, h('b', {}, 'How to pay'), h('div', { class: 'pre' }, c.payInfo), h('div', {}, 'Please use ' + v.id + ' as the reference.')));
}
const snapshot = (c, v) => ({ co: { name: c.name, address: c.address || '', payInfo: c.payInfo || '', currency: c.currency }, inv: { id: v.id, who: v.who, date: v.date, due: v.due, lines: v.lines.map(({ desc, qty, price }) => ({ desc, qty, price })), sub: v.sub, tax: v.tax, rate: v.rate, taxName: v.taxName, total: v.total, note: v.note }, left: B().leftOn(v), voided: B().voided(v) });
async function makeLink(v) {
  if (v.share) return shareLink(v.share);
  const id = uid();
  await store.commit([{ op: 'set', kind: 'shared', id, data: snapshot(C(), v) }, { op: 'update', kind: 'invoices', id: v.id, data: { share: id } }]);
  return shareLink(id);
}
async function copyLink(v) {
  const link = await makeLink(v);
  try { await navigator.clipboard.writeText(link); toast('Link copied. Anyone with it can see this invoice.'); } catch (e) { const el = dialog('Copy this link', h('input', { class: 'in', readonly: true, value: link, onfocus: (x) => x.target.select() }), [btn('Close', () => el.close())]); }
}
async function emailInvoice(v, late) {
  const link = await makeLink(v), left = cash(B().leftOn(v)), c = C();
  if (late && store.kind === 'cloud' && c.hook && (c.events || []).includes('invoice.reminder')) { if (await hook('invoice.reminder', { ...invoiceFacts({ ...v, share: link.split('#view/')[1] }, B().leftOn(v)) })) toast('Reminder sent to n8n.'); return; }
  const text = late ? 'Hi ' + v.who + ',\n\nThis is a friendly reminder that invoice ' + v.id + ' for ' + left + ' was due on ' + showDate(v.due, true) + '. If you have already paid, thank you, and please ignore this message.\n\nYou can see it here: ' + link + '\n\nThank you,\n' + c.name : 'Hi ' + v.who + ',\n\nHere is invoice ' + v.id + ' for ' + left + ', due on ' + showDate(v.due, true) + '.\n\nYou can see it here: ' + link + '\n\nThank you,\n' + c.name;
  location.href = 'mailto:' + encodeURIComponent(v.email || '').replace('%40', '@') + '?subject=' + encodeURIComponent((late ? 'Reminder: invoice ' : 'Invoice ') + v.id + ' from ' + c.name) + '&body=' + encodeURIComponent(text);
}
function invoiceDetail(v) {
  const b = B(), left = b.leftOn(v), voided = b.voided(v), pays = b.payments(v), late = left > 0 && v.due < today();
  return [
    h('a', { href: '#invoices', class: 'back' }, 'Back to all invoices'),
    head(v.id, v.who, chip(...status(v)), can() && left > 0 && btn('Record payment', () => payForm(v), 'go')),
    h('div', { class: 'row noprint' }, can() && !voided && btn('Copy link for customer', () => run(copyLink(v))), can() && !voided && left > 0 && btn(late ? 'Send reminder' : 'Email it', () => run(emailInvoice(v, late))), btn('Print or save as PDF', () => print()), can() && btn('Copy to new invoice', () => newInvoice(v)), can() && !voided && btn('Cancel invoice', () => (pays.length ? toast('Undo its payments first, below.') : ask('Cancel ' + v.id + '?', 'The invoice stays on record as cancelled, and any stock on it goes back.', 'Cancel invoice', () => act('undo', b.entries.find((e) => e.id === v.id)))), 'danger')),
    pays.length > 0 && h('section', { class: 'card pad noprint' }, h('h2', {}, 'Payments'), pays.map((e) => h('div', { class: 'line' }, h('span', { class: 'grow' }, showDate(e.date) + (e.a.includes('1010') ? ', cash' : ', bank')), h('b', {}, cash(-b.on(e, '1100'))), can() && btn('Undo', () => confirmUndo(e), 'small')))),
    paper(C(), v, left, voided)
  ];
}

function billsScreen() {
  const b = B(), list = D().bills.filter((x) => inTab(x, ui.billTab) && has(x.who, x.label, x.no)).sort(newest);
  const open = (v) => { const pays = b.payments(v), el = dialog(v.who, h('div', { class: 'stack tight' }, [['For', v.label], ['Date', showDate(v.date)], ['Total', cash(v.total)], ['Tax in it', cash(v.tax)], ['Still owed', cash(b.leftOn(v))], v.no && ['Number', v.no], v.note && ['Note', v.note]].filter(Boolean).map(([k, x]) => h('div', { class: 'between' }, h('span', { class: 'mute' }, k), h('span', { class: 'break right' }, x))), pays.map((e) => h('div', { class: 'line' }, h('span', { class: 'grow' }, 'Paid ' + cash(b.on(e, '2000')) + ', ' + showDate(e.date)), can() && btn('Undo', () => { el.close(); confirmUndo(e); }, 'small')))),
    [can() && !b.voided(v) && btn('Cancel this bill', () => { el.close(); ask('Cancel this bill?', 'It stays on record as cancelled' + (pays.length ? ', and its payment is cancelled too' : '') + '.', 'Cancel bill', () => act('voidBill', v)); }, 'danger push'), btn('Close', () => el.close())]); };
  return [
    head('Bills and expenses', cash(-(b.now[2000] || 0)) + ' to pay', can() && btn('Add bill or expense', newBill, 'go')),
    h('div', { class: 'row' }, search('Search bills'), tabs(['Open', 'Paid', 'Cancelled', 'All'], ui.billTab, (t) => { ui.billTab = t; })),
    list.length ? table(['Paid to', 'For', 'Date', '>Total', 'Status', ''], list.slice(0, ui.limit).map((v) => [['lead', h('button', { type: 'button', class: 'link', onclick: () => open(v) }, v.who)], ['sub', v.label], ['sub2', showDate(v.date)], ['num', cash(v.total)], ['tag', chip(...status(v))], ['do', can() && b.leftOn(v) > 0 && btn('Pay', () => payForm(v), 'small')]]))
      : h('div', { class: 'card' }, D().bills.length ? empty('Nothing here', ui.billTab === 'Open' ? 'You have no unpaid bills. Paid ones are under Paid.' : 'Try another tab or clear the search.') : empty('No bills or expenses yet', 'Record what the business spends, from rent to a box of pens.', can() && btn('Add the first one', newBill, 'go'))), more(list.length)
  ];
}

function bankScreen() {
  const b = B(), d = D(), T = today(), todo = d.bank.filter((l) => !l.entry).sort(newest), done = d.bank.filter((l) => l.entry).sort(newest), list = ui.bankTab === 'To match' ? todo : done;
  const opening = b.entries.filter((e) => e.type === 'opening').reduce((t, e) => t + b.on(e, '1000'), 0) + b.entries.filter((e) => e.type === 'undo' && String(e.rev).startsWith('opening')).reduce((t, e) => t + b.on(e, '1000'), 0);
  const stmt = opening + d.bank.reduce((t, l) => t + l.amt, 0), books = b.now[1000] || 0;
  const ahead = b.entries.filter((e) => !e.rev && !b.undone.has(e.id) && e.type !== 'opening' && b.on(e, '1000') && !b.matched.has(e.id)), aheadSum = ahead.reduce((t, e) => t + b.on(e, '1000'), 0);
  const others = Object.entries(b.chart).filter(([k]) => !CONTROL.includes(k) && k !== '1000').sort((x, y) => x[1][0].localeCompare(y[1][0]));
  const row = (l) => {
    if (l.entry) { const e = b.entries.find((x) => x.id === l.entry); return h('div', { class: 'bank-line' }, h('div', { class: 'what break' }, h('b', {}, l.desc), h('div', { class: 'mute small-text' }, showDate(l.date))), h('b', { class: 'amt' }, (l.amt > 0 ? '+' : '') + cash(l.amt)), h('div', { class: 'to break' }, !e ? '' : e.type === 'bank' ? b.chart[e.a.find((a) => a !== '1000')]?.[0] : e.memo), can() && btn('Undo', () => run(act('unmatch', l)), 'small')); }
    const s = suggest(b, d, l), pick = ui.pick[l.id] ?? (s[0]?.sure ? s[0].value : '');
    const sel = select(pick, [['', 'Choose what it was for'], s.length > 0 && h('optgroup', { label: 'Best guesses' }, options(s.map((x) => [x.value, x.label]))), h('optgroup', { label: 'Put it under' }, options(others.map(([k, x]) => ['account:' + k, x[0]]).filter((o) => !s.some((x) => x.value === o[0]))))].filter(Boolean), (x) => { ui.pick[l.id] = x; render(); }, { 'aria-label': 'What was ' + l.desc + ' for?', disabled: !can() });
    return h('div', { class: 'bank-line' }, h('div', { class: 'what break' }, h('b', {}, l.desc), h('div', { class: 'mute small-text' }, showDate(l.date))), h('b', { class: 'amt' }, (l.amt > 0 ? '+' : '') + cash(l.amt)), h('div', { class: 'to' }, sel),
      can() && btn('Confirm', async (e) => { e.target.disabled = true; try { await act('match', { line: l, choice: pick }); } catch (x) { showError(x); render(); } }, 'go', { disabled: !pick }), can() && btn('Remove', () => ask('Remove this bank line?', '"' + l.desc + '" will be taken off the list. Do this only if it was imported by mistake.', 'Remove', () => store.commit([{ op: 'delete', kind: 'bank', id: l.id }])), 'small'));
  };
  return [
    head('Bank', 'Match each bank line so nothing is missed', can() && btn('Import bank CSV', importBank, 'go')),
    d.bank.length > 0 && h('div', { class: 'card stats' }, h('div', { class: 'stat' }, h('div', { class: 'mute small-text' }, 'By your bank file'), h('div', { class: 'num-big' }, cash(stmt))), h('div', { class: 'stat' }, h('div', { class: 'mute small-text' }, 'By your books'), h('div', { class: 'num-big' }, cash(books))), h('div', { class: 'stat' }, h('div', {}, stmt === books && !todo.length ? chip('Bank and books agree', 'green') : chip(cash(Math.abs(stmt - books)) + ' difference', 'gold')))),
    ahead.length > 0 && d.bank.length > 0 && h('p', { class: 'mute' }, many(ahead.length, 'payment') + ' in your books (' + cash(aheadSum) + ') ' + (ahead.length === 1 ? 'is' : 'are') + ' not in the bank file yet. That is normal for recent ones.'),
    d.bank.length ? [tabs([['To match', 'To match (' + todo.length + ')'], ['Matched', 'Matched (' + done.length + ')']], ui.bankTab, (t) => { ui.bankTab = t; }), h('div', { class: 'card lines-box' }, list.length ? list.slice(0, ui.limit).map(row) : empty(ui.bankTab === 'To match' ? 'Everything is matched' : 'Nothing matched yet', ui.bankTab === 'To match' ? 'Import a new file when your bank has more.' : 'Lines you confirm show here.')), more(list.length)]
      : h('div', { class: 'card' }, empty('Bring in your bank lines', 'In your online bank, download your transactions as a CSV file, then import it here. The file is read on your device, and only the date, description and amount are saved.', can() && btn('Import bank CSV', importBank, 'go')))
  ];
}

function itemsScreen() {
  const b = B(), list = D().items.filter((i) => !i.off && has(i.name)).sort((x, y) => x.name.localeCompare(y.name)), stock = list.some((i) => i.kind === 'stock');
  return [
    head('Items and stock', cash(b.now[1200]) + ' worth of stock', can() && btn('Add item', () => editItem(), 'go')),
    D().items.length > 8 && h('div', { class: 'row' }, search('Search items')),
    list.length ? table(['Item', '>Price', 'Stock', '>Cost each', '>Stock value', ''], list.map((i) => { const s = b.stock(i.id), st = i.kind === 'stock'; return [['lead', i.name], ['num', cash(i.price)], ['sub', st ? [s.qty + ' in stock ', s.qty < i.min && chip('Low', 'gold')] : 'Service'], ['num extra', st && s.qty ? cash(Math.round(s.val / s.qty)) : ''], ['num extra', st ? cash(s.val) : ''], ['do', can() && h('div', { class: 'row' }, st && btn('Count', () => form('Count ' + i.name, [{ key: 'qty', label: 'How many are really there?', type: 'qty', value: String(s.qty) }, { key: 'date', label: 'Date', type: 'date', value: today() }], {}, (v) => act('count', { id: i.id, ...v })), 'small'), btn('Edit', () => editItem(i), 'small'))]]; }))
      : h('div', { class: 'card' }, empty('No items yet', 'Add the products and services you sell, so invoices fill themselves in.', can() && btn('Add your first item', () => editItem(), 'go'))),
    stock && h('p', { class: 'mute' }, 'To buy more stock, add a bill and choose the item. The cost of each item is the average of what you paid.')
  ];
}

const PERIODS = ['This month', 'Last month', 'This year', 'Last year', 'Choose dates'];
function span() {
  const T = today(), y = Number(T.slice(0, 4)), m = Number(T.slice(5, 7));
  if (ui.period === 'Last month') { const last = addDays(T.slice(0, 8) + '01', -1); return [last.slice(0, 8) + '01', last]; }
  if (ui.period === 'This year') return [y + '-01-01', T];
  if (ui.period === 'Last year') return [y - 1 + '-01-01', y - 1 + '-12-31'];
  if (ui.period === 'Choose dates') return [ui.from || T.slice(0, 8) + '01', ui.to || T];
  return [y + '-' + pad(m) + '-01', T];
}
function reportsScreen() {
  const [from, to] = span(), all = reports(B(), D(), from, to, today()), r = all[ui.rep], c = C();
  const when = r.now ? 'as of ' + showDate(today(), true) : r.period ? showDate(from, true) + ' to ' + showDate(to, true) : 'as of ' + showDate(to, true);
  const file = c.name.replace(/[^\w -]/g, '') + ' ' + r.name.toLowerCase() + ' ' + to + '.csv';
  const csv = () => download(file, toCsv([[c.name], [r.name, when], [], ...(r.table ? [['Code', 'Account', 'Debit', 'Credit'], ...r.table.map((x) => [x[0], x[1], plain(x[2]), plain(x[3])]), ['', 'Total', plain(r.dr), plain(r.cr)]] : r.rows.map((x) => [x[0], x[1] === null ? '' : plain(x[1])]))]), 'text/csv');
  const date = (key, label, v) => h('label', { class: 'row' }, label, h('input', { class: 'in short', type: 'date', value: v, onchange: (e) => { ui[key] = e.target.value; render(); } }));
  return [
    head('Reports', null, btn('Print or save as PDF', () => print()), btn('Download for Excel', csv)),
    h('div', { class: 'noprint' }, tabs(Object.entries(all).map(([k, x]) => [k, x.name]), ui.rep, (k) => { ui.rep = k; })),
    !r.now && h('div', { class: 'row noprint' }, select(ui.period, PERIODS.map((p) => [p, p]), (p) => { ui.period = p; render(); }, { class: 'in short', 'aria-label': 'Period' }), ui.period === 'Choose dates' && [date('from', 'From', from), date('to', 'To', to)]),
    h('section', { class: 'card pad report paper' }, h('h2', {}, r.name), h('div', { class: 'mute' }, c.name + ', ' + when),
      r.table ? h('table', { class: 'rep' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Account'), h('th', { scope: 'col', class: 'num' }, 'Debit'), h('th', { scope: 'col', class: 'num' }, 'Credit'))), h('tbody', {}, r.table.map((x) => h('tr', {}, h('th', { scope: 'row' }, x[0] + ' ' + x[1]), h('td', { class: 'num' }, x[2] ? cash(x[2]) : ''), h('td', { class: 'num' }, x[3] ? cash(x[3]) : ''))), h('tr', { class: 'total' }, h('th', { scope: 'row' }, 'Total'), h('td', { class: 'num' }, cash(r.dr)), h('td', { class: 'num' }, cash(r.cr)))))
        : h('table', { class: 'rep' }, h('tbody', {}, r.rows.map(([label, n, cls]) => h('tr', { class: cls || '' }, h('th', { scope: 'row' }, label), h('td', { class: 'num' }, n === null ? '' : cash(n)))))),
      r.ok !== undefined && h('p', { class: 'gap-top' }, r.ok ? chip('Checked: both sides are equal', 'green') : chip('The two sides are not equal', 'red')), ui.rep === 'tax' && h('p', { class: 'mute gap-top' }, 'A guide for your tax return. Tax rules differ by country, so check with an accountant before you file.'))
  ];
}

function ledgerScreen() {
  const b = B(), list = [...b.entries].reverse().filter((e) => (!ui.acct || e.a.includes(ui.acct)) && has(e.memo, e.byName));
  const csv = () => download(C().name.replace(/[^\w -]/g, '') + ' ledger ' + today() + '.csv', toCsv([['Date', 'What happened', 'Account', 'Debit', 'Credit', 'Recorded by'], ...b.entries.flatMap((e) => e.a.map((a, i) => [e.date, e.memo, b.chart[a]?.[0] || a, e.d[i] ? plain(e.d[i]) : '', e.c[i] ? plain(e.c[i]) : '', e.byName]))]), 'text/csv');
  const free = (e) => can() && !e.rev && !b.undone.has(e.id) && ['manual', 'opening', 'stock', 'bank', 'payment'].includes(e.type);
  return [
    head('Ledger', 'Everything recorded, with debits and credits', btn('Download for Excel', csv), can() && btn('Add entry', manualEntry)),
    h('div', { class: 'row' }, search('Search the ledger'), select(ui.acct, [['', 'All accounts'], ...Object.entries(b.chart).filter(([k]) => b.entries.some((e) => e.a.includes(k))).map(([k, x]) => [k, x[0]])], (x) => { ui.acct = x; render(); }, { class: 'in short', 'aria-label': 'Account' })),
    h('div', { class: 'card' }, list.length ? list.slice(0, ui.limit).map((e) => h('div', { class: 'entry' }, h('div', { class: 'between' }, h('div', { class: 'break' }, h('b', {}, e.memo), h('div', { class: 'mute small-text' }, showDate(e.date) + ', by ' + e.byName)), b.undone.has(e.id) ? chip('Undone', 'grey') : free(e) && btn('Undo', () => confirmUndo(e), 'small')),
      h('table', { class: 'rep' }, h('tbody', {}, e.a.map((a, i) => h('tr', {}, h('th', { scope: 'row' }, b.chart[a]?.[0] || a), h('td', { class: 'num' }, e.d[i] ? 'Debit ' + cash(e.d[i]) : ''), h('td', { class: 'num' }, e.c[i] ? 'Credit ' + cash(e.c[i]) : ''))))))) : empty('Nothing here yet', 'Invoices, bills and payments are written here by themselves.')), more(list.length)
  ];
}

function autosScreen() {
  const c = C(), own = isOwner();
  const link = () => form('Connect n8n', [{ key: 'hook', label: 'Webhook production URL', type: 'url', max: 500, ph: 'https://', hint: 'From the Webhook node in n8n, set to POST. Leave empty to disconnect.' }], c, async (v) => {
    const u = v.hook.trim(); if (u && !/^https:\/\/[^\s/]+\.[^\s/]+\//.test(u)) stop('Paste the full address, starting with https://');
    await store.updateCompany(c.id, { hook: u, events: u && !c.hook ? EVENTS.map((e) => e[0]) : c.events || [] }); toast(u ? 'Saved. Send a test to check it.' : 'Disconnected.');
  });
  return [
    head('Automations', 'KwentaKwarta tells your n8n when something happens, and n8n does the rest', own && store.kind === 'cloud' && btn(c.hook ? 'Change n8n link' : 'Connect n8n', link, c.hook ? '' : 'go'), own && c.hook && store.kind === 'cloud' && btn('Send a test', async () => { if (await hook('test', { invoice: 'INV-0000', customer: 'Test customer', email: '', total: '100.00', left: '100.00', due: today(), link: '' }, true)) toast('Test sent. Look for it in your n8n executions.'); })),
    store.kind === 'demo' && h('p', { class: 'warn' }, 'Automations work once you log in with Google.'), store.kind === 'cloud' && !c.hook && h('p', { class: 'warn' }, own ? 'Not connected yet.' : 'The owner has not connected n8n yet.'),
    h('div', { class: 'card pad' }, h('h2', {}, 'Tell n8n when'), EVENTS.map(([k, t, sub]) => h('label', { class: 'line' }, h('span', { class: 'grow' }, h('b', {}, t), h('span', { class: 'mute small-text block' }, 'For example: ' + sub.toLowerCase()), h('code', {}, k)), h('input', { type: 'checkbox', class: 'tick', checked: (c.events || []).includes(k), disabled: !own || !c.hook, onchange: (e) => run(store.updateCompany(c.id, { events: e.target.checked ? [...(c.events || []), k] : c.events.filter((x) => x !== k) })) })))),
    h('div', { class: 'card pad stack' }, h('h2', {}, 'What n8n receives'), h('p', {}, 'Simple fields you can use in the next nodes: event, company, currency, invoice, customer, email, date, due, total, left and link. Payments add paid. Low stock sends item, left and minimum.'), h('p', { class: 'mute' }, 'These go out while someone is using the app. Anyone in this company can see the webhook address, so invite only people you trust.'))
  ];
}

const inviteCards = () => store.invites.map((v) => h('div', { class: 'card pad between wrap' }, h('div', {}, h('b', {}, v.invitedBy + ' invited you to ' + v.cname), h('div', { class: 'mute' }, ROLES[v.role])), h('div', { class: 'row' }, btn('Decline', () => run(store.cancelInvite(v.id))), btn('Join', () => run(store.join(v).then(() => go('home'))), 'go'))));
const openingForm = () => form('Opening balances', [{ key: 'bank', label: 'In the bank', type: 'money' }, { key: 'cash', label: 'Cash on hand', type: 'money' }, { key: 'loan', label: 'Loans you owe', type: 'money' }], {}, (v) => act('opening', { ...v, date: C().start }));
function settingsScreen() {
  const c = C(), own = isOwner(), b = B(), theme = localStorage.getItem('kwentakwarta-theme') || 'auto', members = Object.entries(c.members || {}).filter(([id]) => c.memberUids.includes(id));
  const save = (patch) => store.updateCompany(c.id, patch).then(() => { toast('Saved.'); });
  const invite = () => form('Invite someone', [{ key: 'email', label: 'Their Google email', type: 'email' }, { key: 'role', label: 'What they can do', options: [['bookkeeper', 'Bookkeeper: record everything'], ['accountant', 'Accountant: look only']] }], {}, async (v) => {
    const email = v.email.trim().toLowerCase(); if (!/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(email)) stop('Check the email address.');
    if (members.some(([, m]) => m.email === email)) stop('That person is already on the team.');
    await store.invite(email, v.role);
    return () => { const el = dialog('Invite ready', h('p', {}, 'KwentaKwarta does not send emails itself. Send ' + email + ' the link ' + location.origin + location.pathname + ' and ask them to log in with that Google account. The invite will be waiting.'), [btn('Done', () => el.close(), 'go')]); };
  }, 'Invite');
  const details = () => form('Business details', [{ key: 'name', label: 'Business name', max: 80 }, { key: 'address', label: 'Address on invoices', type: 'textarea' }, { key: 'payInfo', label: 'How customers pay you', type: 'textarea', hint: 'Shown on every invoice, such as your bank name and account' }, !b.entries.length && { key: 'currency', label: 'Currency', options: CURRENCIES }], c, (v) => { if (!v.name.trim()) stop('Add the business name.'); return save({ name: v.name.trim(), address: v.address.trim(), payInfo: v.payInfo.trim(), ...(v.currency ? { currency: v.currency } : {}) }); });
  const taxForm = () => form('Tax', [{ key: 'taxName', label: 'Name of the tax', max: 30, ph: 'VAT, GST or Sales tax' }, { key: 'taxRate', label: 'Rate in percent', type: 'qty', hint: 'New invoices use this. Old ones keep their own rate.' }], { ...c, taxRate: String(c.taxRate) }, (v) => { const r = Number(v.taxRate) || 0; if (r < 0 || r > 100) stop('The rate must be from 0 to 100.'); return save({ taxName: v.taxName.trim() || 'Tax', taxRate: r }); });
  const lockForm = () => form('Close the books', [{ key: 'lock', label: 'Nobody can add or change anything up to', type: 'date', hint: 'Leave empty to reopen everything' }], c, (v) => { if (v.lock && v.lock > today()) stop('Choose a date up to today.'); return save({ lock: v.lock || '' }); });
  const catForm = () => form('Add category', [{ key: 'name', label: 'Name', max: 40, ph: 'Delivery' }, { key: 'type', label: 'Type', options: [['X', 'Expense'], ['R', 'Income']] }], {}, (v) => { const n = v.name.trim(); if (!n) stop('Add a name.'); if (Object.values(b.chart).some((x) => x[0].toLowerCase() === n.toLowerCase())) stop('You already have that category.'); return save({ cats: [...(c.cats || []), { id: 'x' + uid().slice(0, 8), name: n, type: v.type }] }); });
  const hasOpening = b.entries.some((e) => e.type === 'opening' && !b.undone.has(e.id));
  const line = (t, sub, action) => h('div', { class: 'line' }, h('div', { class: 'grow break' }, h('b', {}, t), h('div', { class: 'mute small-text pre' }, sub)), action);
  const leave = () => { sessionStorage.removeItem('kwentakwarta-demo'); run(store.signOut()); };
  return [
    head('Settings', c.name, btn('New company', () => { ui.w = {}; go('new'); })),
    h('div', { class: 'cols' },
      h('div', { class: 'stack wide' },
        h('section', { class: 'card pad' }, h('h2', {}, 'This company'),
          line('Business details', c.address || 'Add your address and how customers pay you', own && btn('Edit', details, 'small')),
          line(c.taxName + ', ' + c.taxRate + '%', 'Added to new invoices', own && btn('Edit', taxForm, 'small')),
          line('Currency', c.currency + (b.entries.length ? ', fixed now that the books have entries' : '')),
          line('Books start', showDate(c.start, true), can() && !hasOpening && btn('Add opening balances', () => openingForm(), 'small')),
          line('Closed books', c.lock ? 'Closed up to ' + showDate(c.lock, true) : 'Everything is open', own && btn('Change', lockForm, 'small')),
          line('Your own categories', (c.cats || []).map((x) => x.name).join(', ') || 'None added yet', own && btn('Add', catForm, 'small')),
          line('Backup', 'Keep a copy of everything in this company', btn('Download', () => download(c.name.replace(/[^\w -]/g, '') + ' backup ' + today() + '.json', JSON.stringify({ company: { ...c, hook: undefined }, ...D() }, null, 2), 'application/json'), 'small')),
          own && line('Delete company', 'Removes its books for everyone', btn('Delete', () => ask('Delete ' + c.name + '?', 'This removes all its invoices, bills, stock and ledger for everyone, for good. Many countries require you to keep business records for years, so download a backup first.', 'Delete for good', () => store.deleteCompany(c.id).then(() => { go('home'); toast(c.name + ' was deleted.'); }), c.name), 'small danger')))),
      h('div', { class: 'stack wide' },
        h('section', { class: 'card pad' }, h('div', { class: 'between' }, h('h2', {}, 'People'), own && store.kind === 'cloud' && btn('Invite', invite, 'small go')),
          members.map(([id, m]) => h('div', { class: 'line' }, h('div', { class: 'grow break' }, h('b', {}, m.name), h('div', { class: 'mute small-text' }, m.email || ROLES[m.role])), id === c.ownerUid ? chip('Owner', 'gold') : own ? h('div', { class: 'row' }, btn(m.role === 'accountant' ? 'View only' : 'Can record', () => ask('Change what ' + m.name + ' can do?', m.role === 'accountant' ? 'They will be able to record invoices, bills and payments.' : 'They will only be able to look.', 'Change', () => store.setRole(id, m.role === 'accountant' ? 'bookkeeper' : 'accountant')), 'small'), btn('Remove', () => ask('Remove ' + m.name + '?', 'They will no longer be able to open ' + c.name + '. What they recorded stays.', 'Remove', () => store.removeMember(id)), 'small')) : id === store.user.uid ? btn('Leave', () => ask('Leave ' + c.name + '?', 'You will need a new invite to come back.', 'Leave', () => store.removeMember(id)), 'small') : chip(ROLES[m.role].split(',')[0], 'grey'))),
          store.sentInvites.map((v) => h('div', { class: 'line' }, h('div', { class: 'grow break' }, v.email, h('div', { class: 'mute small-text' }, 'Invited, not joined yet')), btn('Cancel', () => run(store.cancelInvite(v.id)), 'small'))),
          store.kind === 'demo' && h('p', { class: 'mute small-text gap-top' }, 'Inviting people works once you log in with Google.')),
        h('section', { class: 'card pad stack' }, h('h2', {}, 'Look'), h('div', { class: 'row' }, [['auto', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']].map(([k, n]) => btn(n, () => { localStorage.setItem('kwentakwarta-theme', k); setTheme(); render(); }, k === theme ? 'go' : '', { 'aria-pressed': String(k === theme) })))),
        installCard(),
        h('section', { class: 'card pad stack' }, h('h2', {}, store.kind === 'demo' ? 'Demo' : 'Your login'), h('div', { class: 'break' }, store.kind === 'demo' ? 'Sample books, saved only in this browser.' : store.user.email), h('div', { class: 'row' }, store.kind === 'demo' && btn('Start the demo again', () => ask('Start the demo again?', 'Your changes in the demo will be replaced with the sample books.', 'Start again', () => { store.reset(); go('home'); })), btn(store.kind === 'demo' ? 'Leave the demo' : 'Log out', leave), h('a', { class: 'btn', href: 'privacy.html' }, 'Privacy')))))
  ];
}
const moreScreen = () => [head('More'), h('div', { class: 'card pad' }, NAV.filter(([k]) => !['home', 'invoices', 'bills', 'bank'].includes(k)).map(([k, n]) => h('a', { class: 'line big-link', href: '#' + k }, icon(k), n)))];

let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; if (store) render(); });
function installCard() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return null;
  const ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return h('section', { class: 'card pad stack' }, h('h2', {}, 'Put KwentaKwarta on your home screen'),
    installEvent ? btn('Install', async () => { installEvent.prompt(); await installEvent.userChoice; installEvent = null; render(); }, 'go') : h('p', {}, ios ? 'In Safari, tap Share, then Add to Home Screen.' : 'In Chrome or Edge, open the browser menu and choose Install app or Add to Home screen.'));
}

/* ---------- Before you are in ---------- */
function loginScreen(cloud) {
  const inApp = /FBAN|FBAV|Messenger|Instagram|Line\//.test(navigator.userAgent);
  const signIn = async () => { ui.busy = true; render(); try { await store.signIn(); } catch (e) { showError(e); } ui.busy = false; render(); };
  return h('div', { class: 'login' }, h('div', { class: 'login-brand' }, h('div', { class: 'brand' }, logo(44), h('span', {}, 'KwentaKwarta')), h('h1', {}, 'Know where your business money goes'), h('p', {}, 'Invoices, bills, bank, stock and reports for every company you run.')),
    h('main', { class: 'login-main' }, h('div', { class: 'stack' }, h('h2', {}, 'Log in'),
      cloud ? [inApp && h('p', { class: 'warn' }, 'Google login does not work inside Messenger, Facebook or Instagram. Open this page in Chrome or Safari from the menu at the top.'), btn(ui.busy ? 'Opening Google...' : 'Continue with Google', signIn, 'go', { disabled: ui.busy })] : h('p', { class: 'warn' }, 'Login is not set up yet. The owner needs to add the Firebase details to config.js. You can use the demo now.'),
      btn('Try the demo', () => { location.hash = 'home'; startDemo(); }), h('p', { class: 'mute small-text' }, 'The demo uses sample books and saves only in this browser.'), h('a', { href: 'privacy.html' }, 'Privacy'))));
}
function companyScreen(first) {
  const w = ui.w, T = today();
  const f = (key, label, value, extra = {}, hint) => { w[key] ??= value; return field(label, h('input', { class: 'in', 'data-key': 'w-' + key, value: w[key], oninput: (e) => { w[key] = e.target.value; }, onchange: (e) => { w[key] = e.target.value; }, ...extra }), hint); };
  const num = { type: 'number', min: 0, step: 'any', inputmode: 'decimal' };
  w.currency ??= 'USD';
  const save = async (e) => {
    e.preventDefault(); if (ui.busy) return;
    if (!w.name.trim()) return toast('Add the business name.');
    if (!validDate(w.start) || w.start > T) return toast('Choose a start date up to today.');
    ui.busy = true; render();
    try {
      await store.createCompany({ name: w.name.trim().slice(0, 80), currency: w.currency, taxName: w.taxName.trim().slice(0, 30), taxRate: Math.min(100, Math.max(0, Number(w.taxRate) || 0)), start: w.start });
      const o = { ...w }; ui.w = {};
      if (toCents(o.bank) || toCents(o.cash) || toCents(o.loan)) { try { await act('opening', { bank: o.bank, cash: o.cash, loan: o.loan, date: o.start }); } catch (x) { toast('The company is ready, but the opening balances were not saved. Add them in Settings.'); } }
      ui.busy = false; go('home'); return;
    } catch (x) { toast(String(x.code).includes('permission-denied') ? 'New companies are by invitation for now. Ask the person who runs KwentaKwarta to invite you.' : explain(x)); }
    ui.busy = false; render();
  };
  return [h('h1', {}, first ? 'Set up your first company' : 'New company'), first && inviteCards(),
    h('form', { class: 'card pad stack', novalidate: true, onsubmit: save }, f('name', 'Business name', '', { maxlength: 80 }), h('div', { class: 'pair' }, field('Currency', select(w.currency, CURRENCIES.map((c) => [c, c]), (x) => { w.currency = x; })), f('start', 'Start the books on', T.slice(0, 8) + '01', { type: 'date' })),
      h('div', { class: 'pair' }, f('taxName', 'Name of your tax', 'Tax', { maxlength: 30 }, 'Such as VAT, GST or Sales tax'), f('taxRate', 'Tax rate in percent', '0', num, 'Use 0 if you charge none')),
      h('h2', {}, 'What you had on that day'), h('div', { class: 'pair' }, f('bank', 'In the bank', '', num), f('cash', 'Cash on hand', '', num)), f('loan', 'Loans you owe', '', num),
      h('button', { class: 'btn go', type: 'submit', disabled: ui.busy }, ui.busy ? 'Creating...' : 'Create company'))];
}

/* ---------- Page frame ---------- */
const PAGES = { home: homeScreen, invoices: invoicesScreen, bills: billsScreen, bank: bankScreen, items: itemsScreen, reports: reportsScreen, ledger: ledgerScreen, autos: autosScreen, settings: settingsScreen, more: moreScreen, new: () => companyScreen(false) };
const route = () => { const [a, b] = location.hash.slice(1).split('/'); return [PAGES[a] ? a : 'home', b && decodeURIComponent(b)]; };
const go = (to) => { ui.q = ''; ui.limit = 100; if (location.hash === '#' + to) render(); else location.hash = to; };
function setTheme() { const t = localStorage.getItem('kwentakwarta-theme') || 'auto'; document.documentElement.dataset.theme = t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t; }
function frame() {
  const [page, id] = route(), full = store.full;
  const link = (k, name) => { const on = k === page || (k === 'more' && !['home', 'invoices', 'bills', 'bank'].includes(page)); return h('a', { href: '#' + k, class: 'nav' + (on ? ' on' : ''), 'aria-current': on ? 'page' : null }, icon(k), h('span', {}, name)); };
  const picker = () => h('select', { class: 'picker', 'aria-label': 'Company', value: store.active, onchange: (e) => { ui.pick = {}; store.open(e.target.value); go('home'); } }, store.companies.map((c) => h('option', { value: c.id }, c.name)));
  return h('div', { class: 'shell' },
    h('div', { class: 'side' }, h('div', { class: 'brand' }, logo(30), h('span', {}, 'KwentaKwarta')), picker(), h('nav', { 'aria-label': 'Main', class: 'menu' }, NAV.map(([k, n]) => link(k, n)))),
    h('div', { class: 'top' }, h('div', { class: 'brand' }, logo(28)), picker()),
    h('main', { class: 'main' }, store.kind === 'demo' && h('div', { class: 'demo-note' }, 'Demo with sample books. Changes stay in this browser.'), !navigator.onLine && store.kind === 'cloud' && h('div', { class: 'demo-note' }, 'You are offline. You can look, but saving needs internet.'), store.invites.length > 0 && inviteCards(),
      C().closing ? h('p', { class: 'warn' }, 'This company is being deleted.', isOwner() && btn('Finish deleting', () => run(store.deleteCompany(C().id)), 'small')) : full ? PAGES[page](id) : h('p', { class: 'mute', role: 'status' }, 'Opening the books...')),
    h('nav', { class: 'bottom', 'aria-label': 'Main' }, link('home', 'Home'), link('invoices', 'Invoices'), link('bills', 'Bills'), link('bank', 'Bank'), link('more', 'More')));
}
const loading = () => h('div', { class: 'loading', role: 'status' }, logo(48), 'Opening KwentaKwarta...');
function sharedScreen() {
  const v = ui.view;
  if (!v || v.state === 'loading') return loading();
  if (v.state !== 'ok') return h('main', { class: 'welcome stack' }, h('h1', {}, v.state === 'none' ? 'This invoice link does not work' : 'The invoice could not be opened'), h('p', {}, v.state === 'none' ? 'Please ask the business that sent it for a new link.' : 'Check your internet, then open the link again.'));
  return h('main', { class: 'welcome doc stack' }, paper(v.doc.co, v.doc.inv, v.doc.left, v.doc.voided), h('div', { class: 'noprint' }, btn('Print or save as PDF', () => print())), h('p', { class: 'mute small-text noprint' }, 'Made with KwentaKwarta'));
}
const isView = () => location.hash.startsWith('#view/');
async function openShared() {
  const id = location.hash.slice(6); if (!/^[a-z0-9]{10,40}$/.test(id)) { ui.view = { state: 'none' }; return render(); }
  if (!store) return;
  ui.view = { state: 'loading' }; render();
  try { const doc = await store.readShared(id); ui.view = doc ? { state: 'ok', doc } : { state: 'none' }; if (doc) document.title = 'Invoice ' + doc.inv.id + ' from ' + doc.co.name; } catch (e) { ui.view = { state: 'error' }; }
  render();
}
let lastHash = null;
function render() {
  const active = document.activeElement, key = active?.dataset?.key, text = key && /^(search|text)$/.test(active.type), pos = text ? [active.selectionStart, active.selectionEnd] : null, y = scrollY;
  let view;
  if (isView()) view = sharedScreen();
  else if (!store || (store.kind === 'cloud' && store.ready && !store.user)) view = loginScreen(!!window.KWENTAKWARTA_CLOUD);
  else if (!store.ready || (store.kind === 'cloud' && !store.loaded)) view = loading();
  else if (!C()) view = h('main', { class: 'welcome stack' }, h('div', { class: 'brand dark' }, logo(36), h('span', {}, 'KwentaKwarta')), companyScreen(true), btn(store.kind === 'demo' ? 'Leave the demo' : 'Log out', () => { sessionStorage.removeItem('kwentakwarta-demo'); run(store.signOut()); }));
  else view = frame();
  app.replaceChildren(view);
  if (key) { const el = app.querySelector('[data-key="' + key + '"]'); if (el) { el.focus({ preventScroll: true }); if (pos) try { el.setSelectionRange(...pos); } catch (e) { /* not a text box */ } } }
  scrollTo(0, location.hash === lastHash ? y : 0);
  lastHash = location.hash;
}
let queued = false;
const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; render(); }); } };
function startDemo() { sessionStorage.setItem('kwentakwarta-demo', '1'); store?.stopAll?.(); store = new DemoStore(later); render(); }

/* ---------- Start ---------- */
const loadScript = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });
async function start() {
  setTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', setTheme);
  addEventListener('hashchange', () => { ui.q = ''; if (isView()) openShared(); else render(); });
  addEventListener('online', later); addEventListener('offline', later);
  const cfg = window.KWENTAKWARTA_CONFIG?.firebase;
  window.KWENTAKWARTA_CLOUD = !!(cfg && cfg.apiKey && cfg.projectId);
  if (sessionStorage.getItem('kwentakwarta-demo') || (isView() && !window.KWENTAKWARTA_CLOUD)) startDemo();
  else if (window.KWENTAKWARTA_CLOUD) {
    app.replaceChildren(loading());
    try {
      if (!window.firebase) for (const f of ['app', 'auth', 'firestore']) await loadScript('vendor/firebase-' + f + '-compat.js');
      firebase.initializeApp(cfg);
      try { await firebase.firestore().enablePersistence({ synchronizeTabs: true }); } catch (e) { /* works without offline copies */ }
      store = new CloudStore(firebase, later, showError);
      render();
    } catch (e) { console.error(e); window.KWENTAKWARTA_CLOUD = false; render(); toast('Login could not start. Check config.js and your internet connection, then reload.'); }
  } else render();
  if (isView()) openShared();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();
