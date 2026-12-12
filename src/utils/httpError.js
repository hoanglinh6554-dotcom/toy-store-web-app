const httpErr = (status, message) => Object.assign(new Error(message), { status });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const errorHandler = (err, req, res, next) => {
  if (err.status) {
    const code = err.code === 'MEMBER_B_RETURN_POINTS_POLICY_PENDING' ? err.code : undefined;
    const message = code ? 'Chưa thể hoàn hàng vì khách đã sử dụng điểm thưởng của đơn.' : err.message;
    return res.status(err.status).json({ error: message, ...(code && { code }) });
  }
  if ([2601, 2627].includes(err.number)) return res.status(409).json({ error: 'Dữ liệu đã tồn tại' });
  console.error(err);
  return res.status(500).json({ error: 'Lỗi máy chủ' });
};
module.exports = { httpErr, wrap, errorHandler };
