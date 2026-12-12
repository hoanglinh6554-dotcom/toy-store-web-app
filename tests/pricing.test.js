const { calcShipping, calcTotals } = require('../src/services/pricingService');
const C = require('../src/config/constants');

describe('Phí vận chuyển (FR-C06) - biên miễn phí', () => {
  test('giỏ rỗng -> 0', () => expect(calcShipping(0)).toBe(0));
  test('ngay dưới mức miễn phí -> tính phí', () => expect(calcShipping(C.FREE_SHIPPING_THRESHOLD - 1)).toBe(C.SHIPPING_FEE));
  test('đúng mức miễn phí -> 0', () => expect(calcShipping(C.FREE_SHIPPING_THRESHOLD)).toBe(0));
  test('tổng tiền = tạm tính + phí', () => {
    const t = calcTotals([{ unit_price: 100000, quantity: 2 }]);
    expect(t).toEqual({ subtotal: 200000, shipping_fee: C.SHIPPING_FEE, total: 200000 + C.SHIPPING_FEE });
  });
});
