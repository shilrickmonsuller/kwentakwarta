/* Small helpers: building the page, dates, money, spreadsheets. */

function h(tag, props, ...kids) {
  const svg = tag === 'svg' || tag === 'path' || tag === 'rect';
  const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = true;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(9)) if (kid !== undefined && kid !== null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  if (tag === 'select' && props && props.value !== undefined) el.value = props.value;
  return el;
}

const ICONS = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z', invoices: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7', bills: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6',
  bank: 'M3 9l9-6 9 6zM5 9v9M10 9v9M14 9v9M19 9v9M3 21h18', items: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10', reports: 'M4 20V10M10 20V4M16 20v-7M21 20H3', ledger: 'M4 4h16v16H4zM12 4v16M4 9h16',
  autos: 'M13 2L4 14h7l-1 8 9-12h-7z', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4', more: 'M4 6h16M4 12h16M4 18h16'
};
const icon = (name) => h('svg', { width: 21, height: 21, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('path', { d: ICONS[name] }));
/* A K whose arms are a ledger's two columns meeting. */
const logo = (size) => h('svg', { width: size, height: size, viewBox: '0 0 30 30', fill: 'none', 'aria-hidden': 'true' }, h('rect', { width: 30, height: 30, rx: 8, fill: '#ffb59a' }), h('path', { d: 'M10 7.500v15M20.500 7.500L10.500 15.500M14.500 12.500l6.500 10', stroke: '#351a3b', 'stroke-width': 3.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

/* Dates are kept as YYYY-MM-DD in the person's own time zone. */
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => iso(new Date());
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return iso(new Date(y, m - 1, d + n)); };
const showDate = (s, full) => {
  if (!s) return 'No date';
  if (!full && s === today()) return 'Today';
  if (!full && s === addDays(today(), -1)) return 'Yesterday';
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: full ? 'long' : 'short', day: 'numeric', year: !full && y === new Date().getFullYear() ? undefined : 'numeric' });
};

/* Money is kept in whole cents everywhere and only turned into text here. */
const money = (cents, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format((Number(cents) || 0) / 100);

/* Spreadsheet files (.csv) */
function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 15).join('\n');
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && cell === '') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
/* A leading ' stops Excel from running text that looks like a formula; importing removes it again. */
const toCsv = (rows) => '\uFEFF' + rows.map((r) => r.map((x) => { let s = String(x ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
const uncell = (s) => (s || '').trim().replace(/^'(?=[=+\-@])/, '');
function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const uid = () => { const a = new Uint8Array(15); crypto.getRandomValues(a); return [...a].map((n) => n.toString(36).padStart(2, '0')).join('').slice(0, 20); };
