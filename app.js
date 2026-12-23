'use strict';
const PALETTE = ['#FFB3BA','#BAE1FF','#FFE8A3','#BDF0C8','#D9C2F0','#FFD1A8','#B5EAEA','#F9C6E0','#D4E8A8','#C7CEEA','#EBD9C3','#C9DCE8'];
const color = (i) => i < PALETTE.length ? PALETTE[i] : `hsl(${Math.round(i * 137.5) % 360},80%,85%)`;
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const rp = (n) => 'Rp ' + Number(n).toLocaleString('id-ID');
const uid = () => Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/* ---------- data: saved on this phone ---------- */
function defaults() {
  const rec = {};
  [['food','Food',['Groceries','Eating out','Snacks']],['transport','Transport',['Fuel','Parking','Ride-hailing']],
   ['bills','Bills',['Electricity','Water','Internet*']],['shopping','Shopping',['Clothes','Household']],['child','Child',['Diapers','School*','Toys']]]
  .forEach(([id, name, subs], i) => { rec['c-' + id] = { id: 'c-' + id, k: 'c', u: 0, name, color: i, order: i,
    subs: subs.map((s, j) => ({ id: `s-${id}-${j}`, name: s.replace('*', ''), fixed: s.endsWith('*') })) }; });
  ['Salary','Bonus','Other income'].forEach((name, i) => { const id = 'i-' + i; rec[id] = { id, k: 'ic', u: 0, name, order: i }; });
  rec.people = { id: 'people', k: 'p', u: 0, names: ['Me', 'Partner'] };
  return rec;
}
const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const db = load('exp.db', null) || { rec: defaults(), dirty: {} };
for (const [id, r] of Object.entries(defaults())) db.rec[id] ||= r;   // adds what newer versions introduce
const prefs = load('exp.prefs', { me: 0, sync: null, since: null });
const persist = () => { try { localStorage.setItem('exp.db', JSON.stringify(db)); localStorage.setItem('exp.prefs', JSON.stringify(prefs)); }
  catch { alert('Could not save on this phone. Storage may be full or blocked (private mode).'); } };
function put(r) { r.u = Math.max(Date.now(), (db.rec[r.id]?.u || 0) + 1); db.rec[r.id] = r; db.dirty[r.id] = 1; persist(); queueSync(); }

const all = (k) => Object.values(db.rec).filter((r) => r.k === k && !r.del);
const cats = () => all('c').sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
const sources = () => all('ic').sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
const INCOME = '#0F6B50';
function incomeInfo(x) { const c = db.rec[x.cat]; return { key: 'income', cat: 'Income', color: INCOME, sub: c && !c.del ? c.name || 'Unnamed' : 'Other income' }; }
const liveSubs = (c) => c ? c.subs.filter((s) => !s.del) : [];
const names = () => db.rec.people.names;
function info(x) {
  const c = db.rec[x.cat], s = c?.subs.find((v) => v.id === x.sub), live = c && !c.del;
  return { key: live ? c.id : '', cat: live ? c.name || 'Unnamed' : 'Other', color: live ? color(c.color) : '#C9CECB',
    sub: live && s && !s.del ? s.name || 'Unnamed' : 'No sub-category', fixed: !!s?.fixed };
}

/* ---------- encryption and sync ---------- */
const b64 = (buf) => { let s = ''; new Uint8Array(buf).forEach((b) => s += String.fromCharCode(b)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function derive(pass, project) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFKC').trim()), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: new TextEncoder().encode('expenses:' + project) }, base, 512));
  return { key: b64(bits.slice(0, 32)), vault: Array.from(bits.slice(32), (b) => b.toString(16).padStart(2, '0')).join('') };
}
const aes = () => crypto.subtle.importKey('raw', unb64(prefs.sync.key), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(key, rec) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(rec.id) }, key, new TextEncoder().encode(JSON.stringify(rec)));
  return b64(iv) + '.' + b64(data);
}
async function open_(key, id, text) {
  const [iv, data] = text.split('.');
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: new TextEncoder().encode(id) }, key, unb64(data))));
}
let status = '', running = false, again = false, timer;
const setStatus = (t) => { status = t; const el = $('sync'); if (el) el.textContent = t; };
function queueSync() { clearTimeout(timer); timer = setTimeout(sync, 800); }
async function api(path, body) {
  const s = prefs.sync;
  const res = await fetch(`https://firestore.googleapis.com/v1/projects/${s.project}/databases/(default)/documents${path}?key=${encodeURIComponent(s.apiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(res.status === 403 ? 'Sync blocked: check Firestore rules' : res.status === 404 ? 'Sync: database not found' : 'Sync error ' + res.status);
  return res.json();
}
async function sync() {
  if (!prefs.sync) return setStatus('Saved on this phone only');
  if (running) { again = true; return; }
  if (!navigator.onLine) return setStatus('Waiting for internet');
  running = true; setStatus('Syncing…');
  try {
    const cfg = prefs.sync, key = await aes(), root = `/vaults/${cfg.vault}`;
    let changed = false, more = true;
    while (more) {                                   // 1. receive what changed
      const q = { from: [{ collectionId: 'items' }], orderBy: [{ field: { fieldPath: 's' }, direction: 'ASCENDING' }], limit: 300 };
      if (prefs.since) q.where = { fieldFilter: { field: { fieldPath: 's' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: prefs.since } } };
      const docs = (await api(root + ':runQuery', { structuredQuery: q })).filter((r) => r.document);
      const before = prefs.since;
      for (const { document: d } of docs) {
        const id = d.name.split('/').pop();
        let r; try { r = await open_(key, id, d.fields.d.stringValue); } catch { continue; }
        const mine = db.rec[id];
        if (r.id === id && (!mine || r.u > mine.u)) { db.rec[id] = r; delete db.dirty[id]; changed = true; }
        prefs.since = d.fields.s.timestampValue;
      }
      more = docs.length === 300 && prefs.since !== before;
    }
    const ids = Object.keys(db.dirty);               // 2. send our changes
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100).map((id) => db.rec[id]).map((r) => ({ id: r.id, u: r.u, r }));
      const writes = await Promise.all(batch.map(async ({ id, r }) => ({
        update: { name: `projects/${cfg.project}/databases/(default)/documents${root}/items/${id}`, fields: { d: { stringValue: await seal(key, r) } } },
        updateTransforms: [{ fieldPath: 's', setToServerValue: 'REQUEST_TIME' }] })));
      await api(':commit', { writes });
      batch.forEach(({ id, u }) => { if (db.rec[id].u === u) delete db.dirty[id]; });
    }
    persist(); setStatus('Synced ✓');
    if (changed && !document.activeElement?.matches('input,textarea')) render();
  } catch (e) { persist(); setStatus(e.message.startsWith('Sync') ? e.message : 'Waiting for internet'); }
  running = false;
  if (again) { again = false; queueSync(); }
}

/* ---------- receipt scan: the photo is read on this phone and never uploaded ---------- */
const OCR_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const itemKey = (name) => name.toUpperCase().replace(/[^A-Z0-9]/g, '');
// Receipt items go to Shopping unless you changed that item before.
function guess(name) {
  const pairs = cats().flatMap((c) => liveSubs(c).map((v) => ({ to: `${c.id}|${v.id}`, cat: c, sub: v })));
  const known = pairs.find((x) => x.sub.id === prefs.picked?.[itemKey(name)]);
  if (known) return known.to;
  const shop = pairs.filter((x) => x.cat.id === 'c-shopping' || /^(shopping|belanja)$/i.test(x.cat.name.trim()));
  return (shop.find((x) => /grocer|household|belanja/i.test(x.sub.name)) || shop[0] || pairs[0])?.to || '|';
}
const MONEY = '\\d{1,3}(?:[.,]\\d{3})+';
const num = (t) => Number(String(t).replace(/\D/g, ''));
function parseReceipt(text) {
  const items = []; let discount = 0, total = 0, gross = 0, date = null, summary = false, pending = '';
  const maybe = [];   // item-like lines without a readable total
  for (let line of text.split('\n')) {
    line = line.replace(/(\d)\s*([.,])\s*(\d{3})(?!\d)/g, '$1$2$3').replace(/[‘’'|_]/g, ' ').trim();
    if (/[A-Za-z].*\d\D*\s\d{1,3}\s?\d{3}\W*$/.test(line) && !/NPWP|RT |RW /i.test(line))
      line = line.replace(/\s(\d{1,3}) ?(\d{3})(\W*)$/, ' $1.$2$3');
    if (pending && new RegExp(`^${MONEY}\\W*$`).test(line)) line = pending + ' ' + line;   // price wrapped to next line
    pending = /[A-Za-z].*\s\d{1,3}\s+\d{3,}$/.test(line) ? line : '';
    const d = line.match(/\b(\d{2})[.\/-](\d{2})[.\/-](\d{4}|\d{2})\b/);
    if (d && !date && +d[2] >= 1 && +d[2] <= 12 && +d[1] >= 1 && +d[1] <= 31) date = `${d[3].length === 2 ? '20' + d[3] : d[3]}-${d[2]}-${d[1]}`;
    const amounts = line.match(new RegExp(MONEY, 'g'));
    const value = amounts ? num(amounts[amounts.length - 1]) : 0;
    const up = line.toUpperCase();
    if (/VOUCHER|OUCHER|DISKON|DISCOUNT|HEMAT|POTONGAN/.test(up)) {   // money off
      if (value && !/ANDA HEMAT/.test(up)) discount += value;
      continue;
    }
    if (/CANCEL|VOID|BATAL/.test(up)) {
      let i = items.map((x) => x.amount).lastIndexOf(value);
      if (i < 0) i = items.findIndex((x) => Math.abs(x.amount - value) <= value * 0.002);   // one misread digit
      if (i >= 0) items.splice(i, 1);
      continue;
    }
    if (/^\W*(GRAND ?TOTAL|TOTAL BELANJA|TOTAL BAYAR|TOTAL)\b(?!.*(ITEM|DISC|HEMAT))/.test(up) && value) { total = value; summary = true; continue; }
    if (/HARGA JUA/.test(up) && value) gross = value;
    if (/HARGA JUA|SUB ?TOTAL|TUNAI|KEMBALI|\bCASH\b|DEBIT|KREDIT|\bPPN\b|\bDPP\b|NPWP/.test(up)) { if (items.length) summary = true; continue; }
    if (summary) continue;
    const loose = line.match(/^\W*([A-Za-z].{3,}?)\s+(\d{1,2})\s+.*?(\d[\d.,]{2,})\W*$/);
    if (loose && !value) { const unit = num(loose[3]), qty = +loose[2];
      if (unit >= 500 && unit % 50 === 0 && qty) maybe.push({ name: loose[1].trim().slice(0, 40), amount: qty * unit }); }
    if (!value) continue;
    const m = line.match(new RegExp(`^(.*?[A-Za-z].*?)\\s+(?:(\\d{1,3})\\s*[xX@]?\\s+(?:Rp\\.?\\s*)?(?:\\d[\\d.,]*)\\s+)?(?:Rp\\.?\\s*)?(${MONEY})\\W*$`));
    const noName = !m && line.match(new RegExp(`^\\W*\\d{1,2}\\s+\\d[\\d.,]{2,}\\s+(${MONEY})\\W*$`));
    if (m) items.push({ name: m[1].replace(/(\s+\d{1,2})?\s+\d{4,6}$/, '').trim().slice(0, 40), amount: num(m[3]) });
    else if (noName) items.push({ name: 'Unreadable item', amount: num(noName[1]) });
  }
  return { items, discount, total, gross, date, maybe };
}
let ocrLoading;
function loadOcr() {
  if (window.Tesseract) return Promise.resolve();
  return ocrLoading ||= new Promise((ok, fail) => { const s = document.createElement('script'); s.src = OCR_URL; s.onload = ok;
    s.onerror = () => { ocrLoading = null; s.remove(); fail(new Error('load')); }; document.head.append(s); });
}
async function loadPhoto(file) {
  const url = URL.createObjectURL(file), img = new Image(); img.src = url; await img.decode(); URL.revokeObjectURL(url);
  return img;
}
// The reader is sensitive to text size, so the photo is tried at several widths.
const WIDTHS = [1000, 750, 1250, 1500];
// Fill a gap with lines that another attempt read, but only if they add up exactly.
function combine(best, others, gap) {
  const key = (x) => itemKey(x.name).slice(0, 5), have = new Set(best.map(key)), extra = [];
  others.flat().forEach((x) => { if (!have.has(key(x))) { have.add(key(x)); extra.push(x); } });
  for (let mask = 1; mask < 1 << Math.min(extra.length, 12); mask++) {
    const pick = extra.filter((_, i) => mask >> i & 1);
    if (pick.reduce((a, x) => a + x.amount, 0) === gap) return [...best, ...pick];
  }
  return best;
}
function prepare(img, width) {
  const scale = Math.min(width / img.width, 4000 / img.height), c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
  const px = g.getImageData(0, 0, c.width, c.height), p = px.data;
  for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = .3 * p[i] + .59 * p[i + 1] + .11 * p[i + 2];
  g.putImageData(px, 0, 0); return c;
}
async function scan(file) {
  ui.msg = 'Reading receipt… the first time can take a minute.'; render();
  try {
    await loadOcr();
    const photo = await loadPhoto(file), worker = await Tesseract.createWorker('eng');
    await worker.setParameters({ tessedit_pageseg_mode: '6' });
    let r, best = Infinity, sum = 0; const reads = [];
    for (const [i, width] of WIDTHS.entries()) {
      ui.msg = `Reading receipt… try ${i + 1} of up to ${WIDTHS.length}`; render();
      const { data } = await worker.recognize(prepare(photo, width));
      const found = parseReceipt(data.text), total = found.items.reduce((a, x) => a + x.amount, 0);
      // Best result: items add up to the receipt's own item total; otherwise the most items read.
      const miss = found.gross ? Math.abs(found.gross - total) : 1e12 - found.items.length;
      reads.push(found.items, found.maybe);
      if (miss < best) { best = miss; r = found; sum = total; }
      if (miss === 0) break;
    }
    await worker.terminate();
    if (r.gross && sum < r.gross) r.items = combine(r.items, reads, r.gross - sum);
    sum = r.items.reduce((a, x) => a + x.amount, 0);
    // Whatever is still unread goes in as one line, so the total is never short.
    if (r.gross && sum < r.gross) { r.items.push({ name: 'Items not read', amount: r.gross - sum }); sum = r.gross; }
    const paid = r.total || Math.max(0, (r.gross || sum) - r.discount);
    if (!r.items.length && paid) r.items.push({ name: 'Receipt total', amount: paid });
    ui.msg = r.items.length ? '' : 'No items found. Add them by hand, or retake the photo flat and in good light.';
    ui.scan = { items: r.items.map((x) => ({ ...x, to: guess(x.name) })), discount: r.discount, paid: paid || '', gross: r.gross,
      date: r.date && r.date <= today() ? r.date : today(), who: names()[prefs.me] };
    if (!ui.scan.items.length) actions.additem();
  } catch { ui.msg = 'Could not read the receipt. Scanning needs internet; check it and try again.'; }
  render();
}
const fmt = (n) => n ? Number(n).toLocaleString('id-ID') : '';
function checkText() {
  const s = ui.scan, expected = s.items.reduce((a, x) => a + Number(x.amount || 0), 0) - s.discount, gap = Number(s.paid || 0) - expected;
  const short = s.gross && s.gross !== expected + s.discount ? `⚠ The receipt's item total is ${rp(s.gross)}, so an item is missing or wrong. ` : '';
  return short + `Items ${rp(expected + s.discount)}${s.discount ? ' − discounts ' + rp(s.discount) : ''}. ` + (gap === 0 ? 'Matches the amount paid ✓' : `Differs from amount paid by ${rp(Math.abs(gap))}. Please check the items.`);
}
function reviewScreen() {
  const s = ui.scan, options = (sel) => cats().map((c) => liveSubs(c).map((v) => `<option value="${esc(c.id + '|' + v.id)}" ${sel === c.id + '|' + v.id ? 'selected' : ''}>${esc(c.name)} › ${esc(v.name)}</option>`).join('')).join('');
  return `<h1>Check receipt</h1><p class="muted">Fix anything that was read wrongly.</p>
${s.items.map((x, i) => `<div class="card"><div class="row"><input data-r="name" data-i="${i}" aria-label="Item name" value="${esc(x.name)}"><button class="plain red" data-a="delitem" data-v="${i}" aria-label="Remove item">×</button></div>
<div class="row" style="margin-top:6px"><input data-r="amount" data-i="${i}" aria-label="Item price" inputmode="numeric" style="width:110px;flex:none" value="${fmt(x.amount)}"><select data-r="to" data-i="${i}" aria-label="Category" class="grow" style="min-height:44px;border:1px solid #D5DBD7;border-radius:12px;background:#fff;font:inherit">${options(x.to)}</select></div></div>`).join('')}
<button data-a="additem">+ Add item</button>
<label class="card">Amount paid (Rp)<input data-r="paid" inputmode="numeric" value="${fmt(s.paid)}"></label>
<p class="muted" id="check">${checkText()}</p>
<label>Date<input type="date" data-r="date" value="${esc(s.date)}"></label>
<h2>Paid by</h2><div class="wrap">${names().map((n) => choice('scanwho', n, n, n === s.who)).join('')}</div>
<p class="muted" role="status">${esc(ui.msg)}</p>
<button class="primary" data-a="savescan">Save</button><button data-a="cancelscan">Cancel</button>`;
}
// One entry per sub-category; discounts are shared so the entries add up to the amount paid.
function saveScan() {
  const s = ui.scan, items = s.items.filter((x) => Number(x.amount) > 0), paid = Number(s.paid);
  const sum = items.reduce((a, x) => a + Number(x.amount), 0);
  if (!sum || !paid) { ui.msg = 'Enter the items and the amount paid.'; return; }
  if (!s.date) { ui.msg = 'Choose a date.'; return; }
  const groups = {}; prefs.picked ||= {};
  items.forEach((x) => { const g = groups[x.to] ||= { value: 0, names: [] }; g.value += Number(x.amount); g.names.push(x.name);
    if (!['Receipt total', 'Unreadable item', 'Items not read'].includes(x.name) && x.name) if (x.to !== guess(x.name)) prefs.picked[itemKey(x.name)] = x.to.split('|')[1]; });
  let running = 0, given = 0;
  Object.entries(groups).forEach(([to, g]) => {
    running += g.value; const amount = Math.round(running / sum * paid) - given; given += amount;
    const [cat, sub] = to.split('|');
    if (amount > 0) put({ id: uid(), k: 'e', amount, cat, sub, note: g.names.join(', ').slice(0, 200), date: s.date, who: s.who });
  });
  ui.month = s.date.slice(0, 7); ui.filter = null; ui.scan = null; ui.msg = ''; ui.tab = 'history';
}

/* ---------- screens ---------- */
const ui = { tab: 'add', month: today().slice(0, 7), kind: 'e', source: null, scan: null, day: null, type: 'Total', open: null, filter: null, details: false, setOpen: null, msg: '' };
const blank = () => ({ id: null, amount: '', cat: null, sub: null, note: '', date: today(), who: names()[prefs.me] });
let form = blank();

const monthBar = () => { const [y, m] = ui.month.split('-'); return `<div class="row card" style="padding:0"><button class="plain" data-a="month" data-v="-1" aria-label="Previous month" style="width:56px">‹</button><strong class="grow" style="text-align:center">${MONTHS[m - 1]} ${y}</strong><button class="plain" data-a="month" data-v="1" aria-label="Next month" style="width:56px">›</button></div>`; };
const choice = (action, v, label, sel, cls = 'on') => `<button data-a="${action}" data-v="${esc(v)}" class="${sel ? cls : ''}" aria-pressed="${!!sel}">${esc(label)}</button>`;

const PAST = '#DCE8F6';   // soft colour for days that have passed
const hasEntries = (month) => [...all('e'), ...all('i')].some((x) => x.date.startsWith(month));
const REDS = [['#B00020','#fff'],['#D32F2F','#fff'],['#EF5350','#16201C'],['#F58A87','#16201C'],['#FAC0BE','#16201C']];   // highest first
const screens = {
  add() {
    if (ui.scan) return reviewScreen();
    const kindBar = form.id ? '' : `<div class="seg" style="grid-template-columns:1fr 1fr">${[['e','Expense'],['i','Income']].map(([k, n]) => choice('kind', k, n, ui.kind === k, 'sel')).join('')}</div>`;
    if (ui.kind === 'i') {
      const list = sources(), src = list.find((c) => c.id === ui.source) || list[0];
      ui.source = src?.id || null;
      return `<h1>${form.id ? 'Edit income' : 'Add income'}</h1>${kindBar}
<label class="card">Amount (Rp)<input id="amount" data-f="amount" inputmode="numeric" placeholder="0" value="${esc(form.amount)}"></label>
<h2>Source</h2><div class="wrap">${list.map((c) => choice('source', c.id, c.name || 'Unnamed', c === src)).join('') || '<p class="muted">None yet. Add one in Setting.</p>'}</div>
<label>Date<input type="date" data-f="date" value="${esc(form.date)}"></label>
<h2>Received by</h2><div class="wrap">${names().map((n) => choice('who', n, n, n === form.who)).join('')}</div>
<label>Note (optional)<input data-f="note" maxlength="200" value="${esc(form.note)}"></label>
<p class="muted" role="status">${esc(ui.msg)}</p>
<button class="primary" data-a="save">${form.id ? 'Update' : 'Save'}</button>${form.id ? '<button data-a="cancel">Cancel</button>' : ''}`;
    }
    const list = cats(), cat = list.find((c) => c.id === form.cat) || list[0], subs = liveSubs(cat), sub = subs.find((s) => s.id === form.sub) || subs[0];
    form.cat = cat?.id || null; form.sub = sub?.id || null;
    return `<h1>${form.id ? 'Edit expense' : 'Add expense'}</h1>${kindBar}${form.id ? '' : '<button data-a="pick">📷 Scan receipt</button><input type="file" id="receipt" accept="image/*" hidden>'}
<label class="card">Amount (Rp)<input id="amount" data-f="amount" inputmode="numeric" placeholder="0" value="${esc(form.amount)}"></label>
<h2>Category</h2><div class="wrap">${list.map((c) => choice('cat', c.id, c.name || 'Unnamed', c === cat)).join('')}</div>
<h2>Sub-category</h2><div class="wrap">${subs.map((s) => choice('sub', s.id, s.name || 'Unnamed', s === sub)).join('') || '<p class="muted">None yet. Add one in Setting.</p>'}</div>
<label>Date<input type="date" data-f="date" value="${esc(form.date)}"></label>
<h2>Paid by</h2><div class="wrap">${names().map((n) => choice('who', n, n, n === form.who)).join('')}</div>
<label>Note (optional)<input data-f="note" maxlength="200" value="${esc(form.note)}"></label>
<p class="muted" role="status">${esc(ui.msg)}</p>
<button class="primary" data-a="save">${form.id ? 'Update' : 'Save'}</button>${form.id ? '<button data-a="cancel">Cancel</button>' : ''}`;
  },
  summary() {
    const items = all('e').filter((x) => x.date.startsWith(ui.month)).map((x) => ({ ...x, ...info(x) }))
      .filter((x) => ui.type === 'Total' || (ui.type === 'Fixed') === x.fixed);
    const total = items.reduce((a, x) => a + x.amount, 0), groups = {};
    items.forEach((x) => { const g = groups[x.key] ||= { key: x.key, name: x.cat, color: x.color, value: 0, subs: {} }; g.value += x.amount; g.subs[x.sub] = (g.subs[x.sub] || 0) + x.amount; });
    const pct = (v, of) => of ? Math.round(v / of * 100) + '%' : '–';
    const shares = (v) => `<span class="pc">${pct(v, spent)}</span><span class="pc">${pct(v, income)}</span>`;   // against the whole month
    const rows = Object.values(groups).sort((a, b) => b.value - a.value);
    let at = 0; const stops = rows.map((g) => `${g.color} ${at}% ${at += g.value / total * 100}%`);
    const sumOf = (k) => all(k).filter((x) => x.date.startsWith(ui.month)).reduce((a, x) => a + x.amount, 0);
    const income = sumOf('i'), spent = sumOf('e'), gap = income - spent;
    const line = (label, value, style = '') => `<div class="row" style="padding:4px 0;${style}"><span class="grow">${label}</span><b>${value}</b></div>`;
    const balance = `<div class="card">${line('Income', rp(income))}${line('Total expense', rp(spent))}${line(gap < 0 ? 'Overspent' : 'Remaining', rp(Math.abs(gap)), `border-top:1px solid #E6EAE7;margin-top:4px;padding-top:8px;font-size:17px;color:${gap < 0 ? '#B3261E' : INCOME}`)}</div>`;
    return `<h1>Summary</h1>${monthBar()}${balance}<h2>Expense chart</h2><div class="seg">${['Total','Fixed','Variable'].map((t) => choice('type', t, t, t === ui.type, 'sel')).join('')}</div>
<div class="card" style="text-align:center"><div class="pie" role="img" aria-label="Spending by category" style="background:${total ? `conic-gradient(${stops.join(',')})` : '#E6EAE7'}"></div>
<p class="muted">${ui.type === 'Total' ? 'Total spent' : ui.type + ' cost'}</p><strong style="font-size:22px">${rp(total)}</strong></div>
${rows.length ? `<div class="card"><div class="row muted" style="justify-content:flex-end;font-size:11px;text-align:right"><span class="grow"></span><span class="pc">% of<br>expense</span><span class="pc">% of<br>income</span></div>${rows.map((g) => `<button class="plain row" style="width:100%" data-a="open" data-v="${esc(g.key)}"><span class="dot" style="background:${g.color}"></span><span class="grow" style="text-align:left">${esc(g.name)}<br><b>${rp(g.value)}</b></span>${shares(g.value)}</button>${ui.open === g.key ? Object.entries(g.subs).map(([n, v]) => `<div class="row muted" style="padding:5px 0 5px 28px"><span class="grow">${esc(n)}<br>${rp(v)}</span>${shares(v)}</div>`).join('') : ''}`).join('')}</div>` : '<p class="muted">No expenses for this selection.</p>'}`;
  },
  heatmap() {
    const [y, m] = ui.month.split('-').map(Number), days = {};
    [...all('e'), ...all('i')].filter((x) => x.date.startsWith(ui.month)).forEach((x) => { const d = +x.date.slice(8), v = days[d] ||= { e: 0, i: 0 }; v[x.k] += x.amount; });
    const top = Object.entries(days).map(([d, v]) => ({ d: +d, v: v.e })).filter((t) => t.v > 0).sort((a, b) => b.v - a.v || a.d - b.d).slice(0, 5);
    const shade = (v) => REDS[top.filter((t) => t.v > v).length];          // equal amounts get the same red
    const short = (v) => { const n = Math.abs(v), t = n >= 1e6 ? +(n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n); return (v > 0 ? '+' : v < 0 ? '−' : '') + t; };
    const signed = (v) => (v > 0 ? '+ ' : v < 0 ? '− ' : '') + rp(Math.abs(v));
    const date = (d) => `${ui.month}-${String(d).padStart(2, '0')}`;
    // Top 5 spending days get solid red (darker means higher); other days soft green or red by income vs expense.
    const style = (d) => { const v = days[d], gap = v ? v.i - v.e : 0;
      const [bg, fg] = top.some((t) => t.d === d) ? shade(v.e) : [date(d) > today() ? '#fff' : gap < 0 ? '#FAD4D4' : gap > 0 ? '#D3EFDA' : PAST, '#16201C'];
      return `background:${bg};color:${fg};box-shadow:${ui.day === date(d) ? '0 0 0 2px #16201C' : 'none'}`; };
    const blanks = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, length = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let cells = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((n) => `<span class="muted" style="text-align:center;font-size:11px">${n}</span>`).join('') + '<span></span>'.repeat(blanks);
    for (let d = 1; d <= length; d++) { const gap = days[d] ? days[d].i - days[d].e : null;
      cells += `<button class="day" data-a="day" data-v="${date(d)}" style="${style(d)}" aria-pressed="${ui.day === date(d)}" aria-label="${d} ${MONTHS[m - 1]}${gap === null ? '' : ': ' + signed(gap)}"><b>${d}</b><small>${gap === null ? '' : short(gap)}</small></button>`; }
    const line = (label, value, extra = '') => `<div class="row" style="padding:4px 0;${extra}"><span class="grow">${label}</span><b>${value}</b></div>`;
    const summary = (title, v) => `<h2>${title}</h2><div class="card">${line('Income', rp(v.i))}${line('Expense', rp(v.e))}${line('Gap', signed(v.i - v.e), `border-top:1px solid #E6EAE7;margin-top:4px;padding-top:8px;color:${v.i < v.e ? '#B3261E' : INCOME}`)}</div>`;
    const picked = ui.day?.startsWith(ui.month) ? +ui.day.slice(8) : null;
    const detail = (title, list, isIncome) => list.length ? `<h2>${title}</h2><div class="card">${list.map((x) => { const i = isIncome ? incomeInfo(x) : info(x);
      return `<div class="row" style="padding:6px 0"><span class="dot" style="background:${i.color}"></span><span class="grow">${esc(i.sub)}<br><span class="muted">${isIncome ? '' : esc(i.cat) + ' · '}${esc(x.who)}${x.note ? ' · ' + esc(x.note) : ''}</span></span><b${isIncome ? ` style="color:${INCOME}"` : ''}>${isIncome ? '+ ' : ''}${rp(x.amount)}</b></div>`; }).join('')}</div>` : '';
    const onDay = (k) => all(k).filter((x) => x.date === ui.day).sort((a, b) => b.amount - a.amount);
    return `<h1>Heatmap</h1>${monthBar()}
<div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px">${cells}</div>
${picked ? summary(`${picked} ${MONTHS[m - 1]}`, days[picked] || { i: 0, e: 0 }) + detail('Income', onDay('i'), true) + detail('Expense', onDay('e'), false) : ''}`;
  },
  history() {
    const list = [...all('e').map((x) => ({ ...x, ...info(x) })), ...all('i').map((x) => ({ ...x, ...incomeInfo(x) }))].filter((x) => x.date.startsWith(ui.month))
      .filter((x) => ui.filter === null || x.key === ui.filter).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    const days = {}; list.forEach((x) => (days[x.date] ||= []).push(x));
    return `<h1>History</h1>${monthBar()}
<div class="pills">${choice('filter', 'all', 'All', ui.filter === null, 'sel')}${choice('filter', 'income', 'Income', ui.filter === 'income', 'sel')}${cats().map((c) => choice('filter', c.id, c.name || 'Unnamed', ui.filter === c.id, 'sel')).join('')}</div>
<button class="row" data-a="details" role="switch" aria-checked="${ui.details}" style="border:0"><span class="grow" style="text-align:left">Show details</span><b>${ui.details ? 'On' : 'Off'}</b></button>
${Object.entries(days).map(([d, rows]) => `<h2>${Number(d.slice(8))} ${MONTHS[d.slice(5, 7) - 1]}</h2><div class="card">${rows.map((x) => `<div class="row"><span class="dot" style="background:${x.color}"></span><button class="plain row grow" data-a="edit" data-v="${esc(x.id)}" style="text-align:left"><span class="grow">${esc(x.sub)}${ui.details ? `<br><span class="muted">${esc(x.cat)} · ${esc(x.who)}${x.k === 'i' ? '' : x.fixed ? ' · Fixed' : ' · Variable'}${x.note ? '<br>Note: ' + esc(x.note) : ''}</span>` : ''}</span><b${x.k === 'i' ? ` style="color:${INCOME}"` : ''}>${x.k === 'i' ? '+ ' : ''}${rp(x.amount)}</b></button><button class="plain red" data-a="del" data-v="${esc(x.id)}" aria-label="Delete entry">×</button></div>`).join('')}</div>`).join('') || '<p class="muted">No expenses for this selection.</p>'}
<p class="muted">Tap an entry to edit it.</p>`;
  },
  setting() {
    return `<h1>Setting</h1>
<div class="card"><h2>Sync between phones</h2><p class="muted" id="sync">${esc(status)}</p>
${prefs.sync ? `<div class="wrap" style="margin-top:8px"><button data-a="syncnow">Sync now</button><button data-a="code">Copy setup code</button><button class="red" data-a="off">Turn off</button></div>`
: `<label>Firebase config or setup code<textarea id="config" rows="4" autocomplete="off"></textarea></label><label>Passphrase (same on both phones, 16+ characters)<input id="pass" type="password" autocomplete="off"></label><button class="primary" data-a="on" style="margin-top:8px;width:100%">Turn on sync</button>`}</div>
<div class="card"><h2>Names</h2>${names().map((n, i) => `<div class="row" style="margin-top:6px"><input data-c="name" data-i="${i}" aria-label="Person ${i + 1}" maxlength="20" value="${esc(n)}">${choice('me', i, prefs.me === i ? 'This phone ✓' : 'This phone', prefs.me === i)}</div>`).join('')}</div>
<div class="card"><h2>Backup</h2><p class="muted">The backup file is not encrypted. Keep it private.</p><div class="wrap" style="margin-top:8px"><button data-a="export">Export</button><button data-a="import">Import</button></div><input type="file" id="file" accept=".json,application/json" hidden></div>
<h2>Income sources</h2><div class="card">${sources().map((c) => `<div class="row" style="margin:4px 0"><input data-c="source" data-i="${esc(c.id)}" aria-label="Income source name" maxlength="30" value="${esc(c.name)}"><button class="plain red" data-a="delsource" data-v="${esc(c.id)}">Delete</button></div>`).join('')}<button class="plain" data-a="addsource"><b>+ Add income source</b></button></div>
<h2>Expense categories and sub-categories</h2><div class="card">${cats().map((c) => `<div class="row"><button class="plain" data-a="recolor" data-v="${esc(c.id)}" aria-label="Change colour"><span class="dot" style="display:block;width:22px;height:22px;border-radius:11px;background:${color(c.color)}"></span></button><input data-c="cat" data-i="${esc(c.id)}" aria-label="Category name" maxlength="30" value="${esc(c.name)}" style="font-weight:700"><button class="plain" data-a="expand" data-v="${esc(c.id)}" aria-label="Show sub-categories">${ui.setOpen === c.id ? '▾' : '▸'}</button><button class="plain red" data-a="delcat" data-v="${esc(c.id)}">Delete</button></div>
${ui.setOpen === c.id ? liveSubs(c).map((s) => `<div class="row" style="padding:4px 0 0 24px"><input data-c="sub" data-i="${esc(c.id)}" data-s="${esc(s.id)}" aria-label="Sub-category name" maxlength="30" value="${esc(s.name)}"><button data-a="flip" data-v="${esc(s.id)}" style="padding:0 8px;font-size:12px">${s.fixed ? 'Fixed' : 'Variable'}</button><button class="plain red" data-a="delsub" data-v="${esc(s.id)}">Delete</button></div>`).join('') + `<button class="plain" data-a="addsub" style="margin-left:24px"><b>+ Add sub-category</b></button>` : ''}`).join('')}</div>
<button data-a="addcat">+ Add category</button>`;
  }
};
document.head.insertAdjacentHTML('beforeend', '<style>.day{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:50px;min-width:0;padding:0;border:3px solid transparent;border-radius:10px;font-size:13px}.day small{font-size:10px;min-height:13px}.pc{flex:none;width:52px;text-align:right}</style>');
function render() {
  $('view').innerHTML = screens[ui.tab]();
  $('nav').innerHTML = [['add','+'],['summary','Summary'],['history','History'],['heatmap','Heatmap'],['setting','Setting']].filter(([k]) => k !== 'heatmap' || ui.tab === k || hasEntries(ui.month)).map(([k, n]) => `<button data-a="tab" data-v="${k}" class="${ui.tab === k ? 'sel' : ''}"${k === 'add' ? ' aria-label="Add" style="font-size:30px;font-weight:700"' : ''}>${n}</button>`).join('');
}

/* ---------- actions ---------- */
const editCat = (id, fn) => { const c = structuredClone(db.rec[id]); fn(c); put(c); };
const editSub = (id, fn) => editCat(ui.setOpen, (c) => fn(c.subs.find((s) => s.id === id)));
const actions = {
  tab: (v) => { ui.tab = v; ui.msg = ''; window.scrollTo(0, 0); },
  kind: (v) => { ui.kind = v; ui.msg = ''; },
  source: (v) => { ui.source = v; },
  delsource: (v) => { if (confirm('Delete this income source?')) put({ ...db.rec[v], del: true }); },
  addsource: () => put({ id: 'i-' + uid(), k: 'ic', name: 'New source', order: Date.now() }),
  pick: () => { $('receipt').click(); },
  additem: () => { ui.scan.items.push({ name: '', amount: 0, to: guess('') }); },
  delitem: (v) => { ui.scan.items.splice(Number(v), 1); },
  scanwho: (v) => { ui.scan.who = v; }, savescan: () => saveScan(), cancelscan: () => { ui.scan = null; ui.msg = ''; },
  cat: (v) => { form.cat = v; form.sub = null; }, sub: (v) => { form.sub = v; }, who: (v) => { form.who = v; },
  save() {
    const amount = Number(form.amount.replace(/\D/g, ''));
    if (!amount) { ui.msg = 'Enter an amount first.'; return; }
    if (!form.date) { ui.msg = 'Choose a date.'; return; }
    const editing = !!form.id;
    put({ id: form.id || uid(), k: ui.kind, amount, cat: ui.kind === 'i' ? ui.source : form.cat, sub: ui.kind === 'i' ? null : form.sub, note: form.note.trim(), date: form.date, who: form.who });
    ui.month = form.date.slice(0, 7); ui.filter = null; form = blank(); ui.msg = 'Saved ✓'; if (editing) { ui.tab = 'history'; ui.kind = 'e'; }
  },
  cancel() { form = blank(); ui.kind = 'e'; ui.tab = 'history'; },
  edit(id) { const x = db.rec[id]; ui.kind = x.k; if (x.k === 'i') ui.source = x.cat; form = { ...x, amount: x.amount.toLocaleString('id-ID') }; ui.tab = 'add'; ui.msg = ''; window.scrollTo(0, 0); },
  del(id) { if (confirm('Delete this expense?')) { put({ ...db.rec[id], del: true }); if (form.id === id) { form = blank(); ui.kind = 'e'; } } },
  month(v) {
    const step = (from) => { const [y, m] = from.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + Number(v), 1)).toISOString().slice(0, 7); };
    let next = step(ui.month);
    if (ui.tab === 'heatmap') {                     // the heatmap only visits months with entries
      const months = [...all('e'), ...all('i')].map((x) => x.date.slice(0, 7)).filter((x) => Number(v) > 0 ? x > ui.month : x < ui.month).sort();
      next = (Number(v) > 0 ? months[0] : months.pop()) || ui.month;
    }
    ui.month = next; ui.open = null; ui.day = null;
  },
  day: (v) => { ui.day = ui.day === v ? null : v; },
  type: (v) => { ui.type = v; }, open: (v) => { ui.open = ui.open === v ? null : v; },
  filter: (v) => { ui.filter = v === 'all' ? null : v; }, details: () => { ui.details = !ui.details; },
  me: (v) => { prefs.me = Number(v); form.who = names()[prefs.me]; persist(); },
  expand: (v) => { ui.setOpen = ui.setOpen === v ? null : v; },
  recolor: (v) => editCat(v, (c) => { c.color = (c.color + 1) % PALETTE.length; }),
  flip: (v) => editSub(v, (s) => { s.fixed = !s.fixed; }),
  delsub: (v) => { if (confirm('Delete this sub-category?')) editSub(v, (s) => { s.del = true; }); },
  delcat: (v) => { if (confirm('Delete this category? Its expenses will show as "Other".')) editCat(v, (c) => { c.del = true; }); },
  addsub: () => editCat(ui.setOpen, (c) => c.subs.push({ id: 's-' + uid(), name: 'New sub-category', fixed: false })),
  addcat() {
    const used = new Set(cats().map((c) => c.color)); let i = 0; while (used.has(i)) i++;
    const id = 'c-' + uid(); put({ id, k: 'c', name: 'New category', color: i, order: Date.now(), subs: [] }); ui.setOpen = id;
  },
  async on() {
    let text = $('config').value.trim(); const pass = $('pass').value.trim();
    if (text.startsWith('EXP1.')) try { text = atob(text.slice(5)); } catch {}
    const get = (k) => text.match(new RegExp(k + `["']?\\s*:\\s*["']([^"']+)["']`))?.[1];
    const apiKey = get('apiKey'), project = get('projectId');
    if (!apiKey || !/^[a-z0-9-]+$/.test(project || '')) return alert('Paste the whole Firebase config. It must contain apiKey and projectId.');
    if (pass.length < 16) return alert('Use a passphrase of at least 16 characters, such as 4 or more random words.');
    setStatus('Preparing encryption…');
    prefs.sync = { apiKey, project, ...await derive(pass, project) }; prefs.since = null;
    Object.values(db.rec).forEach((r) => { if (r.u > 0) db.dirty[r.id] = 1; });
    persist(); render(); sync();
  },
  off() { if (confirm('Stop syncing on this phone? Your data stays here.')) { prefs.sync = null; prefs.since = null; persist(); setStatus('Saved on this phone only'); } },
  syncnow: () => { sync(); },
  async code() {
    const code = 'EXP1.' + btoa(JSON.stringify({ apiKey: prefs.sync.apiKey, projectId: prefs.sync.project }));
    try { await navigator.clipboard.writeText(code); alert('Copied. Send it to the other phone. The passphrase is not included.'); } catch { prompt('Copy this code:', code); }
  },
  async export() {
    const file = new File([JSON.stringify({ app: 'expenses', rec: db.rec })], `expenses-backup-${today()}.json`, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  },
  import: () => $('file').click()
};
function importData(data) {
  if (data?.app !== 'expenses') throw new Error('not a backup');
  let n = 0;
  for (const r of Object.values(data.rec)) {
    const valid = r && typeof r.id === 'string' && /^[\w-]+$/.test(r.id) && (r.k === 'e' || r.k === 'i' ? Number.isFinite(r.amount) && typeof r.date === 'string'
      : r.k === 'c' ? Array.isArray(r.subs) && Number.isInteger(r.color) : r.k === 'ic' ? typeof r.name === 'string' : r.k === 'p' && Array.isArray(r.names));
    if (valid && (!db.rec[r.id] || r.u > db.rec[r.id].u)) { db.rec[r.id] = r; db.dirty[r.id] = 1; n++; }
  }
  persist(); queueSync(); return n;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a;
  await actions[a](b.dataset.v);
  if (!['on', 'import', 'export', 'code', 'syncnow', 'pick'].includes(a)) render();
});
document.addEventListener('input', (e) => {
  const r = e.target.dataset.r;
  if (r && ui.scan) {
    let v = e.target.value;
    if (r === 'amount' || r === 'paid') { v = Number(v.replace(/\D/g, '').slice(0, 12)); e.target.value = fmt(v); }
    if (r === 'paid' || r === 'date') ui.scan[r] = v; else ui.scan.items[e.target.dataset.i][r] = v;
    $('check').textContent = checkText(); return;
  }
  const f = e.target.dataset.f; if (!f) return;
  if (f === 'amount') { const d = e.target.value.replace(/\D/g, '').slice(0, 12); e.target.value = d ? Number(d).toLocaleString('id-ID') : ''; }
  form[f] = e.target.value;
});
document.addEventListener('change', async (e) => {
  const t = e.target, v = t.value.trim();
  if (t.id === 'receipt') { if (t.files[0]) await scan(t.files[0]); return; }
  if (t.id === 'file' && t.files[0]) {
    try { alert(`Imported ${importData(JSON.parse(await t.files[0].text()))} items.`); } catch { alert('This is not a valid backup file.'); }
    return render();
  }
  if (t.dataset.c === 'cat') editCat(t.dataset.i, (c) => { c.name = v; });
  if (t.dataset.c === 'source') put({ ...db.rec[t.dataset.i], name: v });
  if (t.dataset.c === 'sub') editCat(t.dataset.i, (c) => { c.subs.find((s) => s.id === t.dataset.s).name = v; });
  if (t.dataset.c === 'name') {
    const p = structuredClone(db.rec.people), i = Number(t.dataset.i), old = p.names[i];
    if (!v || p.names[1 - i] === v) { t.value = old; return; }
    p.names[i] = v; put(p); if (form.who === old) form.who = v;
  }
});
addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
setInterval(() => { if (!document.hidden) sync(); }, 30000);
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
render(); sync();
