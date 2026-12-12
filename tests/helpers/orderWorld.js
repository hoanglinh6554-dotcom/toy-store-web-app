const fakeDb = require('./fakeDb');
const ok = (n = 1) => [{ affectedRows: n, insertId: 100 }];

function build({ order = {}, items, products, ageSeconds = 0, returned = [] } = {}) {
  const state = {
    order: { id: 1, user_id: 9, status: 'pending', payment_method: 'cod', payment_status: 'unpaid', total: 250000, refund_status: 'none', ...order },
    items: items || [{ id: 11, product_id: 1, product_name: 'Xếp hình', unit_price: 100000, quantity: 2 },
                     { id: 12, product_id: 2, product_name: 'Gấu bông', unit_price: 50000, quantity: 1 }],
    products: products || { 1: { id: 1, name: 'Xếp hình', stock_quantity: 10 }, 2: { id: 2, name: 'Gấu bông', stock_quantity: 5 } },
    ageSeconds, returned, returnsCreated: [], events: [], orderUpdates: [],
  };
  const rules = [
    [/FROM orders WITH \(UPDLOCK, ROWLOCK\) WHERE id=\?/, (s, p, st) => [p[0] === st.order.id ? [{ ...st.order }] : []]],
    [/DATEDIFF\(SECOND, completed_at, SYSUTCDATETIME\(\)\) AS s FROM orders/, (s, p, st) => [[{ s: st.ageSeconds }]]],
    [/FROM order_items WHERE order_id/, (s, p, st) => [st.items]],
    [/FROM order_return_items ri JOIN order_returns r .* GROUP BY/, (s, p, st) => [st.returned]],
    [/FROM products WITH \(UPDLOCK, ROWLOCK\) WHERE id IN/, (s, p, st) => [p[0].map((id) => st.products[id]).filter(Boolean)]],
    [/UPDATE products SET stock_quantity=stock_quantity-\? WHERE id=\? AND stock_quantity>=\?/, (s, p, st) => {
      const pr = st.products[p[1]]; if (!pr || pr.stock_quantity < p[2]) return ok(0);
      pr.stock_quantity -= p[0]; return ok();
    }],
    [/UPDATE products SET stock_quantity=stock_quantity\+\?/, (s, p, st) => { st.products[p[1]].stock_quantity += p[0]; return ok(); }],
    [/^UPDATE orders SET/, (s, p, st) => {
      st.orderUpdates.push({ sql: s, params: p });
      if (/^UPDATE orders SET status=\?/.test(s)) st.order.status = p[0];
      if (/completed_at=SYSUTCDATETIME\(\)/.test(s)) st.order.payment_status = p[2];
      if (/^UPDATE orders SET payment_status='paid'/.test(s)) st.order.payment_status = 'paid';
      if (/refund_status='required'/.test(s)) st.order.refund_status = 'required';
      return ok();
    }],
    [/INSERT INTO order_events/, (s, p, st) => { st.events.push(p); return ok(); }],
    [/INSERT INTO order_returns/, (s, p, st) => { st.returnsCreated.push({ reason: p[2], restock: p[3], refund: p[4] }); return ok(); }],
    [/INSERT INTO order_return_items/, () => ok()],
  ];
  fakeDb.use(rules, state);
  return fakeDb;
}
module.exports = { build };
