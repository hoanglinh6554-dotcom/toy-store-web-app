const db = require('../config/db');
async function runTransaction(fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
async function withTx(fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runTransaction(fn);
    } catch (error) {
      if (Number(error.number) !== 1205 || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 30));
    }
  }
}

module.exports = { withTx };
