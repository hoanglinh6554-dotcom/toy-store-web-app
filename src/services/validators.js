function validateRegister({ full_name, username, password } = {}) {
  const bad = [];
  if (!full_name || !String(full_name).trim()) bad.push('full_name');
  if (!/^[A-Za-z0-9._]{3,30}$/.test(username || '')) bad.push('username');
  if (!require('../utils/password').isStrongPassword(password)) bad.push('password');
  return bad;
}

function validateShipping(s = {}) {
  const required = ['full_name', 'phone', 'province', 'district', 'ward', 'address'];
  const bad = required.filter((k) => !s[k] || !String(s[k]).trim());
  if (!bad.includes('phone') && !/^\d{9,11}$/.test(String(s.phone))) bad.push('phone');
  return bad;
}

const USERNAME_RE = /^[A-Za-z0-9._]{3,30}$/;
const PHONE_RE = /^\d{9,11}$/;

function validateStaff({ username, full_name, password, phone } = {}, { requirePassword = true, requireUsername = true } = {}) {
  const { isStrongPassword } = require('../utils/password');
  const bad = [];
  if (requireUsername && !USERNAME_RE.test(username || '')) bad.push('username');
  if (!full_name || !String(full_name).trim() || String(full_name).length > 100) bad.push('full_name');
  if (requirePassword && !isStrongPassword(password)) bad.push('password');
  if (phone != null && phone !== '' && !PHONE_RE.test(String(phone))) bad.push('phone');
  return bad;
}
module.exports = { validateRegister, validateShipping, validateStaff, USERNAME_RE, PHONE_RE };
