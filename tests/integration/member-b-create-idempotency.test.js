const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const request = require('supertest');
const db = require('../../src/config/db');
const { hashPassword } = require('../../src/utils/password');

test('Member B create POSTs are atomic, idempotent and redact conflicts', {
  skip: process.env.TOYSHOP_RUN_MEMBER_B_CREATE_SQL_TEST !== '1',
}, async t => {
  assert.match(process.env.DB_NAME || '', /^ToyShop_Integration_Verify_Create_[a-z0-9_]+$/i);
  t.after(() => db.end());
  const [[target]] = await db.query('SELECT DB_NAME() AS name');
  assert.equal(target.name, process.env.DB_NAME);
  const app = require('../../src/app');
  const suffix = randomUUID().slice(0, 8);
  const username = 'create_' + suffix;
  const password = 'CreateTest9!' + suffix;
  await db.query("INSERT dbo.users(username,full_name,password_hash,role) VALUES(?,?,?,'admin')",
    [username, 'Create test', await hashPassword(password)]);
  const admin = request.agent(app);
  const login = await admin.post('/api/auth/login').send({ username, password, portal: 'admin' }).expect(200);
  const auth = 'Bearer ' + login.body.token;
  const info = t.mock.method(console, 'info', () => {});
  const errors = t.mock.method(console, 'error', () => {});
  const root = '/api/admin/member-b/';
  const api = (kind, key, body) => request(app).post(root + kind)
    .set('Authorization', auth).set('Idempotency-Key', key).send(body);
  const origin = { Host: 'localhost', Origin: process.env.PUBLIC_ORIGIN || 'http://localhost' };
  const phone = '09' + String(parseInt(suffix, 16) % 100000000).padStart(8, '0');
  const customer = { CustomerName: 'Customer ' + suffix, Phone: phone };
  const count = async (sql, args) => {
    const [[row]] = await db.query(sql, args);
    return row.count;
  };
  const clean = response => assert.doesNotMatch(response.text, /UQ__|UNIQUE KEY|dbo\.|RequestError|Stack|duplicate key|confidential-sql/i);

  const page = await admin.get('/admin/operations/customers').expect(200);
  const key = page.text.match(/name="CreateRequestKey" value="([a-f0-9-]+)"/)[1];
  const nextPage = await admin.get('/admin/operations/customers').expect(200);
  assert.ok(!nextPage.text.includes(key));
  const form = (body, formKey = key) => admin.post('/admin/operations/customers').set(origin)
    .type('form').send({ ...body, CreateRequestKey: formKey });
  await form(customer).expect(302).expect('X-Request-ID', /.+/);
  assert.equal(await count('SELECT COUNT(*) AS count FROM dbo.Customers WHERE Phone=?', [phone]), 1);
  await form(customer).expect(302);
  const replay = await api('customers', key.toUpperCase(), { ...customer, CustomerName: ' ' + customer.CustomerName + ' ' }).expect(201);
  const [[stored]] = await db.query('SELECT CustomerID FROM dbo.Customers WHERE Phone=?', [phone]);
  assert.equal(replay.body.id, stored.CustomerID);
  await api('customers', key, { ...customer, CustomerName: 'Changed' }).expect(409);
  const duplicate = await form(customer, randomUUID()).expect(409);
  assert.match(duplicate.text, /Số điện thoại đã được sử dụng/);
  clean(duplicate);
  assert.equal(await count('SELECT COUNT(*) AS count FROM dbo.Customers WHERE Phone=?', [phone]), 1);

  const supplier = { SupplierName: 'Supplier ' + suffix };
  const parallelKey = randomUUID();
  const parallel = await Promise.all(Array.from({ length: 3 }, () => api('suppliers', parallelKey, supplier).expect(201)));
  assert.equal(new Set(parallel.map(r => r.body.id)).size, 1);
  assert.equal(new Set(parallel.map(r => r.headers['x-request-id'])).size, 3);
  assert.equal(await count('SELECT COUNT(*) AS count FROM dbo.Suppliers WHERE SupplierName=?', [supplier.SupplierName]), 1);
  const secondSupplier = await api('suppliers', randomUUID(), supplier).expect(201);
  assert.notEqual(secondSupplier.body.id, parallel[0].body.id);

  const promotion = { Code: suffix.toUpperCase(), DiscountType: 'Fixed', DiscountValue: 100,
    StartDate: '2026-01-01T00:00:00Z', EndDate: '2027-01-01T00:00:00Z' };
  const promotionKey = randomUUID();
  const firstPromotion = await api('promotions', promotionKey, promotion).expect(201);
  const repeatPromotion = await api('promotions', promotionKey, { ...promotion, Code: suffix.toLowerCase(), DiscountValue: '100.00' }).expect(201);
  assert.equal(firstPromotion.body.id, repeatPromotion.body.id);
  const promoConflict = await api('promotions', randomUUID(), promotion).expect(409);
  assert.deepEqual(promoConflict.body, { error: 'Mã khuyến mãi đã tồn tại.' });
  clean(promoConflict);
  const otherPromotion = await api('promotions', randomUUID(), { ...promotion, Code: 'X' + promotion.Code }).expect(201);
  const update = await request(app).patch(root + 'promotions/' + otherPromotion.body.id).set('Authorization', auth)
    .send(promotion).expect(409);
  assert.deepEqual(update.body, promoConflict.body);
  clean(update);

  for (const q of [customer.CustomerName, phone]) {
    const results = await request(app).get(root + 'customers').set('Authorization', auth).query({ q }).expect(200);
    assert.ok(results.body.records.some(row => row.CustomerID === stored.CustomerID));
  }
  const html = await admin.get('/admin/operations/customers').query({ q: phone }).expect(200);
  assert.ok(html.text.includes('value="' + phone + '"'));
  assert.ok(html.text.includes(customer.CustomerName));
  const injected = await request(app).get(root + 'customers').set('Authorization', auth).query({ q: "' OR 1=1 --" }).expect(200);
  assert.deepEqual(injected.body.records, []);

  const rollbackKey = randomUUID();
  const rollbackBody = { SupplierName: 'Rollback ' + suffix };
  const getConnection = db.getConnection;
  const injectedFailure = t.mock.method(db, 'getConnection', async () => {
    const conn = await getConnection();
    const query = conn.query;
    conn.query = (sql, params) => {
      if (/INSERT dbo\.MemberBCreateRequests/i.test(sql)) {
        throw Object.assign(new Error('confidential-sql ' + phone), { number: 50000 });
      }
      return query(sql, params);
    };
    return conn;
  });
  try {
    const failed = await api('suppliers', rollbackKey, rollbackBody).expect(500);
    clean(failed);
    assert.ok(!failed.text.includes(phone));
  } finally {
    injectedFailure.mock.restore();
  }
  assert.equal(await count('SELECT COUNT(*) AS count FROM dbo.Suppliers WHERE SupplierName=?', [rollbackBody.SupplierName]), 0);
  assert.equal(await count('SELECT COUNT(*) AS count FROM dbo.MemberBCreateRequests WHERE RequestKey=CONVERT(uniqueidentifier,?)', [rollbackKey]), 0);
  await api('suppliers', rollbackKey, rollbackBody).expect(201);
  await api('suppliers', 'invalid', supplier).expect(400);

  const logs = [...info.mock.calls, ...errors.mock.calls].map(call => JSON.parse(call.arguments[0]));
  assert.ok(logs.some(entry => entry.event === 'member-b-create' && entry.status === 409));
  assert.ok(logs.some(entry => entry.event === 'member-b-error' && entry.sqlNumber === 50000 && entry.requestId));
  const logged = JSON.stringify(logs);
  assert.doesNotMatch(logged, /authorization|cookie|password|token|payload|confidential-sql|UQ__/i);
  for (const secret of [phone, key, parallelKey, auth, password, customer.CustomerName, supplier.SupplierName]) {
    assert.ok(!logged.includes(secret));
  }
});
