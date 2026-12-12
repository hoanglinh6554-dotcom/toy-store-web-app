const { mergeCartLines } = require('../src/services/cartService');
const stock = (o) => new Map(Object.entries(o).map(([k, v]) => [Number(k), v]));

describe('Gộp giỏ (FR-C09)', () => {
  test('cộng dồn số lượng', () => {
    const r = mergeCartLines([{ productId: 1, quantity: 2 }], [{ productId: 1, quantity: 3 }, { productId: 2, quantity: 1 }], stock({ 1: 50, 2: 5 }));
    expect(r.lines).toEqual([{ productId: 1, quantity: 5 }, { productId: 2, quantity: 1 }]);
  });
  test('kiểm tra lại tồn kho khi gộp', () => {
    const r = mergeCartLines([{ productId: 1, quantity: 4 }], [{ productId: 1, quantity: 3 }], stock({ 1: 5 }));
    expect(r.lines[0].quantity).toBe(5);
    expect(r.notes[0].reason).toBe('capped');
  });
  test('biên 99 sản phẩm/dòng', () => {
    expect(mergeCartLines([], [{ productId: 1, quantity: 99 }], stock({ 1: 500 })).lines[0].quantity).toBe(99);
    expect(mergeCartLines([{ productId: 1, quantity: 99 }], [{ productId: 1, quantity: 1 }], stock({ 1: 500 })).lines[0].quantity).toBe(99);
  });
  test('biên 50 dòng', () => {
    const ids = Array.from({ length: 51 }, (_, i) => i + 1);
    const r = mergeCartLines([], ids.map((productId) => ({ productId, quantity: 1 })), new Map(ids.map((i) => [i, 10])));
    expect(r.lines).toHaveLength(50);
    expect(r.notes).toEqual([{ productId: 51, reason: 'cart_full' }]);
  });
  test('sản phẩm hết hàng / không tồn tại bị bỏ', () => {
    const r = mergeCartLines([], [{ productId: 1, quantity: 1 }, { productId: 9, quantity: 1 }], stock({ 1: 0 }));
    expect(r.lines).toEqual([]);
  });
});
