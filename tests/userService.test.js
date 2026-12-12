jest.mock('../src/config/db', () => require('./helpers/fakeDb').db);
const fakeDb = require('./helpers/fakeDb');
const svc = require('../src/services/userService');

const staff = { id: 2, username: 'nv01', full_name: 'Nhân viên', phone: null, role: 'admin', is_active: 1 };
const status = async (p) => { try { await p; return 200; } catch (e) { return e.status || 500; } };
const world = (extra = []) => fakeDb.use([
  [/^INSERT INTO users/, (s, p, st) => { if (st.dup) { const e = new Error('dup'); e.number = 2627; throw e; } return [{ insertId: 2 }]; }],
  [/SELECT TOP 1 id,username,full_name,phone,role,is_active,created_at FROM users WHERE id=\? AND role='admin'/, (s, p) => [p[0] === 2 ? [staff] : []]],
  [/^DELETE FROM users WHERE id=\? AND role='admin'/, (s, p) => [{ affectedRows: p[0] === 2 ? 1 : 0 }]],
  ...extra,
], {});

test('mọi SELECT/DELETE quản lý nhân viên đều giới hạn role=admin (FR-A12)', async () => {
  world();
  await svc.findStaff(2);
  await svc.deleteStaff(1, 2);
  for (const c of fakeDb.calls(/users/)) if (!/^INSERT/.test(c.sql)) expect(c.sql).toContain("role='admin'");
});
test('xem / xóa tài khoản KHÁCH (id 9) -> 404', async () => {
  world();
  expect(await status(svc.findStaff(9))).toBe(404);
  expect(await status(svc.deleteStaff(1, 9))).toBe(404);
});
test('tạo nhân viên: không có password_hash trong kết quả, role luôn admin (NFR-A03)', async () => {
  world();
  const u = await svc.createStaff({ username: 'nv01', full_name: 'Nhân viên', password: 'Matkhau1', role: 'customer' });
  expect(JSON.stringify(u)).not.toContain('password');
  expect(fakeDb.calls(/^INSERT INTO users/)[0].sql).toContain("'admin'");
  expect(fakeDb.calls(/^INSERT INTO users/)[0].params).not.toContain('customer');
});
test('tạo nhân viên: dữ liệu sai -> 400, trùng username -> 409', async () => {
  world();
  for (const bad of [{ username: 'a', full_name: 'X', password: 'Matkhau1' }, { username: 'nv01', full_name: '', password: 'Matkhau1' },
    { username: 'nv01', full_name: 'X', password: '123' }, { username: 'nv01', full_name: 'X', password: 'Matkhau1', phone: 'abc' }]) {
    expect(await status(svc.createStaff(bad))).toBe(400);
  }
  fakeDb.state.dup = true;
  expect(await status(svc.createStaff({ username: 'nv01', full_name: 'X', password: 'Matkhau1' }))).toBe(409);
});
test('không thể tự xóa tài khoản Admin của chính mình; xóa nhân viên khác thành công', async () => {
  world();
  expect(await status(svc.deleteStaff(2, 2))).toBe(409);
  expect(await svc.deleteStaff(1, 2)).toEqual({ ok: true });
});
