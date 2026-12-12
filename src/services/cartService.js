const db = require('../config/db');
const C = require('../config/constants');

function mergeCartLines(existing, incoming, stockMap) {
  const map = new Map(existing.map((l) => [l.productId, l.quantity]));
  const notes = [];
  for (const it of incoming) {
    const id = Number(it && it.productId);
    const q = Math.floor(Number(it && it.quantity));
    if (!Number.isInteger(id) || !(q > 0) || !stockMap.has(id)) { notes.push({ productId: id, reason: 'invalid' }); continue; }
    if (!map.has(id) && map.size >= C.MAX_CART_LINES) { notes.push({ productId: id, reason: 'cart_full' }); continue; }
    const cap = Math.min(C.MAX_QTY_PER_LINE, stockMap.get(id));
    const want = (map.get(id) || 0) + q;
    const final = Math.min(want, cap);
    if (final < want) notes.push({ productId: id, reason: 'capped', quantity: final });
    if (final > 0) map.set(id, final);
  }
  return { lines: [...map].map(([productId, quantity]) => ({ productId, quantity })), notes };
}

async function getCart(userId) {
  const [items] = await db.query(
    `SELECT c.product_id AS productId, c.quantity, p.name, p.price, p.stock_quantity AS stock
       FROM cart_items c JOIN products p ON p.id=c.product_id
      WHERE c.user_id=? ORDER BY c.added_at`, [userId]);
  const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
  return { items, subtotal };
}

async function addOrMerge(userId, incoming) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [existing] = await conn.query('SELECT product_id AS productId, quantity FROM cart_items WITH (UPDLOCK, ROWLOCK) WHERE user_id=?', [userId]);
    const ids = [...new Set([...existing.map((l) => l.productId), ...incoming.map((i) => Number(i && i.productId)).filter(Number.isInteger)])];
    let stockMap = new Map();
    if (ids.length) {
      const [rows] = await conn.query('SELECT id,stock_quantity AS stock FROM products WHERE id IN (?) AND is_active=1', [ids]);
      stockMap = new Map(rows.map((r) => [r.id, r.stock]));
    }
    const { lines, notes } = mergeCartLines(existing, incoming, stockMap);
    for (const l of lines) {
      await conn.query(
        `MERGE cart_items AS t
         USING (SELECT ? AS user_id, ? AS product_id, ? AS quantity) AS s
           ON t.user_id = s.user_id AND t.product_id = s.product_id
         WHEN MATCHED THEN UPDATE SET quantity = s.quantity
         WHEN NOT MATCHED THEN INSERT (user_id, product_id, quantity) VALUES (s.user_id, s.product_id, s.quantity);`,
        [userId, l.productId, l.quantity]);
    }
    await conn.commit();
    return notes;
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
module.exports = { mergeCartLines, getCart, addOrMerge };
