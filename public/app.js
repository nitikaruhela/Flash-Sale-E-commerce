/* ============================================================
   Flash Deal Console — front-end for the flash-deal-api
   Covers every route:
     GET  /
     POST /products
     GET  /products/:id
     POST /cart/reserve
     POST /cart/cancel
     POST /cart/checkout
   ============================================================ */

const API_BASE = '/'; // same origin as the Express server
const STORAGE = {
  userId: 'flashdeal.userId',
  products: 'flashdeal.products',
  cart: 'flashdeal.cart'
};

/** In-memory state, mirrored to localStorage. */
const state = {
  userId: '',
  /** id -> { _id, name, totalStock, soldStock } */
  products: {},
  /** productId -> quantity */
  cart: {}
};

/* ------------------------------------------------------------
   Utilities
   ------------------------------------------------------------ */
const $ = (id) => document.getElementById(id);

const HEX24 = /^[a-f0-9]{24}$/i;
const isObjectId = (v) => typeof v === 'string' && HEX24.test(v.trim());

/** The API validates userId with Joi .hex().length(24), so generate one. */
function newObjectId() {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 24; i++) out += hex[Math.floor(Math.random() * 16)];
  return out;
}

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function save() {
  localStorage.setItem(STORAGE.userId, JSON.stringify(state.userId));
  localStorage.setItem(STORAGE.products, JSON.stringify(state.products));
  localStorage.setItem(STORAGE.cart, JSON.stringify(state.cart));
}

/* ------------------------------------------------------------
   Logging / toasts
   ------------------------------------------------------------ */
function logRequest({ method, path, body, status, ok, response, error }) {
  const log = $('log');
  const entry = document.createElement('div');
  entry.className = 'log-entry ' + (ok ? 'ok' : 'err');

  const time = new Date().toLocaleTimeString();
  const head = document.createElement('div');
  head.className = 'log-line';
  head.innerHTML =
    `<span class="log-time">${time}</span>` +
    `<span class="method ${method.toLowerCase()}">${method}</span>` +
    `<span class="log-path">${path}</span>` +
    `<span class="status ${ok ? 'ok' : 'err'}">${status ?? 'ERR'}</span>`;
  entry.appendChild(head);

  const pre = document.createElement('pre');
  pre.className = 'log-body';
  if (body !== undefined) pre.textContent = '→ ' + JSON.stringify(body);
  entry.appendChild(pre);

  const pre2 = document.createElement('pre');
  pre2.className = 'log-body';
  pre2.textContent = (ok ? '← ' : '✗ ') + JSON.stringify(error ?? response, null, 2);
  entry.appendChild(pre2);

  log.prepend(entry);
  while (log.children.length > 80) log.removeChild(log.lastChild);
}

let toastTimer;
function toast(message, kind = 'info') {
  const el = $('toast');
  el.textContent = message;
  el.className = 'toast show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast ' + kind; }, 3200);
}

/* ------------------------------------------------------------
   HTTP layer
   ------------------------------------------------------------ */
/**
 * Thin fetch wrapper that logs every call and normalises API errors.
 * The API returns { success:false, message } for AppErrors and
 * { message, errors:[...] } for validation failures.
 */
async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }

  try {
    const res = await fetch(API_BASE + path, opts);
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }

    if (res.ok) {
      logRequest({ method, path, body, status: res.status, ok: true, response: data });
      return { ok: true, status: res.status, data };
    }

    // Surface validation errors nicely.
    let message = data?.message || res.statusText;
    if (Array.isArray(data?.errors) && data.errors.length) {
      message = message + ': ' + data.errors.join('; ');
    }
    logRequest({ method, path, body, status: res.status, ok: false, error: data ?? message });
    return { ok: false, status: res.status, error: message, data };
  } catch (err) {
    logRequest({ method, path, body, status: null, ok: false, error: err.message });
    return { ok: false, error: 'Network error: ' + err.message };
  }
}

/* ------------------------------------------------------------
   Rendering: userId
   ------------------------------------------------------------ */
function renderUserId() {
  $('userIdInput').value = state.userId;
  const hint = $('userIdHint');
  if (isObjectId(state.userId)) {
    hint.textContent = '✓ valid 24-char hex ObjectId';
    hint.className = 'hint ok';
    $('userIdInput').classList.remove('invalid');
  } else {
    hint.textContent = '✗ must be a 24-character hex string';
    hint.className = 'hint bad';
    $('userIdInput').classList.add('invalid');
  }
}

/* ------------------------------------------------------------
   Rendering: products
   ------------------------------------------------------------ */
function stockPill(available, total) {
  if (available <= 0) return '<span class="pill out">SOLD OUT</span>';
  if (total > 0 && available / total <= 0.2) return '<span class="pill low">LOW STOCK</span>';
  return '<span class="pill ok">IN STOCK</span>';
}

function bar(label, cls, value, total) {
  const pct = total > 0 ? Math.max(0, Math.min(100, (value / total) * 100)) : 0;
  return `
    <div class="bar-row">
      <span class="bar-label">${label}</span>
      <span class="bar-track"><span class="bar-fill ${cls}" style="width:${pct}%"></span></span>
      <span class="bar-val">${value}</span>
    </div>`;
}

/**
 * @param {object} p  product record. `reserved`/`available` are only known
 *                    when the record came from GET /products/:id.
 */
function productCard(p) {
  const total = p.totalStock ?? 0;
  const sold = p.soldStock ?? 0;
  const reserved = p.reservedStock;
  const available = p.availableStock ?? Math.max(0, total - sold - (reserved || 0));

  const inCart = state.cart[p._id];
  const live = reserved !== undefined;

  const bars = live
    ? bar('Total', 'total', total, total) +
      bar('Sold', 'sold', sold, total) +
      bar('Reserved', 'reserved', reserved, total) +
      bar('Available', 'available', available, total)
    : bar('Total', 'total', total, total) + bar('Sold', 'sold', sold, total);

  const el = document.createElement('div');
  el.className = 'item';
  el.innerHTML = `
    <div class="item-head">
      <span class="item-name">${escapeHtml(p.name || 'Untitled product')}</span>
      ${stockPill(available, total)}
    </div>
    <div class="item-id">${p._id}</div>
    <div class="bars">${bars}</div>
    ${live ? '' : '<p class="muted small">Reserved/available unknown — not fetched yet.</p>'}
    <div class="item-actions">
      <button class="btn small" data-act="status">Refresh status</button>
      <button class="btn small" data-act="cart">Add to cart${inCart ? ` (${inCart} in cart)` : ''}</button>
      <button class="btn small ghost" data-act="use">Use as checkout</button>
      <button class="btn small ghost" data-act="copy">Copy id</button>
    </div>`;

  el.querySelector('[data-act="status"]').addEventListener('click', () => fetchStatus(p._id));
  el.querySelector('[data-act="cart"]').addEventListener('click', () => { $('cartProductId').value = p._id; addToCart(p._id, 1); });
  el.querySelector('[data-act="use"]').addEventListener('click', () => { $('statusId').value = p._id; $('cartProductId').value = p._id; });
  el.querySelector('[data-act="copy"]').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(p._id); toast('Product id copied', 'ok'); }
    catch { toast('Clipboard unavailable', 'err'); }
  });

  return el;
}

function renderProducts() {
  const list = $('productList');
  const items = Object.values(state.products);
  list.innerHTML = '';
  $('productsEmpty').style.display = items.length ? 'none' : 'block';
  items.slice().reverse().forEach((p) => list.appendChild(productCard(p)));
}

/* ------------------------------------------------------------
   Rendering: cart
   ------------------------------------------------------------ */
function cartProductIds() { return Object.keys(state.cart); }

function renderCart() {
  const list = $('cartList');
  const ids = cartProductIds();
  list.innerHTML = '';
  $('cartEmpty').style.display = ids.length ? 'none' : 'block';

  ids.forEach((id) => {
    const qty = state.cart[id];
    const p = state.products[id];
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML = `
      <div class="item-head">
        <span class="item-name">${escapeHtml(p?.name || 'Unknown product')}</span>
        <span class="item-id">×${qty}</span>
      </div>
      <div class="item-id">${id}</div>
      <div class="item-actions">
        <button class="btn small" data-act="inc">+1</button>
        <button class="btn small" data-act="dec">−1</button>
        <button class="btn small danger" data-act="rm">Remove</button>
      </div>`;

    el.querySelector('[data-act="inc"]').addEventListener('click', () => addToCart(id, 1));
    el.querySelector('[data-act="dec"]').addEventListener('click', () => addToCart(id, -1));
    el.querySelector('[data-act="rm"]').addEventListener('click', () => { delete state.cart[id]; save(); renderCart(); });
    list.appendChild(el);
  });

  const empty = ids.length === 0;
  $('reserveBtn').disabled = empty;
  $('cancelBtn').disabled = empty;
  $('checkoutBtn').disabled = empty;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

/* ------------------------------------------------------------
   Actions
   ------------------------------------------------------------ */
function rememberProduct(p) {
  if (!p || !p._id) return;
  state.products[p._id] = p;
  save();
  renderProducts();
}

function addToCart(productId, delta = 1) {
  const id = String(productId || '').trim();
  if (!isObjectId(id)) { toast('Product id must be a 24-char hex ObjectId', 'err'); return; }

  const next = (state.cart[id] || 0) + delta;
  if (next <= 0) delete state.cart[id];
  else state.cart[id] = next;

  save();
  renderCart();
  renderProducts();
}

/* --- POST /products --- */
async function createProduct(name, totalStock) {
  const res = await api('POST', 'products', { name, totalStock });
  if (!res.ok) { toast('Create failed — ' + res.error, 'err'); return; }

  toast(`Product created: ${res.data.name} (stock ${res.data.totalStock})`, 'ok');
  rememberProduct(res.data);
  $('statusId').value = res.data._id;
  $('pName').value = '';
}

/* --- GET /products/:id --- */
async function fetchStatus(productId) {
  const id = String(productId || '').trim();
  if (!isObjectId(id)) { toast('Product id must be a 24-char hex ObjectId', 'err'); return; }

  const res = await api('GET', `products/${id}`);
  if (!res.ok) { toast('Status failed — ' + res.error, 'err'); return; }

  const s = res.data;
  toast(`${s.name}: ${s.availableStock} available`, 'ok');
  rememberProduct({ _id: id, ...s });
}

/* --- POST /cart/reserve --- */
async function reserve() {
  const items = cartProductIds().map((productId) => ({
    productId,
    quantity: state.cart[productId]
  }));
  if (!items.length) { toast('Cart is empty', 'err'); return; }

  const res = await api('POST', 'cart/reserve', { userId: state.userId, items });
  if (!res.ok) { toast('Reserve failed — ' + res.error, 'err'); return; }

  toast(res.data.message || 'Reserved', 'ok');
  items.forEach((i) => fetchStatus(i.productId));
}

/* --- POST /cart/cancel --- */
async function cancel() {
  const productIds = cartProductIds();
  if (!productIds.length) { toast('Cart is empty', 'err'); return; }

  const res = await api('POST', 'cart/cancel', { userId: state.userId, productIds });
  if (!res.ok) { toast('Cancel failed — ' + res.error, 'err'); return; }

  toast(res.data.message || 'Cancelled', 'ok');
  productIds.forEach((id) => fetchStatus(id));
}

/* --- POST /cart/checkout --- */
async function checkout() {
  const productIds = cartProductIds();
  if (!productIds.length) { toast('Cart is empty', 'err'); return; }

  const res = await api('POST', 'cart/checkout', { userId: state.userId, productIds });
  if (!res.ok) { toast('Checkout failed — ' + res.error, 'err'); return; }

  toast(res.data.message || 'Checkout successful', 'ok');
  productIds.forEach((id) => fetchStatus(id));
  state.cart = {};
  save();
  renderCart();
}

/* --- GET /api/ping --- */
async function ping() {
  const res = await api('GET', 'api/ping');
  const out = $('pingResult');
  out.textContent = res.ok ? '✓ ' + String(res.data) : '✗ ' + res.error;
  out.className = 'muted ' + (res.ok ? 'ok' : 'bad');
}

/* ------------------------------------------------------------
   Wiring
   ------------------------------------------------------------ */
function refreshTtlLabel() {
  // The server prints the TTL in its reserve response; show a sensible default.
  $('ttlLabel').textContent = '10 min';
}

function bind() {
  $('userIdInput').addEventListener('input', (e) => {
    state.userId = e.target.value.trim();
    save();
    renderUserId();
  });

  $('regenerateUser').addEventListener('click', () => {
    state.userId = newObjectId();
    save();
    renderUserId();
    toast('New user id generated', 'ok');
  });

  $('createProductForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('pName').value.trim();
    const totalStock = parseInt($('pStock').value, 10);
    if (name.length < 2) { toast('Name must be at least 2 characters', 'err'); return; }
    if (!Number.isInteger(totalStock) || totalStock < 1) { toast('Total stock must be ≥ 1', 'err'); return; }
    createProduct(name, totalStock);
  });

  $('statusForm').addEventListener('submit', (e) => {
    e.preventDefault();
    fetchStatus($('statusId').value);
  });

  $('addToCartForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = $('cartProductId').value;
    const qty = parseInt($('cartQty').value, 10);
    if (!Number.isInteger(qty) || qty < 1) { toast('Quantity must be ≥ 1', 'err'); return; }
    addToCart(id, qty);
    $('cartProductId').value = '';
    $('cartQty').value = 1;
  });

  $('reserveBtn').addEventListener('click', reserve);
  $('cancelBtn').addEventListener('click', cancel);
  $('checkoutBtn').addEventListener('click', checkout);
  $('pingBtn').addEventListener('click', ping);
  $('clearLog').addEventListener('click', () => { $('log').innerHTML = ''; });
}

/* ------------------------------------------------------------
   Boot
   ------------------------------------------------------------ */
function init() {
  state.userId = load(STORAGE.userId, null) || newObjectId();
  state.products = load(STORAGE.products, {}) || {};
  state.cart = load(STORAGE.cart, {}) || {};
  save();

  bind();
  renderUserId();
  renderProducts();
  renderCart();
  refreshTtlLabel();
}

document.addEventListener('DOMContentLoaded', init);
