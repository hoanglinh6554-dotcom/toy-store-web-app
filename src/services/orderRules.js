const C = require('../config/constants');
const { httpErr } = require('../utils/httpError');

const TRANSITIONS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['shipping', 'cancelled'],
  shipping: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};
const canTransition = (from, to) => Boolean(TRANSITIONS[from] && TRANSITIONS[from].includes(to));

function stockEffect(from, to) {
  if (from === 'pending' && to === 'confirmed') return 'deduct';
  if (to === 'cancelled' && (from === 'confirmed' || from === 'shipping')) return 'restore';
  return 'none';
}

function assertCanShip(order) {
  if (order.payment_method === 'bank_transfer' && order.payment_status !== 'paid') {
    throw httpErr(409, 'Đơn chuyển khoản chưa được xác nhận đã nhận tiền');
  }
}

const paymentAfterComplete = (order) => (order.payment_method === 'cod' ? 'paid' : order.payment_status);
const needsRefundOnCancel = (order) => order.payment_status === 'paid';

const isWithinReturnWindow = (ageSeconds) => Number.isFinite(ageSeconds) && ageSeconds >= 0 && ageSeconds <= C.RETURN_WINDOW_DAYS * 86400;

function sumByProduct(lines) {
  const m = new Map();
  for (const l of lines) m.set(l.product_id, (m.get(l.product_id) || 0) + l.quantity);
  return [...m].map(([product_id, quantity]) => ({ product_id, quantity })).sort((a, b) => a.product_id - b.product_id);
}

function planReturn(orderItems, returned, requested, refundOverride) {
  if (!Array.isArray(requested) || !requested.length) throw httpErr(400, 'Chưa chọn sản phẩm cần trả');
  const byId = new Map(orderItems.map((i) => [i.id, i]));
  const seen = new Set(), lines = [];
  for (const r of requested) {
    const id = Number(r && r.orderItemId), q = Number(r && r.quantity);
    if (!Number.isInteger(id) || !Number.isInteger(q) || q < 1) throw httpErr(400, 'Dòng trả không hợp lệ');
    if (seen.has(id)) throw httpErr(400, 'Một sản phẩm bị chọn nhiều lần');
    seen.add(id);
    const item = byId.get(id);
    if (!item) throw httpErr(400, 'Sản phẩm không thuộc đơn hàng này');
    const left = item.quantity - (returned.get(id) || 0);
    if (q > left) throw httpErr(409, `"${item.product_name}" chỉ còn trả được tối đa ${left}`);
    lines.push({ order_item_id: id, product_id: item.product_id, quantity: q, unit_price: item.unit_price });
  }
  const max = lines.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  let refund = max;
  if (refundOverride !== undefined && refundOverride !== null && refundOverride !== '') {
    refund = Number(refundOverride);
    if (!Number.isInteger(refund) || refund < 0 || refund > max) throw httpErr(400, `Số tiền hoàn phải từ 0 đến ${max}`);
  }
  return { lines, refund };
}

module.exports = { TRANSITIONS, canTransition, stockEffect, assertCanShip, paymentAfterComplete, needsRefundOnCancel,
  isWithinReturnWindow, sumByProduct, planReturn };
