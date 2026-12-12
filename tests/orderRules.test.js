const R = require('../src/services/orderRules');
const C = require('../src/config/constants');

describe('Luồng trạng thái đơn (FR-A14) - bảng quyết định', () => {
  const ok = [['pending', 'confirmed'], ['confirmed', 'shipping'], ['shipping', 'completed'],
    ['pending', 'cancelled'], ['confirmed', 'cancelled'], ['shipping', 'cancelled']];
  const bad = [['pending', 'shipping'], ['pending', 'completed'], ['confirmed', 'completed'], ['confirmed', 'pending'],
    ['shipping', 'confirmed'], ['completed', 'cancelled'], ['completed', 'shipping'], ['cancelled', 'pending'], ['cancelled', 'confirmed'],
    ['pending', 'pending'], ['pending', 'abc']];
  test.each(ok)('%s -> %s hợp lệ', (a, b) => expect(R.canTransition(a, b)).toBe(true));
  test.each(bad)('%s -> %s bị chặn', (a, b) => expect(R.canTransition(a, b)).toBe(false));
});

describe('Ảnh hưởng kho (FR-A15, FR-A16)', () => {
  test('xác nhận -> trừ kho', () => expect(R.stockEffect('pending', 'confirmed')).toBe('deduct'));
  test('hủy đơn đã xác nhận / đang giao -> hoàn kho', () => {
    expect(R.stockEffect('confirmed', 'cancelled')).toBe('restore');
    expect(R.stockEffect('shipping', 'cancelled')).toBe('restore');
  });
  test('hủy đơn pending -> không đụng kho', () => expect(R.stockEffect('pending', 'cancelled')).toBe('none'));
  test('giao / hoàn thành -> không đổi kho', () => {
    expect(R.stockEffect('confirmed', 'shipping')).toBe('none');
    expect(R.stockEffect('shipping', 'completed')).toBe('none');
  });
});

describe('Thanh toán (FR-A17, A18, A20)', () => {
  test('chuyển khoản chưa paid -> không được giao (409)', () => {
    expect(() => R.assertCanShip({ payment_method: 'bank_transfer', payment_status: 'unpaid' })).toThrow(/chưa được xác nhận/);
    try { R.assertCanShip({ payment_method: 'bank_transfer', payment_status: 'unpaid' }); } catch (e) { expect(e.status).toBe(409); }
  });
  test('chuyển khoản đã paid, hoặc COD -> giao được', () => {
    expect(() => R.assertCanShip({ payment_method: 'bank_transfer', payment_status: 'paid' })).not.toThrow();
    expect(() => R.assertCanShip({ payment_method: 'cod', payment_status: 'unpaid' })).not.toThrow();
  });
  test('COD hoàn thành -> paid; chuyển khoản giữ nguyên', () => {
    expect(R.paymentAfterComplete({ payment_method: 'cod', payment_status: 'unpaid' })).toBe('paid');
    expect(R.paymentAfterComplete({ payment_method: 'bank_transfer', payment_status: 'paid' })).toBe('paid');
  });
  test('hủy đơn đã paid -> cần hoàn tiền', () => {
    expect(R.needsRefundOnCancel({ payment_status: 'paid' })).toBe(true);
    expect(R.needsRefundOnCancel({ payment_status: 'unpaid' })).toBe(false);
  });
});

describe('Hạn đổi trả 7 ngày (FR-A19) - phân tích giá trị biên', () => {
  const D = 86400;
  test.each([[0, true], [7 * D - 1, true], [7 * D, true], [7 * D + 1, false], [8 * D, false], [-1, false], [NaN, false]])(
    'tuổi %p giây -> %p', (s, want) => expect(R.isWithinReturnWindow(s)).toBe(want));
  test('hằng số hạn là 7 ngày', () => expect(C.RETURN_WINDOW_DAYS).toBe(7));
});

describe('planReturn (FR-A19)', () => {
  const items = [{ id: 11, product_id: 1, product_name: 'Xếp hình', unit_price: 100000, quantity: 2 }];
  const plan = (req, done = new Map(), refund) => R.planReturn(items, done, req, refund);
  test('tính tiền hoàn = đơn giá x số lượng', () => expect(plan([{ orderItemId: 11, quantity: 1 }]).refund).toBe(100000));
  test('trả quá số đã mua -> 409', () => { expect(() => plan([{ orderItemId: 11, quantity: 3 }])).toThrow(/tối đa 2/); });
  test('tính cả số lượng đã trả trước đó', () => {
    expect(() => plan([{ orderItemId: 11, quantity: 2 }], new Map([[11, 1]]))).toThrow(/tối đa 1/);
    expect(plan([{ orderItemId: 11, quantity: 1 }], new Map([[11, 1]])).lines).toHaveLength(1);
  });
  test('dòng không thuộc đơn / số lượng 0 / trùng dòng / rỗng -> 400', () => {
    for (const bad of [[{ orderItemId: 99, quantity: 1 }], [{ orderItemId: 11, quantity: 0 }], [{ orderItemId: 11, quantity: 1.5 }],
      [{ orderItemId: 11, quantity: 1 }, { orderItemId: 11, quantity: 1 }], []]) {
      let st; try { plan(bad); } catch (e) { st = e.status; }
      expect(st).toBe(400);
    }
  });
  test('số tiền hoàn tùy chỉnh: biên 0..tối đa', () => {
    expect(plan([{ orderItemId: 11, quantity: 2 }], new Map(), 0).refund).toBe(0);
    expect(plan([{ orderItemId: 11, quantity: 2 }], new Map(), 200000).refund).toBe(200000);
    expect(() => plan([{ orderItemId: 11, quantity: 2 }], new Map(), 200001)).toThrow(/từ 0 đến 200000/);
    expect(() => plan([{ orderItemId: 11, quantity: 2 }], new Map(), -1)).toThrow();
  });
});

test('sumByProduct gộp dòng trùng sản phẩm và sắp theo id', () => {
  expect(R.sumByProduct([{ product_id: 3, quantity: 1 }, { product_id: 2, quantity: 2 }, { product_id: 3, quantity: 4 }]))
    .toEqual([{ product_id: 2, quantity: 2 }, { product_id: 3, quantity: 5 }]);
});
