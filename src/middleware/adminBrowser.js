const { requireAdmin } = require('../middleware/auth');
const { httpErr } = require('../utils/httpError');

const cookieName = 'toyshop_admin';
const options = () => ({ httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/' });

exports.setBrowserToken = (res, token, expiresIn) =>
  res.cookie(cookieName, token, { ...options(), maxAge: expiresIn * 1000 });
exports.clearBrowserToken = (res) => res.clearCookie(cookieName, options());

exports.requireBrowserAdmin = (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const unsafe = req.method !== 'GET' && req.method !== 'HEAD';
  const origin = process.env.PUBLIC_ORIGIN || (req.protocol + '://' + req.get('host'));
  if (unsafe && req.get('origin') !== origin) return next(httpErr(403, 'Nguồn gửi biểu mẫu không hợp lệ'));

  const cookie = (req.get('cookie') || '').split(/;\s*/).find((part) => part.startsWith(cookieName + '='));
  if (!req.get('authorization') && cookie) req.headers.authorization = 'Bearer ' + cookie.slice(cookieName.length + 1);
  requireAdmin(req, res, (err) => {
    if (err?.status === 401 && !unsafe) return res.redirect('/admin/login.html');
    return next(err);
  });
};

