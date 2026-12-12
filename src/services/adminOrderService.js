const db = require('../config/db');
const C = require('../config/constants');
const { httpErr } = require('../utils/httpError');
const { withTx } = require('../utils/tx');
const { orderCode } = require('./orderService');
const R = require('./orderRules');

const reason = (s, max = 255) => String(s == null ? '' : s).trim().slice(0, max);

async function lockOrder(conn, id) {
  const [rows] = await conn.query('SELECT * FROM orders WITH (UPDLOCK, ROWLOCK) WHERE id=?', [id]);
  if (!rows.length) throw httpErr(404, 'Không tìm thấy đơn hàng');
  return rows[0];
}
const logEvent = (conn, orderId, adminId, type, from, to, note) => conn.query(
  'INSERT INTO order_events(order_id,admin_id,event_type,from_status,to_status,note) VALUES(?,?,?,?,?,?)',
  [orderId, adminId, type, from, to, note || null]);

async function lockProducts(conn, ids) {
  const [rows] = await conn.query('SELECT id,name,stock_quantity FROM products WITH (UPDLOCK, ROWLOCK) WHERE id IN (?) ORDER BY id', [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

async function deductStock(conn, items) {
  const need = R.sumByProduct(items);
  const prods = await lockProducts(conn, need.map((n) => n.product_id));
  for (const n of need) {
    const p = prods.get(n.product_id);
    if (!p) throw httpErr(409, 'Có sản phẩm trong đơn không còn tồn tại');
    if (p.stock_quantity < n.quantity) throw httpErr(409, `"${p.name}" không đủ hàng (còn ${p.stock_quantity}, cần ${n.quantity})`);
  }
  for (const n of need) {
    const [r] = await conn.query('UPDATE products SET stock_quantity=stock_quantity-? WHERE id=? AND stock_quantity>=?', [n.quantity, n.product_id, n.quantity]);
    if (!r.affectedRows) throw httpErr(409, 'Không đủ hàng');
  }
}
async function restoreStock(conn, items) {
  const add = R.sumByProduct(items);
  const prods = await lockProducts(conn, add.map((n) => n.product_id));
  for (const n of add) {
    if (!prods.has(n.product_id)) throw httpErr(409, 'Có sản phẩm trong đơn không còn tồn tại để hoàn kho');
    await conn.query('UPDATE products SET stock_quantity=stock_quantity+? WHERE id=?', [n.quantity, n.product_id]);
  }
}

async function listOrders(status) {
  if (status !== undefined && status !== '' && !C.ORDER_STATUSES.includes(status)) throw httpErr(400, 'Trạng thái không hợp lệ');
  const where = status ? 'WHERE o.status=?' : '';
  const [rows] = await db.query(
    `SELECT TOP (${Number(C.ADMIN_ORDER_LIST_LIMIT)}) o.id,o.created_at,o.total,o.payment_method,o.payment_status,o.status,o.refund_status,
            o.receiver_name,o.phone,u.username AS customer_username
       FROM orders o JOIN users u ON u.id=o.user_id ${where}
      ORDER BY o.id DESC`, status ? [status] : []);
  return rows.map((o) => ({ ...o, code: orderCode(o.id) }));
}

async function getOrder(id) {
  const [rows] = await db.query(
    `SELECT o.*, u.username AS customer_username, u.full_name AS customer_name,
            DATEDIFF(SECOND, o.completed_at, SYSUTCDATETIME()) AS completed_age_seconds
       FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?`, [id]);
  if (!rows.length) throw httpErr(404, 'Không tìm thấy đơn hàng');
  const o = rows[0];
  const [items] = await db.query('SELECT id,product_id,product_name,unit_price,quantity FROM order_items WHERE order_id=? ORDER BY id', [id]);
  const [events] = await db.query('SELECT admin_id,event_type,from_status,to_status,note,created_at FROM order_events WHERE order_id=? ORDER BY id', [id]);
  const [returns] = await db.query('SELECT id,reason,restock,refund_amount,created_by,created_at FROM order_returns WHERE order_id=? ORDER BY id', [id]);
  const [retItems] = await db.query(
    `SELECT ri.return_id,ri.order_item_id,ri.quantity FROM order_return_items ri JOIN order_returns r ON r.id=ri.return_id WHERE r.order_id=?`, [id]);
  const returnedQty = new Map();
  for (const r of retItems) returnedQty.set(r.order_item_id, (returnedQty.get(r.order_item_id) || 0) + r.quantity);
  const canReturn = o.status === 'completed' && R.isWithinReturnWindow(Number(o.completed_age_seconds));
  const { completed_age_seconds, ...order } = o;
  return { order: { ...order, code: orderCode(o.id) },
    items: items.map((i) => ({ ...i, returned: returnedQty.get(i.id) || 0 })), events, returns, can_return: canReturn };
}

async function changeStatus(adminId, id, to, note, benefitsService) {
  if (!C.ORDER_STATUSES.includes(to)) throw httpErr(400, 'Trạng thái không hợp lệ');
  return withTx(async (conn) => {
    const o = await lockOrder(conn, id);
    if (!R.canTransition(o.status, to)) throw httpErr(409, `Không thể chuyển từ "${o.status}" sang "${to}"`);
    if (to === 'shipping') R.assertCanShip(o);

    const effect = R.stockEffect(o.status, to);
    if (effect !== 'none') {
      const [items] = await conn.query('SELECT product_id,quantity FROM order_items WHERE order_id=?', [id]);
      if (effect === 'deduct') await deductStock(conn, items); else await restoreStock(conn, items);
    }
    const sets = ['status=?', 'handled_by=?'], vals = [to, adminId];
    if (to === 'completed') { sets.push('completed_at=SYSUTCDATETIME()', 'payment_status=?'); vals.push(R.paymentAfterComplete(o)); }
    if (to === 'cancelled' && R.needsRefundOnCancel(o)) {
      sets.push("refund_status='required'", 'refund_note=?');
      vals.push(`Hủy đơn đã thanh toán: cần hoàn ${o.total} đ cho khách`);
    }
    await conn.query(`UPDATE orders SET ${sets.join(',')} WHERE id=?`, [...vals, id]);
    if (to === 'completed') await benefitsService?.earnOrderPoints(conn, { orderId: id });
    if (to === 'cancelled') await benefitsService?.reverseCancelledOrderPoints(conn, { orderId: id });
    await logEvent(conn, id, adminId, 'status', o.status, to, reason(note));
    return { id, code: orderCode(id), status: to, stock: effect };
  });
}

async function confirmPayment(adminId, id) {
  return withTx(async (conn) => {
    const o = await lockOrder(conn, id);
    if (o.payment_method !== 'bank_transfer') throw httpErr(409, 'Chỉ đơn chuyển khoản mới cần xác nhận đã nhận tiền');
    if (o.status === 'cancelled' || o.status === 'completed') throw httpErr(409, 'Đơn đã kết thúc, không thể xác nhận thanh toán');
    if (o.payment_status === 'paid') throw httpErr(409, 'Đơn đã được xác nhận thanh toán');
    await conn.query("UPDATE orders SET payment_status='paid', handled_by=? WHERE id=?", [adminId, id]);
    await logEvent(conn, id, adminId, 'payment', o.status, o.status, 'Xác nhận đã nhận tiền chuyển khoản');
    return { id, code: orderCode(id), payment_status: 'paid' };
  });
}

async function createReturn(adminId, id, { items, reason: why, restock, refund_amount } = {}, benefitsService) {
  const text = reason(why);
  if (!text) throw httpErr(400, 'Phải ghi lý do đổi trả');
  if (restock !== undefined && typeof restock !== 'boolean') throw httpErr(400, 'restock phải là true/false');
  const doRestock = restock !== false;
  return withTx(async (conn) => {
    const o = await lockOrder(conn, id);
    if (o.status !== 'completed') throw httpErr(409, 'Chỉ đơn đã hoàn thành mới được đổi trả');
    const [age] = await conn.query('SELECT DATEDIFF(SECOND, completed_at, SYSUTCDATETIME()) AS s FROM orders WHERE id=?', [id]);
    if (!R.isWithinReturnWindow(Number(age[0] && age[0].s))) throw httpErr(409, `Đã quá ${C.RETURN_WINDOW_DAYS} ngày kể từ khi hoàn thành`);
    const [orderItems] = await conn.query('SELECT id,product_id,product_name,unit_price,quantity FROM order_items WHERE order_id=?', [id]);
    const [done] = await conn.query(
      `SELECT ri.order_item_id, SUM(ri.quantity) AS q FROM order_return_items ri JOIN order_returns r ON r.id=ri.return_id
        WHERE r.order_id=? GROUP BY ri.order_item_id`, [id]);
    const returned = new Map(done.map((d) => [d.order_item_id, Number(d.q)]));
    const plan = R.planReturn(orderItems, returned, items, refund_amount);
    const cap = await benefitsService?.quoteReturnBenefits(conn, { orderId: id, lines: plan.lines });
    const explicitRefund = refund_amount != null && refund_amount !== '';
    const refund = cap && !explicitRefund ? cap.maxCashRefund : plan.refund;
    if (cap && refund > cap.maxCashRefund) {
      throw httpErr(400, 'Tiền hoàn tối đa cho phiếu trả này là ' + cap.maxCashRefund + ' đ');
    }

    const [r] = await conn.query('INSERT INTO order_returns(order_id,created_by,reason,restock,refund_amount) OUTPUT INSERTED.id VALUES(?,?,?,?,?)',
      [id, adminId, text, doRestock ? 1 : 0, refund]);
    for (const l of plan.lines) {
      await conn.query('INSERT INTO order_return_items(return_id,order_item_id,product_id,quantity,unit_price) VALUES(?,?,?,?,?)',
        [r.insertId, l.order_item_id, l.product_id, l.quantity, l.unit_price]);
    }
    if (doRestock) await restoreStock(conn, plan.lines);
    const benefits = await benefitsService?.reverseReturnedOrderPoints(conn, { orderId: id, returnId: r.insertId });
    await logEvent(conn, id, adminId, 'return', 'completed', 'completed', `Phiếu trả #${r.insertId}: ${text}`);
    return { returnId: r.insertId, order_id: id, refund_amount: refund, restock: doRestock, ...(benefits && { benefits }) };
  });
}
module.exports = { listOrders, getOrder, changeStatus, confirmPayment, createReturn };
