const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const C = require('../config/constants');
const jwt = require('../utils/jwt');
const { wrap, httpErr } = require('../utils/httpError');
const { requireAuth, attachIdentity } = require('../middleware/auth');
const adminBrowser = require('../middleware/adminBrowser');
const { registerCustomer, login, revokeToken, changePassword } = require('../services/authService');

const registerLimiter = rateLimit({ windowMs: 3600e3, max: C.REGISTER_LIMIT_PER_HOUR, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Quá nhiều lần đăng ký, vui lòng thử lại sau' } });

const startSession = (req, user) => new Promise((resolve, reject) =>
  req.session.regenerate((err) => { if (err) return reject(err); req.session.user = user; return resolve(user); }));

router.post('/register', registerLimiter, wrap(async (req, res) => {
  const user = await registerCustomer(req.body || {});
  res.status(201).json({ user: await startSession(req, user) });
}));

router.post('/login', wrap(async (req, res) => {
  const { username, password, portal } = req.body || {};
  const p = portal === 'admin' ? 'admin' : 'customer';
  let r;
  try { r = await login(username, password, { ip: req.ip, portal: p }); } catch (e) {
    if (e.retryAfter) res.set('Retry-After', String(e.retryAfter));
    throw e;
  }
  if (p === 'admin') {
    adminBrowser.setBrowserToken(res, r.token, r.expiresIn);
    return res.json({ user: r.user, token: r.token, expiresIn: r.expiresIn });
  }
  return res.json({ user: await startSession(req, r.user) });
}));

const logout = wrap(async (req, res) => {
  if (req.auth.via === 'token') {
    await revokeToken(req.auth.jti, req.auth.exp);
    adminBrowser.clearBrowserToken(res);
  } else await new Promise((resolve) => req.session.destroy(resolve));
  res.json({ ok: true });
});
router.post('/logout', requireAuth, logout);
router.post('/admin/logout', adminBrowser.requireBrowserAdmin, logout);

router.get('/me', attachIdentity, (req, res) => res.json({ user: req.auth ? req.auth.user : null,
  ...(req.auth?.user.role === 'admin' && { integratedAdmin: true }) }));

router.post('/change-password', requireAuth, wrap(async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const { tokenVersion } = await changePassword(req.auth.user.id, oldPassword, newPassword);
  if (req.auth.via !== 'token') return res.json({ ok: true });
  await revokeToken(req.auth.jti, req.auth.exp);
  const token = jwt.sign({ sub: req.auth.user.id, role: req.auth.user.role, tv: tokenVersion }, C.ADMIN_TOKEN_TTL_SECONDS);
  adminBrowser.setBrowserToken(res, token, C.ADMIN_TOKEN_TTL_SECONDS);
  return res.json({ ok: true, token, expiresIn: C.ADMIN_TOKEN_TTL_SECONDS });
}));
module.exports = router;
