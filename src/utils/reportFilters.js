function isValidDate(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseFilters(query = {}) {
  const from = query.from || '';
  const to = query.to || '';
  const threshold = Number(query.threshold || process.env.LOW_STOCK_THRESHOLD || 10);
  if (!isValidDate(from) || !isValidDate(to) || (from && to && from > to)) {
    const error = new Error('Khoảng ngày không hợp lệ. Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
    error.status = 400;
    throw error;
  }
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 1000000) {
    const error = new Error('Ngưỡng tồn kho phải là số nguyên từ 0 đến 1.000.000.');
    error.status = 400;
    throw error;
  }
  return { from, to, threshold };
}

module.exports = { isValidDate, parseFilters };
