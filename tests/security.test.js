const { hashPassword, verifyPassword, isStrongPassword, generatePassword } = require('../src/utils/password');
const jwt = require('../src/utils/jwt');
const { createLoginGuard, MAX_FAILS, LOCK_MS } = require('../src/utils/loginGuard');

describe('Mật khẩu scrypt (FR-A04, NFR-A03)', () => {
  test('băm có salt: cùng mật khẩu cho hai hash khác nhau, không lưu plaintext', async () => {
    const a = await hashPassword('Matkhau123'), b = await hashPassword('Matkhau123');
    expect(a).not.toBe(b);
    expect(a.startsWith('scrypt$')).toBe(true);
    expect(a).not.toContain('Matkhau123');
  });
  test('verify đúng / sai', async () => {
    const h = await hashPassword('Matkhau123');
    expect(await verifyPassword('Matkhau123', h)).toBe(true);
    expect(await verifyPassword('matkhau123', h)).toBe(false);
    expect(await verifyPassword('x', 'rác')).toBe(false);
  });
  test.each([['Abcdefg1', true], ['Abcdef1', false], ['abcdefgh', false], ['12345678', false], ['Abcd 123', true], [undefined, false]])(
    'isStrongPassword(%p) = %p', (pw, want) => expect(isStrongPassword(pw)).toBe(want));
  test('mật khẩu sinh tự động luôn đạt chính sách', () => {
    for (let i = 0; i < 20; i++) expect(isStrongPassword(generatePassword())).toBe(true);
  });
});

describe('JWT (FR-A01)', () => {
  test('ký rồi xác thực được, có jti và exp', () => {
    const t = jwt.sign({ sub: 1, role: 'admin', tv: 0 });
    const p = jwt.verify(t);
    expect(p.sub).toBe(1); expect(p.jti).toHaveLength(32); expect(p.exp).toBeGreaterThan(p.iat);
  });
  test('hết hạn -> null (biên: exp == now cũng hết hạn)', () => {
    const t = jwt.sign({ sub: 1 }, 60, 1000);
    expect(jwt.verify(t, 1059)).not.toBeNull();
    expect(jwt.verify(t, 1060)).toBeNull();
  });
  test('sửa payload hoặc chữ ký -> null', () => {
    const [h, b, s] = jwt.sign({ sub: 1, role: 'customer' }).split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 1, role: 'admin', exp: 9999999999 })).toString('base64url');
    expect(jwt.verify(`${h}.${forged}.${s}`)).toBeNull();
    expect(jwt.verify(`${h}.${b}.${s}x`)).toBeNull();
  });
  test('alg=none bị từ chối', () => {
    const h = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const b = Buffer.from(JSON.stringify({ sub: 1, role: 'admin', exp: 9999999999 })).toString('base64url');
    expect(jwt.verify(`${h}.${b}.`)).toBeNull();
  });
  test('đầu vào rác -> null', () => { expect(jwt.verify(undefined)).toBeNull(); expect(jwt.verify('a.b')).toBeNull(); });
});

describe('Chống dò mật khẩu (FR-A05)', () => {
  let t, g;
  beforeEach(() => { t = 0; g = createLoginGuard({ now: () => t }); });
  test('4 lần sai chưa khóa, lần thứ 5 thì khóa', () => {
    for (let i = 0; i < MAX_FAILS - 1; i++) g.fail('1.1.1.1', 'admin');
    expect(g.retryAfter('1.1.1.1', 'admin')).toBe(0);
    g.fail('1.1.1.1', 'admin');
    expect(g.retryAfter('1.1.1.1', 'admin')).toBe(LOCK_MS / 1000);
  });
  test('hết 15 phút thì mở khóa (biên)', () => {
    for (let i = 0; i < MAX_FAILS; i++) g.fail('ip', 'admin');
    t = LOCK_MS - 1; expect(g.retryAfter('ip', 'admin')).toBeGreaterThan(0);
    t = LOCK_MS; expect(g.retryAfter('ip', 'admin')).toBe(0);
  });
  test('đăng nhập đúng xóa bộ đếm "liên tiếp"', () => {
    for (let i = 0; i < 4; i++) g.fail('ip', 'admin');
    g.success('ip', 'admin');
    g.fail('ip', 'admin');
    expect(g.retryAfter('ip', 'admin')).toBe(0);
  });
  test('khóa theo cặp IP + tên đăng nhập, không phân biệt hoa thường', () => {
    for (let i = 0; i < MAX_FAILS; i++) g.fail('ip1', 'Admin');
    expect(g.retryAfter('ip1', 'admin')).toBeGreaterThan(0);
    expect(g.retryAfter('ip2', 'admin')).toBe(0);
    expect(g.retryAfter('ip1', 'other')).toBe(0);
  });
});
