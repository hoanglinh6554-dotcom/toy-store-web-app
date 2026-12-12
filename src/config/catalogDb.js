const db = require('./db');
const { httpErr } = require('../utils/httpError');

const viewNames = /\b(FROM|JOIN|UPDATE|INTO)\s+(Products|Categories|Brands|Orders|OrderDetails)\b/gi;

async function getPool() {
  const pool = await db.getPool();
  return {
    request() {
      const request = pool.request();
      // Only A's static model SQL is routed through the compatibility views.
      return {
        input(name, type, value) {
          if (name === 'price' && (!Number.isInteger(value) || value > 2147483647)) {
            throw httpErr(400, 'Giá sản phẩm phải là số nguyên VND trong giới hạn SQL Server.');
          }
          request.input(name, type, value);
          return this;
        },
        query(statement) {
          return request.query(statement.replace(viewNames, '$1 member_a.$2'));
        },
      };
    },
  };
}

module.exports = { getPool, sql: db.getSqlModule() };

