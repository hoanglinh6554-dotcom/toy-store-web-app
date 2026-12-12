const C = require('../config/constants');

function calcShipping(subtotal) {
  if (subtotal <= 0) return 0;
  return subtotal >= C.FREE_SHIPPING_THRESHOLD ? 0 : C.SHIPPING_FEE;
}

function calcTotals(lines) {
  const subtotal = lines.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  const shipping_fee = calcShipping(subtotal);
  return { subtotal, shipping_fee, total: subtotal + shipping_fee };
}
module.exports = { calcShipping, calcTotals };
