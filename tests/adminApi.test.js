jest.mock('../src/config/db', () => require('./helpers/fakeDb').db);
const request = require('supertest');
const fakeDb = require('./helpers/fakeDb');
const jwt = require('../src/utils/jwt');
const { hashPassword } = require('../src/utils/password');
const app = require('../src/app');

let HASH;
beforeAll(async () => { HASH = await hashPassword('Admin123'); });

function world(overrides = {}) {
  require('../src/utils/loginGuard').guard.clear();
  const users = {
    1: { id: 1, username: 'admin', full_name: 'Quản trị', role: 'admin', password_hash: HASH, is_active: 1, token_version: 0 },
    9: { id: 9, username: 'khach', full_name: 'Khách', role: 'customer', password_hash: HASH, is_active: 1, token_version: 0 },
    ...overrides,
  };
  fakeDb.use([
    [/FROM users WHERE username=\?/, (s, p, st) => [Object.values(st.users).filter((u) => u.username === p[0])]],
    [/FROM users u WHERE u.id=\?/, (s, p, st) => { const u = st.users[p[1]]; return [u ? [{ ...u, revoked: st.revoked.has(p[0]) ? 1 : 0 }] : []]; }],
    [/DELETE FROM revoked_tokens/, () => [{ affectedRows: 0 }]],
    [/IF NOT EXISTS .* INSERT INTO revoked_tokens/, (s, p, st) => { st.revoked.add(p[0]); return [{ affectedRows: 1 }]; }],
    [/SELECT TOP 1 id,password_hash,token_version FROM users/, (s, p, st) => [st.users[p[0]] ? [st.users[p[0]]] : []]],
    [/^UPDATE users SET password_hash=\?, token_version/, (s, p, st) => { st.users[p[1]].token_version += 1; return [{ affectedRows: 1 }]; }],
    [/FROM orders o JOIN users u/, () => [[]]],
    [/FROM users WHERE role='admin' ORDER BY id/, () => [[]]],
  ], { users, revoked: new Set() });
}
const adminLogin = (u = 'admin', p = 'Admin123') => request(app).post('/api/auth/login').send({ username: u, password: p, portal: 'admin' });
const tokenOf = async () => (await adminLogin()).body.token;
const bearer = (t) => ({ Authorization: `Bearer ${t}` });

describe('Phân quyền (mục 2 YEU_CAU_ADMIN)', () => {
  beforeEach(() => world());
  test.each(['/api/admin/orders', '/api/users'])('chưa đăng nhập gọi %s -> 401', async (url) => {
    expect((await request(app).get(url)).status).toBe(401);
  });
  test.each(['/api/admin/orders', '/api/admin/orders/1', '/api/users', '/api/users/1'])('KHÁCH gọi %s -> 403', async (url) => {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ username: 'khach', password: 'Admin123' })).status).toBe(200);
    expect((await agent.get(url)).status).toBe(403);
  });
  test('khách gọi ghi (PATCH/POST) vào API admin cũng 403', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'khach', password: 'Admin123' });
    expect((await agent.patch('/api/admin/orders/1/status').send({ status: 'confirmed' })).status).toBe(403);
    expect((await agent.post('/api/users').send({ username: 'x1x', full_name: 'X', password: 'Matkhau1' })).status).toBe(403);
  });
  test('Admin (JWT) gọi API khu khách -> 403', async () => {
    const t = await tokenOf();
    expect((await request(app).get('/api/shop/cart').set(bearer(t))).status).toBe(403);
    expect((await request(app).post('/api/shop/orders').set(bearer(t)).send({})).status).toBe(403);
  });
  test('Admin có token gọi API admin -> 200', async () => {
    expect((await request(app).get('/api/admin/orders').set(bearer(await tokenOf()))).status).toBe(200);
  });
  test('trạng thái đơn không hợp lệ / mã đơn không phải số -> 400', async () => {
    const t = await tokenOf();
    expect((await request(app).get('/api/admin/orders?status=abc').set(bearer(t))).status).toBe(400);
    expect((await request(app).get('/api/admin/orders/abc').set(bearer(t))).status).toBe(400);
  });
});

describe('Đăng nhập / JWT (FR-A01, A02, NFR-A03, NFR-A04)', () => {
  beforeEach(() => world());
  test('đăng nhập Admin trả token, không lộ password_hash', async () => {
    const r = await adminLogin();
    expect(r.status).toBe(200); expect(typeof r.body.token).toBe('string');
    expect(JSON.stringify(r.body)).not.toContain('password');
  });
  test('thông báo lỗi giống nhau: sai mật khẩu / không có tài khoản / sai cổng (NFR-A04)', async () => {
    const a = await adminLogin('admin', 'SaiMatKhau1'), b = await adminLogin('khongco', 'Admin123');
    const c = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'Admin123' });
    const d = await adminLogin('khach', 'Admin123');
    for (const r of [a, b, c, d]) expect(r.status).toBe(401);
    expect(new Set([a, b, c, d].map((r) => r.body.error)).size).toBe(1);
  });
  test('đăng xuất thu hồi token: dùng lại token cũ -> 401', async () => {
    const t = await tokenOf();
    expect((await request(app).post('/api/auth/logout').set(bearer(t))).status).toBe(200);
    expect((await request(app).get('/api/admin/orders').set(bearer(t))).status).toBe(401);
  });
  test('token ký bằng khóa lạ / token rác -> 401', async () => {
    expect((await request(app).get('/api/admin/orders').set(bearer('a.b.c'))).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set(bearer('rác'))).status).toBe(401);
  });
  test('tài khoản bị khóa: không đăng nhập được, token cũ bị từ chối (FR-A09)', async () => {
    const t = await tokenOf();
    fakeDb.state.users[1].is_active = 0;
    expect((await request(app).get('/api/admin/orders').set(bearer(t))).status).toBe(401);
    expect((await adminLogin()).status).toBe(401);
  });
  test('token_version đổi (đổi/đặt lại mật khẩu) -> token cũ bị từ chối', async () => {
    const t = await tokenOf();
    fakeDb.state.users[1].token_version = 1;
    expect((await request(app).get('/api/admin/orders').set(bearer(t))).status).toBe(401);
  });
  test('/me: khách vãng lai nhận user=null (phần khách dựa vào điều này)', async () => {
    const r = await request(app).get('/api/auth/me'); expect(r.status).toBe(200); expect(r.body.user).toBeNull();
  });
});

describe('Chống dò mật khẩu qua HTTP (FR-A05)', () => {
  beforeEach(() => world());
  test('sai 5 lần -> lần 6 trả 429 kể cả khi đúng mật khẩu, có Retry-After', async () => {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await adminLogin('admin', 'Sai' + i + 'abcd')).status);
    expect(codes).toEqual([401, 401, 401, 401, 401]);
    const r = await adminLogin('admin', 'Admin123');
    expect(r.status).toBe(429); expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('Đổi mật khẩu (FR-A03, FR-A04)', () => {
  beforeEach(() => world());
  test('sai mật khẩu cũ -> 400; mật khẩu mới yếu -> 400', async () => {
    const t = await tokenOf();
    expect((await request(app).post('/api/auth/change-password').set(bearer(t)).send({ oldPassword: 'Sai12345', newPassword: 'Moi12345' })).status).toBe(400);
    expect((await request(app).post('/api/auth/change-password').set(bearer(t)).send({ oldPassword: 'Admin123', newPassword: 'yeu' })).status).toBe(400);
  });
  test('đổi đúng -> nhận token mới, token cũ bị thu hồi', async () => {
    const t = await tokenOf();
    const r = await request(app).post('/api/auth/change-password').set(bearer(t)).send({ oldPassword: 'Admin123', newPassword: 'Moi12345' });
    expect(r.status).toBe(200); expect(typeof r.body.token).toBe('string');
    expect((await request(app).get('/api/auth/me').set(bearer(t))).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set(bearer(r.body.token))).status).toBe(200);
  });
});

describe('Header bảo mật (NFR-A05)', () => {
  test('có nosniff / frame deny, không lộ X-Powered-By, API không cache', async () => {
    world();
    const r = await request(app).get('/api/auth/me');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['cache-control']).toBe('no-store');
  });
});

describe('Route /api/users và /api/admin/orders (coverage route handlers)', () => {
  beforeEach(() => world());

  test('/api/users: invalid id -> 400; xóa chính mình -> 409; id không tồn tại -> 404; khách gọi DELETE -> 403', async () => {
    const t = await tokenOf();
    expect((await request(app).get('/api/users/abc').set(bearer(t))).status).toBe(400);
    fakeDb.use([
      [/FROM users WHERE username=\?/, (s, p, st) => [Object.values(st.users).filter((u) => u.username === p[0])]],
      [/FROM users u WHERE u.id=\?/, (s, p, st) => { const u = st.users[p[1]]; return [u ? [{ ...u, revoked: 0 }] : []]; }],
      [/FROM users WHERE id=\? AND role='admin'/, () => [[]]],
      [/DELETE FROM users WHERE id=\? AND role='admin'/, () => [{ affectedRows: 0 }]],
    ], fakeDb.state);
    expect((await request(app).get('/api/users/99').set(bearer(t))).status).toBe(404);
    expect((await request(app).delete('/api/users/99').set(bearer(t))).status).toBe(404);
    expect((await request(app).delete('/api/users/1').set(bearer(t))).status).toBe(409);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'khach', password: 'Admin123' });
    expect((await agent.delete('/api/users/2')).status).toBe(403);
  });

  test('/api/admin/orders: gọi các endpoint ghi (status, confirm-payment, returns) với đơn không tồn tại -> 404', async () => {
    const t = await tokenOf();
    fakeDb.use([
      [/FROM users u WHERE u.id=\?/, (s, p, st) => { const u = st.users[p[1]]; return [u ? [{ ...u, revoked: 0 }] : []]; }],
      [/SELECT \* FROM orders WITH \(UPDLOCK, ROWLOCK\) WHERE id=\?/, () => [[]]],
    ], fakeDb.state);
    expect((await request(app).patch('/api/admin/orders/99/status').set(bearer(t)).send({ status: 'confirmed' })).status).toBe(404);
    expect((await request(app).patch('/api/admin/orders/99/confirm-payment').set(bearer(t))).status).toBe(404);
    expect((await request(app).post('/api/admin/orders/99/returns').set(bearer(t)).send({ items: [{ orderItemId: 1, quantity: 1 }], reason: 'Loi' })).status).toBe(404);
  });
});
