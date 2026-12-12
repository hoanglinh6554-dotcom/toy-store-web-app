const benefitsService = require('../services/loyaltyService');
const fs = require('fs');
const path = require('path');
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const C = require('../config/constants');
const { requireCustomer } = require('../middleware/auth');
const { wrap, httpErr } = require('../utils/httpError');
const cart = require('../services/cartService');
const orders = require('../services/orderService');

const IMG_DIR = path.join(__dirname, '../../public/images/products');
const imageFor = (id) => {
  for (const ext of ['jpg', 'png', 'webp']) if (fs.existsSync(path.join(IMG_DIR, `${id}.${ext}`))) return `/images/products/${id}.${ext}`;
  return null;
};
const present = ({ image_url, ...product }) => ({ ...product, image: image_url || imageFor(product.id) });
const idOf = (req, key = 'id') => { const n = Number(req.params[key]); if (!Number.isInteger(n) || n < 1) throw httpErr(400, 'Mã không hợp lệ'); return n; };

const orderLimiter = rateLimit({ windowMs: 3600e3, max: C.ORDER_LIMIT_PER_HOUR, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Bạn đặt quá nhiều đơn, vui lòng thử lại sau' } });

router.get('/categories', wrap(async (req, res) => {
  const [categories] = await db.query('SELECT id,name FROM categories WHERE is_active=1 ORDER BY name');
  res.json({ categories });
}));

function optionalFilterInt(value, min) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw httpErr(400, 'Bộ lọc không hợp lệ');
  const number = Number(value);
  if (number < min || number > 2147483647) throw httpErr(400, 'Bộ lọc không hợp lệ');
  return number;
}

router.get('/products', wrap(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').map(Number).filter(Number.isInteger).slice(0, C.MAX_CART_LINES);
  let rows;
  if (req.query.ids) {
    [rows] = ids.length ? await db.query('SELECT id,name,price,stock_quantity AS stock,description,image_url FROM products WHERE is_active=1 AND id IN (?)', [ids]) : [[]];
  } else {
    const categoryId = optionalFilterInt(req.query.categoryId, 1);
    const minPrice = optionalFilterInt(req.query.minPrice, 0);
    const maxPrice = optionalFilterInt(req.query.maxPrice, 0);
    if (minPrice > maxPrice) throw httpErr(400, 'Giá tối thiểu không thể lớn hơn giá tối đa');
    const age = String(req.query.age || '').trim().slice(0, 50);
    const filters = [
      ['name LIKE ?', `%${String(req.query.q || '').trim()}%`],
      ['category_id = ?', categoryId],
      ['suitable_age LIKE ?', age ? `%${age}%` : undefined],
      ['price >= ?', minPrice],
      ['price <= ?', maxPrice],
    ].filter(([, value]) => value !== undefined);
    [rows] = await db.query(
      'SELECT id,name,price,stock_quantity AS stock,description,image_url FROM products WHERE is_active=1 AND '
      + filters.map(([clause]) => clause).join(' AND ') + ' ORDER BY id DESC',
      filters.map(([, value]) => value)
    );
  }
  res.json({ products: rows.map(present) });
}));

router.get('/products/:id', wrap(async (req, res) => {
  const [rows] = await db.query('SELECT id,name,price,stock_quantity AS stock,description,image_url FROM products WHERE id=? AND is_active=1', [idOf(req)]);
  if (!rows.length) throw httpErr(404, 'Không tìm thấy sản phẩm');
  res.json({ product: present(rows[0]) });
}));

router.use(requireCustomer);

router.get('/cart', wrap(async (req, res) => res.json(await cart.getCart(req.session.user.id))));

router.post('/cart/items', wrap(async (req, res) => {
  const { productId, quantity } = req.body || {};
  if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity < 1) throw httpErr(400, 'Dữ liệu không hợp lệ');
  const notes = await cart.addOrMerge(req.session.user.id, [{ productId, quantity }]);
  res.json({ notes });
}));

router.put('/cart/items/:productId', wrap(async (req, res) => {
  const id = idOf(req, 'productId');
  const q = req.body && req.body.quantity;
  const [p] = await db.query('SELECT stock_quantity AS stock FROM products WHERE id=?', [id]);
  if (!p.length) throw httpErr(404, 'Không tìm thấy sản phẩm');
  if (!Number.isInteger(q) || q < 1 || q > Math.min(C.MAX_QTY_PER_LINE, p[0].stock)) throw httpErr(400, 'Số lượng không hợp lệ');
  const [r] = await db.query('UPDATE cart_items SET quantity=? WHERE user_id=? AND product_id=?', [q, req.session.user.id, id]);
  if (!r.affectedRows) throw httpErr(404, 'Sản phẩm không có trong giỏ');
  res.json({ ok: true });
}));

router.delete('/cart/items/:productId', wrap(async (req, res) => {
  await db.query('DELETE FROM cart_items WHERE user_id=? AND product_id=?', [req.session.user.id, idOf(req, 'productId')]);
  res.json({ ok: true });
}));

router.delete('/cart', wrap(async (req, res) => {
  await db.query('DELETE FROM cart_items WHERE user_id=?', [req.session.user.id]);
  res.json({ ok: true });
}));

router.post('/cart/merge', wrap(async (req, res) => {
  const items = req.body && req.body.items;
  if (!Array.isArray(items) || items.length > C.MAX_CART_LINES) throw httpErr(400, 'Dữ liệu không hợp lệ');
  const notes = await cart.addOrMerge(req.session.user.id, items);
  res.json({ notes, ...(await cart.getCart(req.session.user.id)) });
}));

router.post('/quote', wrap(async (req, res) => {
  const { items, promotionCode, redeemPoints } = req.body || {};
  res.json(await orders.quote(req.session.user.id, items, { promotionCode, redeemPoints }, benefitsService));
}));
router.post('/orders', orderLimiter, wrap(async (req, res) => res.status(201).json(await orders.createOrder(req.session.user.id, req.body || {}, benefitsService))));
router.get('/my-orders', wrap(async (req, res) => res.json({ orders: await orders.listOrders(req.session.user.id) })));
router.get('/my-orders/:id', wrap(async (req, res) => res.json({ order: await orders.getOrder(req.session.user.id, idOf(req)) })));
module.exports = router;
