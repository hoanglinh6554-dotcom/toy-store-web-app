const fs = require('node:fs/promises');
const path = require('node:path');
const db = require('../src/config/db');

function batches(script) {
  return script.split(/^\s*GO\s*$/gim).map((batch) => batch.trim()).filter(Boolean);
}

async function init() {
  const name = process.env.DB_NAME || 'ChildrenToyShop';
  if (!/^[a-z_][a-z0-9_]{0,127}$/i.test(name)) throw new Error('DB_NAME không hợp lệ');
  const sql = db.getSqlModule();
  const master = await new sql.ConnectionPool(db.buildConfig('master')).connect();
  try {
    await master.request().query(`IF DB_ID(N'${name}') IS NULL CREATE DATABASE [${name}];`);
  } finally {
    await master.close();
  }
  const root = path.resolve(__dirname, '..');
  const baseline = batches(await fs.readFile(path.join(root, 'database/schema_sqlserver.sql'), 'utf8')).slice(2);
  const pool = await db.getPool();
  const { recordset: [existing] } = await pool.request().query(`
    SELECT CASE WHEN OBJECT_ID(N'dbo.products', N'U') IS NOT NULL AND COL_LENGTH(N'dbo.products', N'id') IS NULL
      OR OBJECT_ID(N'dbo.orders', N'U') IS NOT NULL AND COL_LENGTH(N'dbo.orders', N'user_id') IS NULL
      THEN 1 ELSE 0 END AS incompatible
  `);
  if (existing.incompatible) throw new Error('Schema hiện có không tương thích. Chọn DB_NAME riêng cho bản tích hợp.');
  for (const batch of baseline) await pool.request().batch(batch);
  for (const file of ['database/05_inventory_and_loyalty.sql', 'database/06_receipt_idempotency.sql', 'database/07_operations_idempotency.sql', 'database/catalog_and_report_views.sql']) {
    for (const batch of batches(await fs.readFile(path.join(root, file), 'utf8'))) await pool.request().batch(batch);
  }
  console.log(`Đã chuẩn bị schema tích hợp cho ${name}.`);
}

init().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.end());

