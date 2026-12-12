require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const { engine } = require('express-handlebars');
const { errorHandler } = require('./utils/httpError');
const adminPages = require('./routes/adminPages');
const operations = require('./routes/operationsRoutes');
const db = require('./config/db');
const { withTx } = require('./utils/tx');
const { requireAdmin } = require('./middleware/auth');
const upload = require('./middleware/upload');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.engine('handlebars', engine({
    layoutsDir: path.join(__dirname, 'views/layouts'),
    defaultLayout: 'admin',
    helpers: {
      eq: (a, b) => String(a) === String(b),
      currency: (value) => Number(value || 0).toLocaleString('vi-VN') + ' ₫',
    },
  }));
  app.set('view engine', 'handlebars');
  app.set('views', path.join(__dirname, 'views'));
  // NFR-A05: header bảo mật cơ bản. CHƯA có CSP/HTTPS (ghi rõ trong báo cáo); API không được cache.
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'geolocation=(), camera=(), microphone=()' });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use(session({
    secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
    resave: false, saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 3600e3 },
  }));
  app.get('/', (req, res) => res.redirect('/customer/shop.html'));
  app.get('/admin', (req, res) => res.redirect('/admin/orders.html'));
  app.use(express.static(path.join(__dirname, '../public')));
  app.use('/uploads', (req, res, next) => {
    if (!/^\/[a-z0-9.-]+\.(?:jpe?g|png|webp)$/i.test(req.path)) return res.sendStatus(404);
    next();
  }, express.static(upload.directory, { index: false }));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/shop', require('./routes/shop'));
  app.use('/api/users', require('./routes/users'));
  app.use('/api/admin/orders', require('./routes/adminOrders'));
  app.use(['/api/admin/operations', '/api/admin/member-b'],
    operations.createOnlineAdminApi({ db, withTransaction: withTx, requireAdmin }));
  app.use('/admin', adminPages);
  app.use(adminPages);

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);
  return app;
}

module.exports = createApp();
