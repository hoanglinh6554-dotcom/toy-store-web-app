const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const request = require('supertest');
const db = require('../../src/config/db');
const { hashPassword } = require('../../src/utils/password');

test('M3 receipt POSTs are idempotent across HTML, API, and concurrent requests', {
  skip: process.env.TOYSHOP_RUN_RECEIPT_SQL_TEST !== '1',
}, async t => {
  assert.match(process.env.DB_NAME || '', /^ToyShop_Integration_Verify_Receipt_[a-z0-9_]+$/i);
  t.after(() => db.end());
  const [[target]] = await db.query('SELECT DB_NAME() AS name');
  assert.equal(target.name, process.env.DB_NAME);
  const app = require('../../src/app');
  const suffix = randomUUID().slice(0, 8);
  const username = 'm3_' + suffix;
  const password = 'ReceiptTest9!' + suffix;
  await db.query("INSERT dbo.users (username,full_name,password_hash,role) VALUES (?,? ,?,'admin')",
    [username, 'Receipt Test', await hashPassword(password)]);
  const admin = request.agent(app);
  const login = await admin.post('/api/auth/login').send({ username, password, portal: 'admin' }).expect(200);
  const auth = 'Bearer ' + login.body.token;
  const [[product]] = await db.query("INSERT dbo.products(name,price,stock_quantity) OUTPUT INSERTED.id VALUES(?,100,0)", [suffix]);
  const [[inactive]] = await db.query("INSERT dbo.products(name,price,stock_quantity,is_active) OUTPUT INSERTED.id VALUES(?,100,0,0)", [suffix]);
  const [[supplier]] = await db.query("INSERT dbo.Suppliers(SupplierName) OUTPUT INSERTED.SupplierID VALUES(?)", [suffix]);
  const receipt = { SupplierID: supplier.SupplierID, ProductID: product.id, Quantity: 10, UnitCost: 50000 };
  const api = (key, body = receipt) => request(app).post('/api/admin/member-b/receipts')
    .set('Authorization', auth).set('Idempotency-Key', key).send(body);
  const state = async (count, stock) => {
    const [[row]] = await db.query(`SELECT (SELECT COUNT(*) FROM dbo.PurchaseReceipts WHERE SupplierID=?) AS headers,
      (SELECT COUNT(*) FROM dbo.PurchaseReceiptDetails WHERE ProductID=?) AS details,
      (SELECT COUNT(*) FROM dbo.PurchaseReceiptRequests k JOIN dbo.PurchaseReceipts r
        ON r.PurchaseReceiptID=k.PurchaseReceiptID WHERE r.SupplierID=?) AS keys,
      (SELECT stock_quantity FROM dbo.products WHERE id=?) AS stock`,
      [supplier.SupplierID, product.id, supplier.SupplierID, product.id]);
    assert.deepEqual(row, { headers: count, details: count, keys: count, stock });
  };

  const page = await admin.get('/admin/operations/receipts').expect(200);
  const key = page.text.match(/name="ReceiptRequestKey" value="([a-f0-9-]+)"/)[1];
  const nextPage = await admin.get('/admin/operations/receipts').expect(200);
  assert.ok(!nextPage.text.includes(key));
  const form = () => admin.post('/admin/operations/receipts').set({ Host: 'localhost', Origin: process.env.PUBLIC_ORIGIN || 'http://localhost' })
    .type('form').send({ ...receipt, ReceiptRequestKey: key });
  await form().expect(302).expect('X-Request-ID', /.+/);
  await state(1, 10);
  await form().expect(302);
  const replay = await api(key.toUpperCase(), { ...receipt, Quantity: '10', UnitCost: '50000.00' }).expect(201);
  const [[first]] = await db.query('SELECT PurchaseReceiptID FROM dbo.PurchaseReceipts WHERE SupplierID=?', [supplier.SupplierID]);
  assert.equal(replay.body.receiptId, first.PurchaseReceiptID);
  await state(1, 10);
  await api(key, { ...receipt, Quantity: 11 }).expect(409);
  await state(1, 10);

  const parallelKey = randomUUID();
  const responses = await Promise.all(Array.from({ length: 3 }, () => api(parallelKey).expect(201)));
  assert.equal(new Set(responses.map(r => r.body.receiptId)).size, 1);
  assert.equal(new Set(responses.map(r => r.headers['x-request-id'])).size, 3);
  await state(2, 20);

  const third = await api(randomUUID()).expect(201);
  const fourth = await api(randomUUID()).expect(201);
  assert.notEqual(third.body.receiptId, fourth.body.receiptId);
  await state(4, 40);

  const rollbackKey = randomUUID();
  await api(rollbackKey, { ...receipt, ProductID: [product.id, inactive.id], Quantity: [10, 10], UnitCost: [50000, 50000] }).expect(400);
  await state(4, 40);
  await api(rollbackKey).expect(201);
  await state(5, 50);
  await request(app).post('/api/admin/member-b/receipts').set('Authorization', auth).send(receipt).expect(400);
  await state(5, 50);
});
