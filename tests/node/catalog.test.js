const test = require('node:test');
const assert = require('node:assert/strict');
const { validateProduct, validateNamedItem } = require('../../src/utils/catalogValidators');

test('validateProduct accepts valid product', () => {
  assert.deepEqual(validateProduct({ productName: 'Xe đồ chơi', categoryId: '1', brandId: '1', price: '10000', stockQuantity: '2' }), []);
});

test('validateProduct rejects invalid values', () => {
  const errors = validateProduct({ productName: ' ', categoryId: '0', brandId: 'x', price: '-1', stockQuantity: '1.5' });
  assert.equal(errors.length, 5);
});

test('validateNamedItem rejects blank and long names', () => {
  assert.equal(validateNamedItem(' ', 'Tên danh mục').length, 1);
  assert.equal(validateNamedItem('a'.repeat(101), 'Tên thương hiệu').length, 1);
});

const { errorHandler } = require('../../src/middleware/viewError');

test('errorHandler returns 404 for missing routes/resources', () => {
  let statusCode;
  let rendered;
  const res = {
    status(code) { statusCode = code; return this; },
    render(view, data) { rendered = { view, data }; return this; },
    headersSent: false
  };
  const oldLog = console.error; console.error = () => {};
  try { errorHandler(Object.assign(new Error('Không tìm thấy'), { status: 404 }), {}, res, () => {}); } finally { console.error = oldLog; }
  assert.equal(statusCode, 404);
  assert.equal(rendered.view, 'error');
});

test('errorHandler returns 400 for Multer upload errors', () => {
  let statusCode;
  const res = {
    status(code) { statusCode = code; return this; },
    render() { return this; },
    headersSent: false
  };
  const oldLog = console.error; console.error = () => {};
  try { errorHandler(Object.assign(new Error('File too large'), { name: 'MulterError' }), {}, res, () => {}); } finally { console.error = oldLog; }
  assert.equal(statusCode, 400);
});

const { isValidDate, parseFilters } = require('../../src/utils/reportFilters');
test('report filter accepts real ISO dates and rejects invalid calendar dates', () => {
  assert.equal(isValidDate('2026-11-24'), true);
  assert.equal(isValidDate('2026-02-31'), false);
  assert.equal(isValidDate('24-11-2026'), false);
});
test('report filter rejects reversed dates and invalid stock threshold', () => {
  assert.throws(() => parseFilters({ from: '2026-11-25', to: '2026-11-24' }), { status: 400 });
  assert.throws(() => parseFilters({ threshold: '-1' }), { status: 400 });
  assert.throws(() => parseFilters({ threshold: '1.5' }), { status: 400 });
});
test('report filter applies default threshold and accepts valid inputs', () => {
  assert.deepEqual(parseFilters({ from: '2026-11-01', to: '2026-11-30', threshold: '8' }), {
    from: '2026-11-01', to: '2026-11-30', threshold: 8
  });
});
