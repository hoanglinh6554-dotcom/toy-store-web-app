jest.mock('../src/config/db', () => ({ query: jest.fn(), getConnection: jest.fn(), getSqlModule: () => ({}) }));
const request = require('supertest');
const db = require('../src/config/db');
const app = require('../src/app');

test('chưa đăng nhập gọi giỏ hàng -> 401', async () => {
  expect((await request(app).get('/api/shop/cart')).status).toBe(401);
});

test('đăng ký dữ liệu sai -> 400 (không chạm DB)', async () => {
  expect((await request(app).post('/api/auth/register').send({ full_name: 'A', username: 'x', password: '1' })).status).toBe(400);
});
