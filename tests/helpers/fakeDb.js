const clone = (x) => JSON.parse(JSON.stringify(x));
const fake = { rules: [], state: {}, log: [], snapshot: null };

function run(sql, params = []) {
  const s = String(sql).replace(/\s+/g, ' ').trim();
  fake.log.push({ sql: s, params });
  for (const [re, fn] of fake.rules) if (re.test(s)) return Promise.resolve(fn(s, params, fake.state));
  return Promise.reject(new Error('FakeDb: chưa có rule cho SQL: ' + s));
}
const conn = {
  query: run,
  beginTransaction: async () => { fake.snapshot = clone(fake.state); },
  commit: async () => { fake.snapshot = null; },
  rollback: async () => { if (fake.snapshot) fake.state = fake.snapshot; fake.snapshot = null; },
  release: () => {},
};
const db = {
  query: run,
  getSqlModule: () => ({}),
  getConnection: async () => conn,
  isDuplicateError: (e) => Boolean(e && (e.number === 2627 || e.number === 2601)),
};

module.exports = {
  db, fake,
  use(rules, state = {}) { fake.rules = rules; fake.state = state; fake.log = []; fake.snapshot = null; },
  get state() { return fake.state; },
  calls: (re) => fake.log.filter((c) => re.test(c.sql)),
};
