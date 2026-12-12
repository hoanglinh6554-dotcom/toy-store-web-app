const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const secret = () => {
  const s = process.env.JWT_SECRET || process.env.SESSION_SECRET;
  if (!s && process.env.NODE_ENV === 'production') throw new Error('Thiếu JWT_SECRET');
  return s || 'dev-jwt-secret-change-me';
};
const mac = (data) => crypto.createHmac('sha256', secret()).update(data).digest();

function sign(claims, ttlSeconds = 8 * 3600, now = Math.floor(Date.now() / 1000)) {
  const header = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ ...claims, jti: crypto.randomBytes(16).toString('hex'), iat: now, exp: now + ttlSeconds }));
  return `${header}.${body}.${b64u(mac(`${header}.${body}`))}`;
}

function verify(token, now = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    if (header.alg !== 'HS256') return null;
    const given = Buffer.from(parts[2], 'base64url');
    const want = mac(`${parts[0]}.${parts[1]}`);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (!Number.isInteger(p.exp) || p.exp <= now) return null;
    return p;
  } catch (e) { return null; }
}
module.exports = { sign, verify };
