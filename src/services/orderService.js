const db = require('../config/db');
const C = require('../config/constants');
const { httpErr } = require('../utils/httpError');
const { calcTotals } = require('./pricingService');
const { validateShipping } = require('./validators');
const { withTx } = require('../utils/tx');

const orderCode = (id) => 'DH' + String(id).padStart(6, '0');
const validLine = (l) => Number.isInteger(l.productId) && Number.isInteger(l.quantity) && l.quantity >= 1 && l.quantity <= C.MAX_QTY_PER_LINE;

async function loadLines(conn, userId, items, lock) {
  if (Array.isArray(items) && items.length) {
    return { buyNow: true, lines: items.map((i) => ({ productId: Number(i.productId), quantity: Number(i.quantity) })) };
  }
  const [rows] = await conn.query(
    'SELECT product_id AS productId, quantity FROM cart_items' + (lock ? ' WITH (UPDLOCK, ROWLOCK)' : '') + ' WHERE user_id=?',
    [userId]);
  return { buyNow: false, lines: rows };
}

async function priceLines(conn, lines) {
  if (!lines.length) return [];
  if (lines.length > C.MAX_CART_LINES || !lines.every(validLine)) throw httpErr(400, 'Dữ liệu đơn không hợp lệ');
  const [prods] = await conn.query('SELECT id,name,price,stock_quantity AS stock FROM products WHERE id IN (?) AND is_active=1', [lines.map((l) => l.productId)]);
  const pm = new Map(prods.map((p) => [p.id, p]));
  return lines.map((l) => {
    const p = pm.get(l.productId);
    if (!p) throw httpErr(400, 'Sản phẩm không tồn tại');
    if (p.stock < l.quantity) throw httpErr(409, `"${p.name}" không đủ hàng`);
    return { product_id: p.id, product_name: p.name, unit_price: p.price, quantity: l.quantity };
  });
}

async function quote(userId, items, { promotionCode, redeemPoints } = {}, benefitsService) {
  const { lines } = await loadLines(db, userId, items, false);
  const priced = await priceLines(db, lines);
  const totals = calcTotals(priced);
  if (!benefitsService || !priced.length) return { lines: priced, ...totals };
  const benefits = await benefitsService.quoteBenefits(db, {
    userId, lines: priced, shippingFee: totals.shipping_fee, promotionCode, redeemPoints,
  });
  return { lines: priced, ...totals, total: benefits.payableTotal, benefits };
}

function paymentInfo(method, id, total) {
  if (method === 'bank_transfer') {
    return { type: 'bank_transfer', bank: process.env.BANK_NAME, account: process.env.BANK_ACCOUNT,
      holder: process.env.BANK_HOLDER, amount: total, content: orderCode(id) };
  }
  return { type: 'cod', message: 'Bạn thanh toán khi nhận hàng.' };
}

async function createOrder(userId, { shipping, paymentMethod, items, promotionCode, redeemPoints }, benefitsService) {
  const bad = validateShipping(shipping);
  if (bad.length) throw httpErr(400, 'Thiếu hoặc sai thông tin: ' + bad.join(', '));
  if (!C.PAYMENT_METHODS.includes(paymentMethod)) throw httpErr(400, 'Phương thức thanh toán không hợp lệ');
  return withTx(async (conn) => {
    const { buyNow, lines } = await loadLines(conn, userId, items, true);
    if (!lines.length) throw httpErr(400, 'Giỏ hàng trống');
    const priced = await priceLines(conn, lines);
    const t = calcTotals(priced);
    const s = shipping;
    const [r] = await conn.query(
      `INSERT INTO orders(user_id,receiver_name,phone,province,district,ward,address,payment_method,subtotal,shipping_fee,total)
       OUTPUT INSERTED.id
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      [userId, s.full_name.trim(), s.phone, s.province.trim(), s.district.trim(), s.ward.trim(), s.address.trim(), paymentMethod, t.subtotal, t.shipping_fee, t.total]);
    for (const l of priced) {
      await conn.query('INSERT INTO order_items(order_id,product_id,product_name,unit_price,quantity) VALUES(?,?,?,?,?)',
        [r.insertId, l.product_id, l.product_name, l.unit_price, l.quantity]);
    }
    const orderId = r.insertId;
    const benefits = benefitsService && await benefitsService.applyOrderBenefits(conn, { orderId, userId, promotionCode, redeemPoints });
    const total = benefits?.payableTotal ?? t.total;
    if (total !== t.total) await conn.query('UPDATE dbo.orders SET total=? WHERE id=?', [total, orderId]);
    if (!buyNow) await conn.query('DELETE FROM cart_items WHERE user_id=?', [userId]);
    return { orderId, code: orderCode(orderId), ...t, total, ...(benefits && { benefits }),
      payment: paymentInfo(paymentMethod, orderId, total) };
  });
}

const ORDER_COLS = `id,created_at,subtotal,shipping_fee,total,payment_method,payment_status,status,
  receiver_name,phone,province,district,ward,address`;

async function withItems(orders) {
  if (!orders.length) return [];
  const [items] = await db.query('SELECT order_id,product_name AS name,quantity,unit_price AS price FROM order_items WHERE order_id IN (?)', [orders.map((o) => o.id)]);
  return orders.map((o) => ({
    ...o, code: orderCode(o.id),
    payment_status: o.payment_method === 'bank_transfer' ? o.payment_status : null,
    items: items.filter((i) => i.order_id === o.id).map(({ name, quantity, price }) => ({ name, quantity, price })),
  }));
}

async function listOrders(userId) {
  const [rows] = await db.query(`SELECT ${ORDER_COLS} FROM orders WHERE user_id=? ORDER BY id DESC`, [userId]);
  return withItems(rows);
}

async function getOrder(userId, id) {
  const [rows] = await db.query(`SELECT ${ORDER_COLS} FROM orders WHERE id=? AND user_id=?`, [id, userId]);
  if (!rows.length) throw httpErr(404, 'Không tìm thấy đơn hàng');
  return (await withItems(rows))[0];
}
module.exports = { quote, createOrder, listOrders, getOrder, orderCode };
