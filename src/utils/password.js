const crypto = require('crypto');
const { promisify } = require('util');
const bcryptLegacy = () => require('bcryptjs');

const scrypt = promisify(crypto.scrypt);
const N = 16384, R = 8, P = 1, KEYLEN = 64, SALT_BYTES = 16;
const MAX_PASSWORD_LENGTH = 128;

async function hashPassword(plain) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = await scrypt(String(plain), salt, KEYLEN, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(plain, stored) {
  const s = String(stored || '');
  if (s.startsWith('$2')) return bcryptLegacy().compare(String(plain), s);
  const parts = s.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(String(plain), Buffer.from(saltB64, 'base64'), expected.length,
    { N: Number(n), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(actual, expected);
}

let dummy;
async function burnVerify(plain) {
  dummy = dummy || (await hashPassword('dummy-password-1'));
  await verifyPassword(plain, dummy);
}

function isStrongPassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= MAX_PASSWORD_LENGTH && /[A-Za-z]/.test(pw) && /\d/.test(pw);
}

function generatePassword(length = 12) {
  const letters = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ', digits = '23456789';
  const pick = (set) => set[crypto.randomInt(set.length)];
  const chars = [pick(letters), pick(digits)];
  while (chars.length < length) chars.push(pick(letters + digits));
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

module.exports = { hashPassword, verifyPassword, burnVerify, isStrongPassword, generatePassword, MAX_PASSWORD_LENGTH };
