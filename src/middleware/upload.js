const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const multer = require('multer');
const { httpErr } = require('../utils/httpError');

const directory = path.join(__dirname, '../../uploads');
const upload = multer({ limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 12 } }).single('image');

function extension(buffer) {
  if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return 'webp';
  throw httpErr(400, 'Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP.');
}

exports.directory = directory;
exports.single = function single(field) {
  if (field !== 'image') throw new TypeError('Unexpected upload field');
  return (req, res, next) => {
    upload(req, res, async (error) => {
      if (error || !req.file) return next(error);
      try {
        const filename = randomUUID() + '.' + extension(req.file.buffer);
        await fs.mkdir(directory, { recursive: true });
        const target = path.join(directory, filename);
        await fs.writeFile(target, req.file.buffer, { flag: 'wx' });
        req.file.filename = filename;
        res.on('finish', () => {
          if (res.statusCode >= 400) fs.unlink(target).catch(() => {});
        });
        next();
      } catch (err) {
        next(err);
      }
    });
  };
};

