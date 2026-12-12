const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { unlink } = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const request = require('supertest');
const db = require('../../src/config/db');
const { hashPassword } = require('../../src/utils/password');

const enabled = process.env.TOYSHOP_RUN_SQL_TEST === '1';

test('live SQL: catalog, stock receipts, checkout, returns and reports share one database', { skip: !enabled }, async (t) => {
  assert.match(process.env.DB_NAME || '', /^ToyShop_Integration_Verify_[a-z0-9_]+$/i);
  t.after(() => db.end());
  const [[target]] = await db.query('SELECT DB_NAME() AS db_name');
  assert.equal(target.db_name, process.env.DB_NAME);

  const app = require('../../src/app');
  const suffix = randomBytes(5).toString('hex');
  const staff = 'a_' + suffix;
  const buyer = 'c_' + suffix;
  const password = 'ShopTester1234';
  await db.query("INSERT dbo.users (username,full_name,password_hash,role) VALUES (?,?,?,'admin')",
    [staff, 'Test Admin', await hashPassword(password)]);

  const admin = request.agent(app);
  const login = await admin.post('/api/auth/login').send({ username: staff, password, portal: 'admin' }).expect(200);
  assert.match(login.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const bearer = { Authorization: 'Bearer ' + login.body.token };
  const origin = { Host: 'localhost', Origin: 'http://localhost' };
  const categoryName = 'Category ' + suffix;
  const brandName = 'Brand ' + suffix;
  const productName = 'Integration Product ' + suffix;
  await admin.post('/admin/categories/categories').set(origin).type('form').send({ name: categoryName }).expect(302);
  await admin.post('/admin/categories/brands').set(origin).type('form').send({ name: brandName }).expect(302);
  const [[category]] = await db.query('SELECT id FROM dbo.categories WHERE name=?', [categoryName]);
  const [[brand]] = await db.query('SELECT id FROM dbo.brands WHERE name=?', [brandName]);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ipT0AAAAASUVORK5CYII=', 'base64');
  await admin.post('/admin/products').set(origin)
    .field('productName', productName).field('categoryId', category.id).field('brandId', brand.id)
    .field('suitableAge', '6–8').field('price', 100000).field('stockQuantity', 2).attach('image', image, 'fixture.png').expect(302);

  const categories = await request(app).get('/api/shop/categories').expect(200);
  assert.ok(categories.body.categories.some((entry) => entry.id === category.id));
  const storefront = await request(app).get('/api/shop/products')
    .query({ q: productName, categoryId: category.id, age: '6–8', minPrice: 95000, maxPrice: 105000 }).expect(200);
  assert.equal(storefront.body.products.length, 1);
  const product = storefront.body.products[0];
  assert.match(product.image, /^\/uploads\/[0-9a-f-]+\.png$/i);
  t.after(() => unlink(path.join(__dirname, '../..', product.image)));
  await request(app).get(product.image).expect(200).expect('Content-Type', /image\/png/);
  assert.equal(product.stock, 2);
  const filtered = await request(app).get('/api/shop/products').query({ q: productName, maxPrice: 99999 }).expect(200);
  assert.equal(filtered.body.products.length, 0);

  const supplierName = 'Supplier ' + suffix;
  await admin.post('/api/admin/operations/suppliers').set(bearer).set('Idempotency-Key', randomUUID()).send({ SupplierName: supplierName }).expect(201);
  const suppliers = await admin.get('/api/admin/operations/suppliers').set(bearer).query({ q: supplierName }).expect(200);
  const supplier = suppliers.body.records[0];
  await admin.post('/api/admin/operations/receipts').set(bearer).set('Idempotency-Key', randomUUID())
    .send({ SupplierID: supplier.SupplierID, ProductID: product.id, Quantity: 5, UnitCost: 50000 }).expect(201);
  const stock = async () => (await request(app).get('/api/shop/products/' + product.id).expect(200)).body.product.stock;
  assert.equal(await stock(), 7);
  await admin.get('/admin/operations/receipts').expect(200).expect((res) => assert.ok(res.text.includes(productName)));

  const customer = request.agent(app);
  const registered = await customer.post('/api/auth/register').send({ username: buyer, full_name: 'Buyer', password }).expect(201);
  const profileName = 'Customer ' + suffix;
  const phone = '09' + String(parseInt(suffix, 16)).slice(-8).padStart(8, '0');
  await admin.post('/api/admin/operations/customers').set(bearer).set('Idempotency-Key', randomUUID()).send({ CustomerName: profileName, Phone: phone }).expect(201);
  const profiles = await admin.get('/api/admin/operations/customers').set(bearer).query({ q: profileName }).expect(200);
  const profile = profiles.body.records[0];
  const points = async () => {
    const [[row]] = await db.query('SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [profile.CustomerID]);
    return row.LoyaltyPoints;
  };
  await admin.post('/api/admin/operations/customers/' + profile.CustomerID + '/link').set(bearer)
    .send({ UserID: registered.body.user.id }).expect(200);
  const code = 'TEST' + suffix.toUpperCase();
  await admin.post('/api/admin/operations/promotions').set(bearer).set('Idempotency-Key', randomUUID()).send({
    Code: code, DiscountType: 'Fixed', DiscountValue: 20000,
    StartDate: new Date(Date.now() - 3600000).toISOString(),
    EndDate: new Date(Date.now() + 3600000).toISOString(),
  }).expect(201);

  const shipping = { full_name: 'Buyer', phone, province: 'Hà Nội', district: 'Ba Đình', ward: 'Kim Mã', address: '12 Kim Mã' };
  const items = [{ productId: product.id, quantity: 2 }];
  const quote = await customer.post('/api/shop/quote').send({ items, promotionCode: code }).expect(200);
  assert.equal(quote.body.total, 210000);
  assert.equal(quote.body.benefits.promotionDiscount, 20000);
  const created = await customer.post('/api/shop/orders').send({ shipping, paymentMethod: 'cod', items, promotionCode: code }).expect(201);
  assert.equal(created.body.total, quote.body.total);
  assert.equal(await stock(), 7);
  const orderUrl = '/api/admin/orders/' + created.body.orderId;
  for (const status of ['confirmed', 'shipping', 'completed']) {
    await admin.patch(orderUrl + '/status').set(bearer).send({ status }).expect(200);
  }
  assert.equal(await stock(), 5);
  assert.equal(await points(), 18);

  const detail = await admin.get(orderUrl).set(bearer).expect(200);
  const returned = await admin.post(orderUrl + '/returns').set(bearer)
    .send({ items: [{ orderItemId: detail.body.items[0].id, quantity: 1 }], reason: 'Integration test' }).expect(201);
  assert.equal(returned.body.refund_amount, 90000);
  assert.equal(await stock(), 6);
  assert.equal(await points(), 9);
  const [[netRevenue]] = await db.query('SELECT TotalAmount FROM member_a.Orders WHERE OrderID=?', [created.body.orderId]);
  assert.equal(Number(netRevenue.TotalAmount), 120000);
  await admin.get('/admin/reports').expect(200);
  await admin.get('/admin/reports/revenue.csv').expect(200).expect('Content-Type', /text\/csv/);

  const transferred = await customer.post('/api/shop/orders').send({
    shipping, paymentMethod: 'bank_transfer', items: [{ productId: product.id, quantity: 1 }], redeemPoints: 5,
  }).expect(201);
  assert.equal(transferred.body.payment.amount, 125000);
  assert.equal(await points(), 4);
  const transferredUrl = '/api/admin/orders/' + transferred.body.orderId;
  await admin.patch(transferredUrl + '/status').set(bearer).send({ status: 'confirmed' }).expect(200);
  await admin.patch(transferredUrl + '/confirm-payment').set(bearer).expect(200);
  await admin.patch(transferredUrl + '/status').set(bearer).send({ status: 'cancelled' }).expect(200);
  assert.equal(await stock(), 6);
  assert.equal(await points(), 9);

  const after = await admin.get(transferredUrl).set(bearer).expect(200);
  assert.equal(after.body.order.refund_status, 'required');
  await admin.post('/api/auth/logout').set(bearer).expect(200);
  await admin.get('/admin/products').expect(302).expect('Location', '/admin/login.html');
});

