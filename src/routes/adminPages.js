const express = require('express');
const methodOverride = require('method-override');
const db = require('../config/db');
const { withTx } = require('../utils/tx');
const { requireBrowserAdmin } = require('../middleware/adminBrowser');
const { errorHandler } = require('../middleware/viewError');
const { createOnlineRouter } = require('./operationsRoutes');

const router = express.Router();
const catalogPages = ['/products', '/categories', '/reports'];
const operationsPages = ['/operations', '/member-b'];
const pages = [...catalogPages, ...operationsPages];
const parseForm = express.urlencoded({ extended: true, limit: '100kb' });

router.use(pages, (req, res, next) => {
  res.locals.adminBase = '/admin';
  next();
});
router.use(catalogPages, requireBrowserAdmin, parseForm,
  methodOverride((req) => ['PUT', 'DELETE'].includes(req.query._method) ? req.query._method : undefined));
router.use('/products', require('./productRoutes'));
router.use('/categories', require('./catalogRoutes'));
router.use('/reports', require('./reportRoutes'));
router.use(operationsPages, parseForm,
  createOnlineRouter({ db, withTransaction: withTx, requireAdmin: requireBrowserAdmin }));
router.use(pages, (req, res) => {
  res.status(404).render('error', { title: 'Không tìm thấy', message: 'Trang không tồn tại.' });
});
router.use(pages, errorHandler);

module.exports = router;
