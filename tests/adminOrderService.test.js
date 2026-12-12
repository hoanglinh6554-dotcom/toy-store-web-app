jest.mock('../src/config/db', () => require('./helpers/fakeDb').db);
const fakeDb = require('./helpers/fakeDb');
const { build } = require('./helpers/orderWorld');
const svc = require('../src/services/adminOrderService');

const status = async (p) => { try { await p; return 200; } catch (e) { return e.status || 500; } };
const stock = (id) => fakeDb.state.products[id].stock_quantity;
const ADMIN = 1;

describe('Xác nhận đơn -> trừ kho (FR-A15, NFR-A01)', () => {
  test('đủ hàng: trừ kho, đổi trạng thái, ghi nhật ký', async () => {
    build();
    const r = await svc.changeStatus(ADMIN, 1, 'confirmed');
    expect(r.status).toBe('confirmed');
    expect(stock(1)).toBe(8); expect(stock(2)).toBe(4);
    expect(fakeDb.state.events).toHaveLength(1);
  });
  test('thiếu 1 sản phẩm -> 409 và ROLLBACK toàn bộ (sản phẩm đủ hàng cũng không bị trừ)', async () => {
    build({ products: { 1: { id: 1, name: 'Xếp hình', stock_quantity: 10 }, 2: { id: 2, name: 'Gấu bông', stock_quantity: 0 } } });
    expect(await status(svc.changeStatus(ADMIN, 1, 'confirmed'))).toBe(409);
    expect(stock(1)).toBe(10); expect(stock(2)).toBe(0);
    expect(fakeDb.state.order.status).toBe('pending');
  });
  test('biên: tồn kho đúng bằng số cần -> được, về 0 chứ không âm', async () => {
    build({ products: { 1: { id: 1, name: 'A', stock_quantity: 2 }, 2: { id: 2, name: 'B', stock_quantity: 1 } } });
    await svc.changeStatus(ADMIN, 1, 'confirmed');
    expect(stock(1)).toBe(0); expect(stock(2)).toBe(0);
  });
  test('bấm xác nhận hai lần: lần 2 bị 409, kho chỉ trừ một lần (NFR-A02)', async () => {
    build();
    await svc.changeStatus(ADMIN, 1, 'confirmed');
    expect(await status(svc.changeStatus(ADMIN, 1, 'confirmed'))).toBe(409);
    expect(stock(1)).toBe(8);
  });
  test('hai dòng cùng sản phẩm được gộp khi trừ', async () => {
    build({ items: [{ id: 11, product_id: 1, product_name: 'A', unit_price: 1, quantity: 2 }, { id: 12, product_id: 1, product_name: 'A', unit_price: 1, quantity: 3 }] });
    await svc.changeStatus(ADMIN, 1, 'confirmed');
    expect(stock(1)).toBe(5);
  });
  test('đơn không tồn tại -> 404', async () => { build(); expect(await status(svc.changeStatus(ADMIN, 999, 'confirmed'))).toBe(404); });
});

describe('Hủy đơn (FR-A16, FR-A20)', () => {
  test('hủy đơn pending: không đụng kho', async () => {
    build();
    await svc.changeStatus(ADMIN, 1, 'cancelled', 'Khách đổi ý');
    expect(stock(1)).toBe(10); expect(fakeDb.calls(/UPDATE products/)).toHaveLength(0);
  });
  test('hủy đơn đã xác nhận: hoàn kho đúng số đã trừ', async () => {
    build();
    await svc.changeStatus(ADMIN, 1, 'confirmed');
    await svc.changeStatus(ADMIN, 1, 'cancelled');
    expect(stock(1)).toBe(10); expect(stock(2)).toBe(5);
  });
  test('hủy đơn đang giao cũng hoàn kho', async () => {
    build({ order: { status: 'shipping' } });
    await svc.changeStatus(ADMIN, 1, 'cancelled');
    expect(stock(1)).toBe(12);
  });
  test('hủy đơn chuyển khoản đã paid -> refund_status = required', async () => {
    build({ order: { status: 'confirmed', payment_method: 'bank_transfer', payment_status: 'paid' } });
    await svc.changeStatus(ADMIN, 1, 'cancelled');
    expect(fakeDb.state.order.refund_status).toBe('required');
  });
  test('hủy đơn COD chưa thu tiền -> không cần hoàn tiền', async () => {
    build({ order: { status: 'confirmed' } });
    await svc.changeStatus(ADMIN, 1, 'cancelled');
    expect(fakeDb.state.order.refund_status).toBe('none');
  });
  test('đơn đã hoàn thành / đã hủy không hủy được (409)', async () => {
    build({ order: { status: 'completed' } }); expect(await status(svc.changeStatus(ADMIN, 1, 'cancelled'))).toBe(409);
    build({ order: { status: 'cancelled' } }); expect(await status(svc.changeStatus(ADMIN, 1, 'cancelled'))).toBe(409);
  });
});

describe('Giao hàng / hoàn thành (FR-A14, A17, A18)', () => {
  test('nhảy cóc pending -> shipping bị 409', async () => { build(); expect(await status(svc.changeStatus(ADMIN, 1, 'shipping'))).toBe(409); });
  test('trạng thái lạ -> 400', async () => { build(); expect(await status(svc.changeStatus(ADMIN, 1, 'abc'))).toBe(400); });
  test('chuyển khoản chưa xác nhận tiền: không giao được; xác nhận xong thì giao được', async () => {
    build({ order: { status: 'confirmed', payment_method: 'bank_transfer' } });
    expect(await status(svc.changeStatus(ADMIN, 1, 'shipping'))).toBe(409);
    await svc.confirmPayment(ADMIN, 1);
    expect(await status(svc.changeStatus(ADMIN, 1, 'shipping'))).toBe(200);
  });
  test('COD hoàn thành -> payment_status = paid, có completed_at', async () => {
    build({ order: { status: 'shipping' } });
    await svc.changeStatus(ADMIN, 1, 'completed');
    expect(fakeDb.state.order.payment_status).toBe('paid');
    expect(fakeDb.state.orderUpdates[0].sql).toMatch(/completed_at=SYSUTCDATETIME\(\)/);
  });
  test('toàn bộ luồng COD: pending -> confirmed -> shipping -> completed', async () => {
    build();
    for (const s of ['confirmed', 'shipping', 'completed']) await svc.changeStatus(ADMIN, 1, s);
    expect(fakeDb.state.order.status).toBe('completed'); expect(stock(1)).toBe(8);
  });
});

describe('Xác nhận chuyển khoản (FR-A17)', () => {
  test('đơn COD -> 409', async () => { build(); expect(await status(svc.confirmPayment(ADMIN, 1))).toBe(409); });
  test('đã paid -> 409; đơn đã hủy -> 409', async () => {
    build({ order: { payment_method: 'bank_transfer', payment_status: 'paid' } }); expect(await status(svc.confirmPayment(ADMIN, 1))).toBe(409);
    build({ order: { payment_method: 'bank_transfer', status: 'cancelled' } }); expect(await status(svc.confirmPayment(ADMIN, 1))).toBe(409);
  });
  test('đơn pending chuyển khoản -> xác nhận được', async () => {
    build({ order: { payment_method: 'bank_transfer' } });
    expect((await svc.confirmPayment(ADMIN, 1)).payment_status).toBe('paid');
  });
});

describe('Đổi trả (FR-A19)', () => {
  const D = 86400;
  const done = { status: 'completed' };
  const one = [{ orderItemId: 11, quantity: 1 }];
  test('đơn chưa hoàn thành -> 409', async () => {
    build({ order: { status: 'shipping' } });
    expect(await status(svc.createReturn(ADMIN, 1, { items: one, reason: 'Lỗi' }))).toBe(409);
  });
  test('biên 7 ngày: đúng 7 ngày được, quá 1 giây bị 409', async () => {
    build({ order: done, ageSeconds: 7 * D });
    expect(await status(svc.createReturn(ADMIN, 1, { items: one, reason: 'Lỗi' }))).toBe(200);
    build({ order: done, ageSeconds: 7 * D + 1 });
    expect(await status(svc.createReturn(ADMIN, 1, { items: one, reason: 'Lỗi' }))).toBe(409);
  });
  test('mặc định nhập lại kho và hoàn đúng tiền', async () => {
    build({ order: done });
    const r = await svc.createReturn(ADMIN, 1, { items: one, reason: 'Hộp móp' });
    expect(r.refund_amount).toBe(100000); expect(r.restock).toBe(true); expect(stock(1)).toBe(11);
  });
  test('restock=false -> không đổi kho', async () => {
    build({ order: done });
    await svc.createReturn(ADMIN, 1, { items: one, reason: 'Hàng hỏng', restock: false });
    expect(stock(1)).toBe(10);
  });
  test('thiếu lý do -> 400; restock sai kiểu -> 400', async () => {
    build({ order: done });
    expect(await status(svc.createReturn(ADMIN, 1, { items: one, reason: '  ' }))).toBe(400);
    expect(await status(svc.createReturn(ADMIN, 1, { items: one, reason: 'x', restock: 'yes' }))).toBe(400);
  });
  test('đã trả hết số lượng thì không trả thêm được (409)', async () => {
    build({ order: done, returned: [{ order_item_id: 11, q: 2 }] });
    expect(await status(svc.createReturn(ADMIN, 1, { items: one, reason: 'Lỗi' }))).toBe(409);
  });
  test('lỗi giữa chừng thì rollback: sản phẩm bị xóa khỏi bảng -> 409, không để lại phiếu', async () => {
    build({ order: done, products: { 2: { id: 2, name: 'Gấu bông', stock_quantity: 5 } } });
    expect(await status(svc.createReturn(ADMIN, 1, { items: one, reason: 'Lỗi' }))).toBe(409);
    expect(fakeDb.state.returnsCreated).toHaveLength(0);
  });
});
