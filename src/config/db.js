require('dotenv').config();

function prepareQuery(sqlText, params = []) {
  // Use a prefix distinct from the Windows ODBC driver's internal pN parameters.
  let idx = 0;
  const bindings = [];
  const text = String(sqlText).replace(/\?/g, () => {
    const val = params[idx];
    const pIdx = idx++;
    if (Array.isArray(val)) {
      if (val.length === 0) return 'NULL';
      return val.map((item, j) => {
        const name = `shop_param_${pIdx}_${j}`;
        bindings.push({ name, value: item === undefined ? null : item });
        return `@${name}`;
      }).join(',');
    }
    const name = `shop_param_${pIdx}`;
    bindings.push({ name, value: val === undefined ? null : val });
    return `@${name}`;
  });
  return { text, bindings };
}

function isTrustedAuth() {
  return String(process.env.DB_TRUSTED_CONNECTION || 'false').toLowerCase() === 'true';
}

function getSqlModule() {
  return isTrustedAuth() ? require('mssql/msnodesqlv8') : require('mssql');
}

function buildConfig(database = process.env.DB_NAME || 'ChildrenToyShop') {
  const trusted = isTrustedAuth();
  const serverRaw = process.env.DB_SERVER || (trusted ? '.\\SQLEXPRESS' : 'localhost');
  const poolOpts = { max: 10, min: 0, idleTimeoutMillis: 30000 };

  if (trusted) {
    const driver = process.env.DB_ODBC_DRIVER || 'ODBC Driver 17 for SQL Server';
    return {
      connectionString: `Driver={${driver}};Server=${serverRaw};Database=${database};Trusted_Connection=yes;TrustServerCertificate=yes;`,
      pool: poolOpts,
    };
  }

  const [host, instanceName] = serverRaw.split('\\');
  const cfg = {
    user: process.env.DB_USER || 'sa',
    password: process.env.DB_PASSWORD || '',
    server: host || 'localhost',
    database,
    options: {
      encrypt: String(process.env.DB_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: String(process.env.DB_TRUST_SERVER_CERTIFICATE || 'true').toLowerCase() !== 'false',
    },
    pool: poolOpts,
  };
  if (instanceName) cfg.options.instanceName = instanceName;
  else cfg.port = Number(process.env.DB_PORT || 1433);
  return cfg;
}

let sqlMod = null;
let poolPromise = null;

async function getPool() {
  if (!poolPromise) {
    sqlMod = getSqlModule();
    const pool = new sqlMod.ConnectionPool(buildConfig());
    poolPromise = pool.connect().catch((err) => {
      poolPromise = null;
      throw err;
    });
  }
  return poolPromise;
}

async function execQuery(request, sqlText, params = []) {
  const { text, bindings } = prepareQuery(sqlText, params);
  for (const b of bindings) request.input(b.name, b.value);
  const res = await request.query(text);
  const rows = Array.isArray(res.recordset) ? res.recordset : [];
  const affectedRows = Array.isArray(res.rowsAffected)
    ? res.rowsAffected.reduce((sum, n) => sum + (Number(n) || 0), 0)
    : 0;
  rows.affectedRows = affectedRows;
  if (rows.length && rows[0] && rows[0].id !== undefined) {
    rows.insertId = rows[0].id;
  }
  return [rows];
}

async function query(sqlText, params = []) {
  const pool = await getPool();
  return execQuery(pool.request(), sqlText, params);
}

async function getConnection() {
  const pool = await getPool();
  const tx = new sqlMod.Transaction(pool);
  return {
    beginTransaction: async () => { await tx.begin(); },
    query: (sqlText, params = []) => execQuery(new sqlMod.Request(tx), sqlText, params),
    commit: async () => { await tx.commit(); },
    rollback: async () => { try { await tx.rollback(); } catch (_) {} },
    release: () => {},
  };
}

async function end() {
  if (!poolPromise) return;
  const p = await poolPromise;
  poolPromise = null;
  await p.close();
}

function isDuplicateError(err) {
  if (!err) return false;
  const nums = [err.number, err.originalError && err.originalError.number, err.originalError && err.originalError.info && err.originalError.info.number];
  if (nums.some((n) => n === 2627 || n === 2601)) return true;
  return /\b(2627|2601)\b|duplicate key|UNIQUE KEY/i.test(String(err.message || ''));
}

module.exports = { query, getConnection, end, isDuplicateError, prepareQuery, getPool, getSqlModule, buildConfig };
