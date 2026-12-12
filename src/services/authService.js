const db = require('../config/db');
const C = require('../config/constants');
const jwt = require('../utils/jwt');
const { httpErr } = require('../utils/httpError');
const { validateRegister } = require('./validators');
const { hashPassword, verifyPassword, burnVerify, isStrongPassword } = require('../utils/password');
const { guard } = require('../utils/loginGuard');

async function registerCustomer({ full_name, username, password }) {
  const bad = validateRegister({ full_name, username, password });
  if (bad.length) throw httpErr(400, 'Dữ liệu không hợp lệ: ' + bad.join(', '));
  const [dup] = await db.query('SELECT TOP 1 id FROM users WHERE username=?', [username]);
  if (dup.length) throw httpErr(409, 'Tên đăng nhập đã tồn tại');
  const hash = await hashPassword(password);
  const [r] = await db.query(
    "INSERT INTO users(full_name,username,password_hash,role) OUTPUT INSERTED.id VALUES(?,?,?,'customer')",
    [String(full_name).trim(), username, hash]);
  return { id: r.insertId, username, full_name: String(full_name).trim(), role: 'customer' };
}

const BAD_LOGIN = 'Sai tên đăng nhập hoặc mật khẩu';

async function login(username, password, { ip = '', portal = 'customer' } = {}) {
  const name = String(username || ''), pass = String(password || '');
  const wait = guard.retryAfter(ip, name);
  if (wait) throw Object.assign(httpErr(429, 'Đăng nhập sai quá nhiều lần, vui lòng thử lại sau 15 phút'), { retryAfter: wait });
  const [rows] = await db.query(
    'SELECT TOP 1 id,username,full_name,role,password_hash,is_active,token_version FROM users WHERE username=?', [name]);
  const u = rows && rows[0];
  const passOk = u ? await verifyPassword(pass, u.password_hash) : (await burnVerify(pass), false);
  const roleOk = u && (portal === 'admin' ? u.role === 'admin' : u.role === 'customer');
  const active = u && (u.is_active === undefined || u.is_active === null || Number(u.is_active) === 1);
  if (!passOk || !roleOk || !active) { guard.fail(ip, name); throw httpErr(401, BAD_LOGIN); }
  guard.success(ip, name);
  const user = { id: u.id, username: u.username, full_name: u.full_name, role: u.role };
  if (portal === 'admin') {
    const token = jwt.sign({ sub: u.id, role: u.role, tv: u.token_version || 0 }, C.ADMIN_TOKEN_TTL_SECONDS);
    return { user, token, expiresIn: C.ADMIN_TOKEN_TTL_SECONDS };
  }
  return { user };
}

async function revokeToken(jti, exp) {
  await db.query('DELETE FROM revoked_tokens WHERE expires_at < SYSUTCDATETIME()');
  await db.query(
    'IF NOT EXISTS (SELECT 1 FROM revoked_tokens WHERE jti=?) INSERT INTO revoked_tokens(jti,expires_at) VALUES(?,?)',
    [jti, jti, new Date(Number(exp) * 1000)]);
}

async function changePassword(userId, oldPassword, newPassword) {
  if (!isStrongPassword(newPassword)) throw httpErr(400, 'Mật khẩu mới tối thiểu 8 ký tự, gồm chữ và số');
  const [rows] = await db.query('SELECT TOP 1 id,password_hash,token_version FROM users WHERE id=?', [userId]);
  const u = rows && rows[0];
  if (!u || !(await verifyPassword(String(oldPassword || ''), u.password_hash))) throw httpErr(400, 'Mật khẩu cũ không đúng');
  if (oldPassword === newPassword) throw httpErr(400, 'Mật khẩu mới phải khác mật khẩu cũ');
  const hash = await hashPassword(newPassword);
  const tokenVersion = Number(u.token_version || 0) + 1;
  await db.query('UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?', [hash, userId]);
  return { tokenVersion };
}
module.exports = { registerCustomer, login, revokeToken, changePassword };
