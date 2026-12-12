const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const db = require('../../src/config/db');
const jwt = require('../../src/utils/jwt');
const app = require('../../src/app');

const admin = { id: 8, username: 'admin', full_name: 'Admin', role: 'admin', is_active: true, token_version: 0, revoked: 0 };
const token = jwt.sign({ sub: admin.id, role: admin.role, tv: 0 }, 3600);
const cookie = 'toyshop_admin=' + token;

test('admin pages require sign-in and the operations API requires a Bearer token', async (t) => {
  t.mock.method(db, 'query', async (sql) => {
    assert.match(sql, /revoked_tokens/);
    return /^SELECT/.test(sql) ? [[admin]] : [[]];
  });
  await request(app).get('/admin').expect(302).expect('Location', '/admin/orders.html');
  await request(app).get('/products').expect(302).expect('Location', '/admin/login.html');
  await request(app).get('/admin/products').expect(302).expect('Location', '/admin/login.html');
  await request(app).get('/admin/operations').expect(302).expect('Location', '/admin/login.html');
  await request(app).get('/api/admin/operations/inventory').set('Cookie', cookie).expect(401);
  await request(app).post('/admin/operations/suppliers').set('Cookie', cookie)
    .set('Origin', 'https://outside.example').type('form').send({ SupplierName: 'Blocked' }).expect(403);
  const response = await request(app).get('/admin/operations').set('Cookie', cookie).expect(200);
  assert.match(response.text, /src="\/admin\/admin\.js"/);
  assert.match(response.text, /href="\/admin\/operations\/receipts"/);
  await request(app).get('/member-b').set('Cookie', cookie).expect(200);
  await request(app).get('/admin/member-b').set('Cookie', cookie).expect(200);
  await request(app).get('/api/admin/member-b/inventory').set('Cookie', cookie).expect(401);
  await request(app).post('/api/auth/admin/logout').set('Cookie', cookie)
    .set('Origin', 'https://outside.example').expect(403);
  await request(app).post('/api/auth/admin/logout').set('Cookie', cookie)
    .set('Host', 'localhost').set('Origin', process.env.PUBLIC_ORIGIN || 'http://localhost')
    .expect(200).expect((res) => assert.match(res.headers['set-cookie'][0], /^toyshop_admin=;/));
});

test('catalog pages and inventory use the same database', async (t) => {
  const statements = [];
  const suppliers = [];
  t.mock.method(db, 'query', async (sql) => {
    if (/revoked_tokens/.test(sql)) return [[admin]];
    statements.push(sql);
    if (/SELECT SupplierID,SupplierName FROM dbo.Suppliers/.test(sql)) return [suppliers];
    if (/SELECT \* FROM dbo.Promotions/.test(sql)) {
      return [[{ PromotionID: 1, Code: 'TOY50', DiscountType: 'Fixed', DiscountValue: 50000, IsActive: true }]];
    }
    return [[{ ProductID: 2, ProductName: 'Xếp hình', StockQuantity: 3 }]];
  });
  t.mock.method(db, 'getPool', async () => ({
    request: () => ({
      input() { return this; },
      async query(sql) {
        statements.push(sql);
        const isProductList = /FROM member_a.Products.*JOIN member_a.Categories.*JOIN member_a.Brands/s.test(sql);
        return { recordset: isProductList ? [{ ProductID: 2, ProductName: 'Xếp hình', StockQuantity: 3 }] : [] };
      },
    }),
  }));
  const products = await request(app).get('/admin/products').set('Cookie', cookie).expect(200);
  assert.match(products.text, /src="\/admin\/admin\.js"/);
  assert.match(products.text, /action="\/admin\/products"/);
  assert.match(products.text, /href="\/admin\/products\/2\/edit"/);
  const form = await request(app).get('/admin/products/new').set('Cookie', cookie).expect(200);
  assert.match(form.text, /action="\/admin\/products"/);
  const reports = await request(app).get('/admin/reports').set('Cookie', cookie).expect(200);
  assert.match(reports.text, /href="\/admin\/reports\/revenue\.csv\?/);
  const receipts = await request(app).get('/admin/operations/receipts').set('Cookie', cookie).expect(200);
  assert.match(receipts.text, /action="\/admin\/operations\/receipts"/);
  assert.match(receipts.text, /Quản lý kho và khách hàng/);
  assert.match(receipts.text, /Chưa có nhà cung cấp đang hoạt động/);
  assert.match(receipts.text, /id="receive-stock" disabled/);
  suppliers.push({ SupplierID: 1, SupplierName: 'Nhà cung cấp mẫu' });
  const readyReceipt = await request(app).get('/admin/operations/receipts').set('Cookie', cookie).expect(200);
  assert.match(readyReceipt.text, /<option value="1">Nhà cung cấp mẫu<\/option>/);
  assert.doesNotMatch(readyReceipt.text, /id="receive-stock" disabled/);
  const customers = await request(app).get('/admin/operations/customers').set('Cookie', cookie).expect(200);
  assert.match(customers.text, /action="\/admin\/operations\/customers"/);
  assert.match(customers.text, /Tìm theo tên hoặc số điện thoại/);
  const supplierPage = await request(app).get('/admin/operations/suppliers').set('Cookie', cookie).expect(200);
  assert.match(supplierPage.text, /Tên nhà cung cấp/);
  const promotions = await request(app).get('/admin/operations/promotions').set('Cookie', cookie).expect(200);
  assert.match(promotions.text, /<option value="Fixed" selected>Giảm số tiền cố định<\/option>/);
  const inventory = await request(app).get('/admin/operations/inventory').set('Cookie', cookie).expect(200);
  assert.match(inventory.text, /Ngưỡng tồn kho/);
  const invalidThreshold = await request(app).get('/admin/operations/inventory?threshold=abc').set('Cookie', cookie).expect(400);
  assert.match(invalidThreshold.text, /Vui lòng nhập số nguyên hợp lệ/);
  assert.ok(statements.some((sql) => /FROM member_a.Products.*JOIN member_a.Categories.*JOIN member_a.Brands/s.test(sql)));
  const response = await request(app).get('/api/admin/operations/inventory').set('Authorization', 'Bearer ' + token).expect(200);
  assert.equal(response.body.rows[0].StockQuantity, 3);
  assert.ok(statements.some((sql) => /FROM dbo.products/.test(sql)));
});

