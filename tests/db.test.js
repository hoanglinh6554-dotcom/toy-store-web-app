const { prepareQuery, isDuplicateError } = require('../src/config/db');

describe('SQL Server adapter helpers (db.js)', () => {
  test('prepareQuery converts positional ? placeholders to @shop_param_0, @shop_param_1', () => {
    const res = prepareQuery('SELECT * FROM users WHERE username=? AND is_active=?', ['admin', 1]);
    expect(res.text).toBe('SELECT * FROM users WHERE username=@shop_param_0 AND is_active=@shop_param_1');
    expect(res.bindings).toEqual([
      { name: 'shop_param_0', value: 'admin' },
      { name: 'shop_param_1', value: 1 },
    ]);
  });

  test('prepareQuery expands array parameters for IN (?) clauses', () => {
    const res = prepareQuery('SELECT id FROM products WHERE id IN (?) AND is_active=?', [[10, 20, 30], 1]);
    expect(res.text).toBe('SELECT id FROM products WHERE id IN (@shop_param_0_0,@shop_param_0_1,@shop_param_0_2) AND is_active=@shop_param_1');
    expect(res.bindings).toEqual([
      { name: 'shop_param_0_0', value: 10 },
      { name: 'shop_param_0_1', value: 20 },
      { name: 'shop_param_0_2', value: 30 },
      { name: 'shop_param_1', value: 1 },
    ]);
  });

  test('prepareQuery replaces empty array IN (?) with NULL and normalizes undefined', () => {
    const res = prepareQuery('SELECT id FROM products WHERE id IN (?) AND note=?', [[], undefined]);
    expect(res.text).toBe('SELECT id FROM products WHERE id IN (NULL) AND note=@shop_param_1');
    expect(res.bindings).toEqual([{ name: 'shop_param_1', value: null }]);
  });

  test('isDuplicateError recognizes SQL Server 2627, 2601, nested originalError, and rejects other errors', () => {
    expect(isDuplicateError({ number: 2627 })).toBe(true);
    expect(isDuplicateError({ number: 2601 })).toBe(true);
    expect(isDuplicateError({ originalError: { number: 2627 } })).toBe(true);
    expect(isDuplicateError({ originalError: { info: { number: 2601 } } })).toBe(true);
    expect(isDuplicateError({ message: 'Violation of UNIQUE KEY constraint' })).toBe(true);
    expect(isDuplicateError({ number: 547, message: 'FOREIGN KEY constraint' })).toBe(false);
    expect(isDuplicateError(null)).toBe(false);
  });
});
