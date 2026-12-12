const $ = (s) => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const money = (n) => Number(n).toLocaleString('vi-VN') + ' ₫';
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(t._t); t._t = setTimeout(() => (t.style.display = 'none'), 2500); }
async function safe(fn) { try { return await fn(); } catch (e) { toast(e.message); } }

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  let d = null; try { d = await r.json(); } catch (e) {  }
  if (!r.ok) throw Object.assign(new Error((d && d.error) || 'Lỗi ' + r.status), { status: r.status });
  return d;
}

const guest = {
  get() { try { return JSON.parse(localStorage.getItem('guestCart')) || []; } catch (e) { return []; } },
  set(v) { localStorage.setItem('guestCart', JSON.stringify(v)); },
  clear() { localStorage.removeItem('guestCart'); },
  add(p, q = 1) {
    const c = this.get(); const l = c.find((x) => x.productId === p.id);
    const cap = Math.min(99, p.stock);
    if (l) l.quantity = Math.min(cap, l.quantity + q); else c.push({ productId: p.id, quantity: Math.min(cap, q) });
    this.set(c);
  },
};

const cartStore = {
  async load(user) {
    if (user) return (await api('GET', '/api/shop/cart')).items;
    const g = guest.get(); if (!g.length) return [];
    const { products } = await api('GET', '/api/shop/products?ids=' + g.map((x) => x.productId).join(','));
    return g.map((l) => { const p = products.find((x) => x.id === l.productId); return p ? { productId: p.id, name: p.name, price: p.price, stock: p.stock, quantity: l.quantity } : null; }).filter(Boolean);
  },
  async setQty(user, id, q) { if (user) return api('PUT', '/api/shop/cart/items/' + id, { quantity: q }); guest.set(guest.get().map((l) => (l.productId === id ? { ...l, quantity: q } : l))); },
  async remove(user, id) { if (user) return api('DELETE', '/api/shop/cart/items/' + id); guest.set(guest.get().filter((l) => l.productId !== id)); },
  async clear(user) { if (user) return api('DELETE', '/api/shop/cart'); guest.clear(); },
};

async function afterAuth() {
  const items = guest.get();
  if (items.length) { await api('POST', '/api/shop/cart/merge', { items }).catch(() => {}); guest.clear(); }
  const n = new URLSearchParams(location.search).get('next');
  location.href = n && n.startsWith('/customer/') ? n : '/customer/shop.html';
}

function setCartBadgeCount(count) {
  const badge = $('#cart-badge');
  if (!badge) return;
  const n = Number(count) || 0;
  if (n > 0) {
    badge.textContent = String(n);
    badge.style.display = 'inline-block';
  } else {
    badge.textContent = '';
    badge.style.display = 'none';
  }
}

async function updateCartBadge(user) {
  if (user && user.role === 'admin') { setCartBadgeCount(0); return; }
  try {
    let items = [];
    if (user) items = (await api('GET', '/api/shop/cart')).items || [];
    else items = guest.get();
    const totalQty = items.reduce((s, i) => s + (Number(i.quantity) || 0), 0);
    setCartBadgeCount(totalQty);
  } catch (e) {
    setCartBadgeCount(0);
  }
}

async function addToCart(p, user) {
  if (user) { const r = await api('POST', '/api/shop/cart/items', { productId: p.id, quantity: 1 }); toast(r.notes.length ? 'Đã giới hạn theo tồn kho/mức tối đa' : 'Đã thêm vào giỏ'); }
  else { guest.add(p); toast('Đã thêm vào giỏ'); }
  await updateCartBadge(user);
}
function buyNow(p, user) {
  const dest = '/customer/checkout.html?buy=' + p.id + '&qty=1';
  location.href = user ? dest : '/customer/login.html?next=' + encodeURIComponent(dest);
}

function productCard(p, user) {
  const out = p.stock <= 0;
  const url = '/customer/product.html?id=' + p.id;
  return h('div', { class: 'card' },
    h('a', { href: url }, p.image ? h('img', { src: p.image, alt: p.name, loading: 'lazy' }) : h('div', { class: 'ph' }, '🧸')),
    h('a', { href: url, class: 'name' }, p.name),
    h('div', { class: 'price' }, money(p.price)),
    out ? h('div', { class: 'oos' }, 'Hết hàng') : null,
    actionButtons(p, user));
}
function actionButtons(p, user) {
  const out = p.stock <= 0;
  return h('div', { class: 'row' },
    h('button', { class: 'btn outline', disabled: out, onclick: () => safe(() => addToCart(p, user)) }, 'Thêm vào giỏ hàng'),
    h('button', { class: 'btn orange', disabled: out, onclick: () => buyNow(p, user) }, 'Đặt hàng'));
}

function renderNav(user) {
  $('#nav').replaceChildren(
    h('a', { href: '/customer/shop.html', class: 'brand' }, '🧸 Toy Shop'), h('span', { class: 'sp' }),
    h('a', { href: '/customer/cart.html', class: 'cart-link' }, 'Giỏ hàng', h('span', { id: 'cart-badge', class: 'cart-badge', style: 'display:none' })),
    ...(user ? [
      h('a', { href: '/customer/my-orders.html' }, 'Đơn của tôi'),
      h('a', { href: '/customer/password.html' }, 'Đổi mật khẩu'),
      h('span', {}, user.full_name),
      h('button', { class: 'btn', onclick: () => safe(async () => { await api('POST', '/api/auth/logout'); location.href = '/customer/shop.html'; }) }, 'Đăng xuất'),
    ] : [h('a', { href: '/customer/login.html' }, 'Đăng nhập'), h('a', { href: '/customer/register.html' }, 'Đăng ký')]));
}
async function boot(render) {
  let user = null;
  try { user = (await api('GET', '/api/auth/me')).user; } catch (e) {  }
  renderNav(user);
  await updateCartBadge(user);
  await render(user);
}
