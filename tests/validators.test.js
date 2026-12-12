const { validateRegister, validateShipping } = require('../src/services/validators');
const ship = (o = {}) => ({ full_name: 'A', phone: '0901234567', province: 'HCM', district: 'Q5', ward: 'P1', address: '1 Lê Lợi', ...o });

describe('SĐT 9-11 chữ số (biên)', () => {
  test.each([['12345678', false], ['123456789', true], ['12345678901', true], ['123456789012', false]])('%s -> %s', (phone, ok) =>
    expect(validateShipping(ship({ phone })).length === 0).toBe(ok));
  test('thiếu một ô -> lỗi', () => expect(validateShipping(ship({ ward: '' }))).toContain('ward'));
});

describe('Đăng ký tối giản', () => {
  const ok = { full_name: 'Nguyễn A', username: 'nguyen.a_1', password: 'abcdef12' };
  test('hợp lệ', () => expect(validateRegister(ok)).toEqual([]));
  test('username ngắn/dài/ký tự lạ', () => {
    expect(validateRegister({ ...ok, username: 'ab' })).toContain('username');
    expect(validateRegister({ ...ok, username: 'a'.repeat(31) })).toContain('username');
    expect(validateRegister({ ...ok, username: 'a b' })).toContain('username');
  });
  test('mật khẩu: <8, thiếu số, thiếu chữ', () => {
    for (const password of ['abc1234', 'abcdefgh', '12345678']) expect(validateRegister({ ...ok, password })).toContain('password');
  });
});
