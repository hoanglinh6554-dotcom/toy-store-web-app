jest.mock('../src/config/db', () => require('./helpers/fakeDb').db);
const request = require('supertest');
const fakeDb = require('./helpers/fakeDb');
const { hashPassword } = require('../src/utils/password');
const app = require('../src/app');

let HASH;
beforeAll(async () => { HASH = await hashPassword('Khach123'); });

function setupWorld() {
  require('../src/utils/loginGuard').guard.clear();
  const state = {
    users: {
      1: { id: 1, username: 'khach1', full_name: 'Khach 1', role: 'customer', password_hash: HASH, is_active: 1, token_version: 0 },
      2: { id: 2, username: 'khach2', full_name: 'Khach 2', role: 'customer', password_hash: HASH, is_active: 1, token_version: 0 },
    },
    products: {
      1: { id: 1, name: 'Lego 100', price: 120000, stock_quantity: 10, description: 'Toy', is_active: 1 },
      2: { id: 2, name: 'Bear 40cm', price: 180000, stock_quantity: 5, description: 'Soft', is_active: 1 },
    },
    cart: [],
    orders: [],
    orderItems: [],
    orderBenefits: [],
    orderBenefitLines: [],
    nextOrderId: 10,
  };

  fakeDb.use([
    [/FROM users WHERE username=\?/, (s, p, st) => [Object.values(st.users).filter((u) => u.username === p[0])]],
    [/SELECT c.CustomerID, c.LoyaltyPoints FROM dbo.CustomerOnlineLinks/, () => [[]]],
    [/SELECT id, user_id, status, subtotal, shipping_fee FROM dbo.orders WITH/, (s, p, st) => [
      st.orders.filter((order) => order.id === p[0]),
    ]],
    [/SELECT \* FROM dbo.OnlineOrderBenefits/, (s, p, st) => [
      st.orderBenefits.filter((benefits) => benefits.OrderID === p[0]),
    ]],
    [/SELECT id, unit_price, quantity FROM dbo.order_items/, (s, p, st) => [
      st.orderItems.filter((item) => item.order_id === p[0]),
    ]],
    [/INSERT dbo.OnlineOrderBenefits/, (s, p, st) => {
      st.orderBenefits.push({ OrderID: p[0], EarnBase: p[8] });
      return [{ affectedRows: 1 }];
    }],
    [/INSERT dbo.OnlineOrderBenefitLines/, (s, p, st) => {
      st.orderBenefitLines.push({ orderId: p[0], itemId: p[1], paidAmount: p[3] });
      return [{ affectedRows: 1 }];
    }],
    [/SELECT id,name,price,stock_quantity AS stock,description,image_url FROM products WHERE is_active=1 AND id IN/, (s, p, st) => {
      const ids = new Set(p[0]);
      return [Object.values(st.products).filter((pr) => pr.is_active === 1 && ids.has(pr.id)).map((pr) => ({ ...pr, stock: pr.stock_quantity }))];
    }],
    [/SELECT id,name,price,stock_quantity AS stock,description,image_url FROM products WHERE is_active=1 AND name LIKE/, (s, p, st) => {
      const q = String(p[0]).replace(/%/g, '').toLowerCase();
      return [Object.values(st.products).filter((pr) => pr.is_active === 1 && pr.name.toLowerCase().includes(q)).map((pr) => ({ ...pr, stock: pr.stock_quantity }))];
    }],
    [/SELECT id,name,price,stock_quantity AS stock,description,image_url FROM products WHERE id=\? AND is_active=1/, (s, p, st) => {
      const pr = st.products[p[0]];
      return [pr && pr.is_active === 1 ? [{ ...pr, stock: pr.stock_quantity }] : []];
    }],
    [/SELECT c\.product_id AS productId, c\.quantity, p\.name, p\.price, p\.stock_quantity AS stock/, (s, p, st) => {
      const rows = st.cart.filter((c) => c.user_id === p[0]).map((c) => {
        const pr = st.products[c.product_id];
        return { productId: c.product_id, quantity: c.quantity, name: pr.name, price: pr.price, stock: pr.stock_quantity };
      });
      return [rows];
    }],
    [/SELECT product_id AS productId, quantity FROM cart_items(?: WITH \(UPDLOCK, ROWLOCK\))? WHERE user_id=\?/, (s, p, st) => [
      st.cart.filter((c) => c.user_id === p[0]).map((c) => ({ productId: c.product_id, quantity: c.quantity })),
    ]],
    [/SELECT id,stock_quantity AS stock FROM products WHERE id IN \(\?\) AND is_active=1/, (s, p, st) => {
      const ids = new Set(p[0]);
      return [Object.values(st.products).filter((pr) => pr.is_active === 1 && ids.has(pr.id)).map((pr) => ({ id: pr.id, stock: pr.stock_quantity }))];
    }],
    [/MERGE cart_items/, (s, p, st) => {
      const existing = st.cart.find((c) => c.user_id === p[0] && c.product_id === p[1]);
      if (existing) existing.quantity = p[2];
      else st.cart.push({ user_id: p[0], product_id: p[1], quantity: p[2] });
      return [{ affectedRows: 1 }];
    }],
    [/SELECT stock_quantity AS stock FROM products WHERE id=\?/, (s, p, st) => {
      const pr = st.products[p[0]];
      return [pr ? [{ stock: pr.stock_quantity }] : []];
    }],
    [/UPDATE cart_items SET quantity=\? WHERE user_id=\? AND product_id=\?/, (s, p, st) => {
      const item = st.cart.find((c) => c.user_id === p[1] && c.product_id === p[2]);
      if (!item) return [{ affectedRows: 0 }];
      item.quantity = p[0];
      return [{ affectedRows: 1 }];
    }],
    [/DELETE FROM cart_items WHERE user_id=\? AND product_id=\?/, (s, p, st) => {
      st.cart = st.cart.filter((c) => !(c.user_id === p[0] && c.product_id === p[1]));
      return [{ affectedRows: 1 }];
    }],
    [/DELETE FROM cart_items WHERE user_id=\?/, (s, p, st) => {
      st.cart = st.cart.filter((c) => c.user_id !== p[0]);
      return [{ affectedRows: 1 }];
    }],
    [/SELECT id,name,price,stock_quantity AS stock FROM products WHERE id IN \(\?\) AND is_active=1/, (s, p, st) => {
      const ids = new Set(p[0]);
      return [Object.values(st.products).filter((pr) => pr.is_active === 1 && ids.has(pr.id)).map((pr) => ({ id: pr.id, name: pr.name, price: pr.price, stock: pr.stock_quantity }))];
    }],
    [/INSERT INTO orders/, (s, p, st) => {
      const id = st.nextOrderId++;
      st.orders.push({
        id, user_id: p[0], receiver_name: p[1], phone: p[2], province: p[3], district: p[4], ward: p[5], address: p[6],
        payment_method: p[7], payment_status: 'unpaid', status: 'pending', subtotal: p[8], shipping_fee: p[9], total: p[10],
        created_at: '2026-11-26',
      });
      return [{ insertId: id }];
    }],
    [/INSERT INTO order_items/, (s, p, st) => {
      st.orderItems.push({ id: st.orderItems.length + 1, order_id: p[0], product_id: p[1], product_name: p[2], unit_price: p[3], quantity: p[4] });
      return [{ affectedRows: 1 }];
    }],
    [/FROM orders WHERE user_id=\? ORDER BY id DESC/, (s, p, st) => [
      st.orders.filter((o) => o.user_id === p[0]).sort((a, b) => b.id - a.id),
    ]],
    [/FROM orders WHERE id=\? AND user_id=\?/, (s, p, st) => [
      st.orders.filter((o) => o.id === p[0] && o.user_id === p[1]),
    ]],
    [/SELECT order_id,product_name AS name,quantity,unit_price AS price FROM order_items/, (s, p, st) => {
      const ids = new Set(p[0]);
      return [st.orderItems.filter((i) => ids.has(i.order_id)).map((i) => ({ order_id: i.order_id, name: i.product_name, quantity: i.quantity, price: i.unit_price }))];
    }],
  ], state);
}

async function loginAs(username = 'khach1') {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username, password: 'Khach123' });
  return agent;
}

const VALID_SHIPPING = {
  full_name: 'Nguyen Van A', phone: '0912345678',
  province: 'HCM', district: 'Q1', ward: 'Ben Nghe', address: '123 Le Loi',
};

describe('Public product endpoints', () => {
  beforeEach(setupWorld);

  test('GET /api/shop/products searches by q and filters by ids', async () => {
    const r1 = await request(app).get('/api/shop/products?q=lego');
    expect(r1.status).toBe(200);
    expect(r1.body.products).toHaveLength(1);

    const r2 = await request(app).get('/api/shop/products?ids=1,2');
    expect(r2.status).toBe(200);
    expect(r2.body.products).toHaveLength(2);

    const r3 = await request(app).get('/api/shop/products?ids=abc');
    expect(r3.status).toBe(200);
    expect(r3.body.products).toHaveLength(0);
  });

  test('GET /api/shop/products/:id handles valid, missing, and invalid id', async () => {
    expect((await request(app).get('/api/shop/products/1')).status).toBe(200);
    expect((await request(app).get('/api/shop/products/999')).status).toBe(404);
    expect((await request(app).get('/api/shop/products/abc')).status).toBe(400);
  });
});

describe('Cart & Merge endpoints', () => {
  beforeEach(setupWorld);

  test('add, get, update, delete item, and clear cart', async () => {
    const agent = await loginAs();
    expect((await agent.post('/api/shop/cart/items').send({ productId: 1, quantity: 0 })).status).toBe(400);
    expect((await agent.post('/api/shop/cart/items').send({ productId: 1, quantity: 2 })).status).toBe(200);

    const cart = await agent.get('/api/shop/cart');
    expect(cart.status).toBe(200);
    expect(cart.body.subtotal).toBe(240000);

    expect((await agent.put('/api/shop/cart/items/abc').send({ quantity: 2 })).status).toBe(400);
    expect((await agent.put('/api/shop/cart/items/999').send({ quantity: 2 })).status).toBe(404);
    expect((await agent.put('/api/shop/cart/items/1').send({ quantity: 999 })).status).toBe(400);
    expect((await agent.put('/api/shop/cart/items/2').send({ quantity: 1 })).status).toBe(404);
    expect((await agent.put('/api/shop/cart/items/1').send({ quantity: 3 })).status).toBe(200);

    expect((await agent.delete('/api/shop/cart/items/abc')).status).toBe(400);
    expect((await agent.delete('/api/shop/cart/items/1')).status).toBe(200);
    expect((await agent.delete('/api/shop/cart')).status).toBe(200);
  });

  test('POST /api/shop/cart/merge handles valid items, null items, and invalid body', async () => {
    const agent = await loginAs();
    expect((await agent.post('/api/shop/cart/merge').send({ items: 'bad' })).status).toBe(400);

    const res = await agent.post('/api/shop/cart/merge').send({ items: [null, { productId: 1, quantity: 2 }] });
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.notes).toEqual([{ productId: 0, reason: 'invalid' }]);
  });
});

describe('Quote, Create Order, and My Orders', () => {
  beforeEach(setupWorld);

  test('quote and createOrder (COD from cart clears cart; bank_transfer buyNow keeps cart)', async () => {
    const agent = await loginAs();
    await agent.post('/api/shop/cart/items').send({ productId: 1, quantity: 2 });

    const q = await agent.post('/api/shop/quote').send({});
    expect(q.status).toBe(200);
    expect(q.body.total).toBe(270000);

    const o1 = await agent.post('/api/shop/orders').send({ shipping: VALID_SHIPPING, paymentMethod: 'cod' });
    expect(o1.status).toBe(201);
    expect(o1.body.payment.type).toBe('cod');
    expect(fakeDb.state.cart).toHaveLength(0);
    expect(fakeDb.state.orderBenefits).toContainEqual({ OrderID: o1.body.orderId, EarnBase: 240000 });
    expect(fakeDb.state.orderBenefitLines).toContainEqual({ orderId: o1.body.orderId, itemId: 1, paidAmount: 240000 });

    const o2 = await agent.post('/api/shop/orders').send({
      shipping: VALID_SHIPPING, paymentMethod: 'bank_transfer', items: [{ productId: 2, quantity: 1 }],
    });
    expect(o2.status).toBe(201);
    expect(o2.body.payment.type).toBe('bank_transfer');
  });

  test('createOrder validation errors: empty cart, bad shipping, bad payment, insufficient stock', async () => {
    const agent = await loginAs();
    expect((await agent.post('/api/shop/orders').send({ shipping: {}, paymentMethod: 'cod' })).status).toBe(400);
    expect((await agent.post('/api/shop/orders').send({ shipping: VALID_SHIPPING, paymentMethod: 'crypto' })).status).toBe(400);
    expect((await agent.post('/api/shop/orders').send({ shipping: VALID_SHIPPING, paymentMethod: 'cod' })).status).toBe(400);
    expect((await agent.post('/api/shop/orders').send({
      shipping: VALID_SHIPPING, paymentMethod: 'cod', items: [{ productId: 2, quantity: 99 }],
    })).status).toBe(409);
  });

  test('listOrders and getOrder enforce ownership (IDOR -> 404) and id validation (400)', async () => {
    const agent1 = await loginAs('khach1');
    const created = await agent1.post('/api/shop/orders').send({
      shipping: VALID_SHIPPING, paymentMethod: 'cod', items: [{ productId: 1, quantity: 1 }],
    });
    const orderId = created.body.orderId;

    const list = await agent1.get('/api/shop/my-orders');
    expect(list.status).toBe(200);
    expect(list.body.orders).toHaveLength(1);

    expect((await agent1.get(`/api/shop/my-orders/${orderId}`)).status).toBe(200);
    expect((await agent1.get('/api/shop/my-orders/abc')).status).toBe(400);

    const agent2 = await loginAs('khach2');
    expect((await agent2.get(`/api/shop/my-orders/${orderId}`)).status).toBe(404);
  });
});
