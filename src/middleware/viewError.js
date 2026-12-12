function notFound(req, res, next) {
  const error = new Error('Không tìm thấy trang bạn yêu cầu.');
  error.status = 404;
  next(error);
}

function errorHandler(err, req, res, next) {
  console.error(err);

  let status = Number(err.status || err.statusCode || res.statusCode || 500);
  if (!Number.isInteger(status) || status < 400 || status > 599) status = 500;

  // Multer errors (file too large, too many files, etc.) are client errors.
  if (err.name === 'MulterError') status = 400;
  // Invalid image type is rejected by the upload middleware before controller execution.
  if (err.code === 'INVALID_IMAGE_TYPE') status = 400;
  // SQL Server duplicate key and foreign-key/constraint errors are client data conflicts.
  if ([2601, 2627].includes(Number(err.number))) status = 409;
  if (Number(err.number) === 547) status = 400;

  const message = status === 500 && process.env.NODE_ENV === 'production'
    ? 'Đã xảy ra lỗi. Vui lòng thử lại.'
    : err.message || 'Đã xảy ra lỗi.';

  if (res.headersSent) return next(err);
  return res.status(status).render('error', {
    title: status === 404 ? 'Không tìm thấy' : (status === 400 ? 'Dữ liệu không hợp lệ' : 'Có lỗi xảy ra'),
    message,
    status
  });
}

module.exports = { notFound, errorHandler };
