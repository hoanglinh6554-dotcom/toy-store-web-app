const adminAuth = {
  get token() { try { return sessionStorage.getItem('adminToken'); } catch (e) { return null; } },
  save(token, user) { sessionStorage.setItem('adminToken', token); sessionStorage.setItem('adminUser', JSON.stringify(user)); },
  setToken(token) { sessionStorage.setItem('adminToken', token); },
  clear() { sessionStorage.removeItem('adminToken'); sessionStorage.removeItem('adminUser'); },
};

async function aapi(method, url, body, { noRedirect = false } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (adminAuth.token) headers.Authorization = 'Bearer ' + adminAuth.token;
  const r = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let d = null; try { d = await r.json(); } catch (e) {  }
  if (r.status === 401 && !noRedirect) { adminAuth.clear(); location.href = '/admin/login.html'; }
  if (!r.ok) throw Object.assign(new Error((d && d.error) || 'Lỗi ' + r.status), { status: r.status });
  return d;
}

const ORDER_STATUS = { pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', shipping: 'Đang giao', completed: 'Hoàn thành', cancelled: 'Đã hủy' };
const PAY_METHOD = { cod: 'COD (thanh toán khi nhận)', bank_transfer: 'Chuyển khoản' };
const fmtDate = (d) => (d ? new Date(d).toLocaleString('vi-VN') : '');

function adminNav() {
  const path = location.pathname.replace(/^\/admin\//, '/').replace(/^\/member-b(?=\/|$)/, '/operations').replace(/\/$/, '');
  const link = (href, text) => {
    const target = href.replace(/^\/admin\//, '/');
    const active = path === target || path.startsWith(target + '/');
    return h('a', { href, 'aria-current': active ? 'page' : null }, text);
  };
  $('#nav').replaceChildren(
    h('a', { href: '/admin', class: 'brand' }, '🧸 Toy Shop Admin'),
    h('nav', { 'aria-label': 'Quản trị' },
      link('/admin/orders.html', 'Đơn hàng'),
      link('/admin/staff.html', 'Nhân viên'),
      link('/admin/products', 'Sản phẩm'),
      link('/admin/reports', 'Báo cáo'),
      link('/admin/operations/receipts', 'Nhập hàng'),
      link('/admin/operations/customers', 'Khách hàng'),
      link('/admin/categories', 'Danh mục & thương hiệu'),
      link('/admin/operations/suppliers', 'Nhà cung cấp'),
      link('/admin/operations/inventory', 'Tồn kho'),
      link('/admin/operations/promotions', 'Khuyến mãi')),
    h('div', { class: 'admin-account' },
      link('/admin/password.html', 'Đổi mật khẩu'),
      h('button', { type: 'button', onclick: () => safe(async () => {
        await aapi('POST', '/api/auth/admin/logout', null, { noRedirect: true }).catch((error) => {
          if (error.status !== 401) throw error;
        });
        adminAuth.clear();
        location.href = '/admin/login.html';
      }) }, 'Đăng xuất')));
}

async function bootAdmin(render) {
  if (!adminAuth.token) { location.href = '/admin/login.html'; return; }
  const { user } = await aapi('GET', '/api/auth/me');
  if (!user || user.role !== 'admin') { adminAuth.clear(); location.href = '/admin/login.html'; return; }
  adminNav();
  await render(user);
}
