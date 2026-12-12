const db = require('../config/db');
const jwt = require('../utils/jwt');
const { httpErr, wrap } = require('../utils/httpError');

const bearerOf = (req) => {
  const m = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
  return m ? m[1] : null;
};

async function identify(req) {
  const token = bearerOf(req);
  if (token) {
    const p = jwt.verify(token);
    if (!p) throw httpErr(401, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn');
    const [rows] = await db.query(
      `SELECT TOP 1 u.id,u.username,u.full_name,u.role,u.is_active,u.token_version,
              (SELECT COUNT(*) FROM revoked_tokens r WHERE r.jti=?) AS revoked
         FROM users u WHERE u.id=?`, [p.jti, Number(p.sub)]);
    const u = rows && rows[0];
    if (!u || !u.is_active || u.revoked || u.token_version !== p.tv) throw httpErr(401, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn');
    return { via: 'token', jti: p.jti, exp: p.exp, tokenVersion: u.token_version,
      user: { id: u.id, username: u.username, full_name: u.full_name, role: u.role } };
  }
  if (req.session && req.session.user) return { via: 'session', user: req.session.user };
  return null;
}

const attach = wrap2(async (req) => { req.auth = await identify(req); });
function wrap2(fn) { return (req, res, next) => fn(req, res).then(() => next(), next); }

exports.identify = identify;
exports.attachIdentity = attach;

exports.requireAuth = wrap2(async (req) => {
  req.auth = await identify(req);
  if (!req.auth) throw httpErr(401, 'Chưa đăng nhập');
});

exports.requireCustomer = wrap2(async (req) => {
  req.auth = await identify(req);
  if (!req.auth) throw httpErr(401, 'Chưa đăng nhập');
  if (req.auth.user.role !== 'customer') throw httpErr(403, 'Không có quyền');
});

exports.requireAdmin = wrap2(async (req) => {
  req.auth = await identify(req);
  if (!req.auth) throw httpErr(401, 'Chưa đăng nhập');
  if (req.auth.via !== 'token' || req.auth.user.role !== 'admin') throw httpErr(403, 'Không có quyền');
});
