const db = require('../config/db');
const { httpErr } = require('../utils/httpError');
const { validateStaff } = require('./validators');
const { hashPassword } = require('../utils/password');

const PUBLIC_COLS = 'id,username,full_name,phone,role,is_active,created_at';

async function findStaff(id) {
  const [rows] = await db.query(`SELECT TOP 1 ${PUBLIC_COLS} FROM users WHERE id=? AND role='admin'`, [id]);
  if (!rows.length) throw httpErr(404, 'Không tìm thấy nhân viên');
  return rows[0];
}

const listStaff = async () => (await db.query(`SELECT ${PUBLIC_COLS} FROM users WHERE role='admin' ORDER BY id`))[0];

async function createStaff({ username, full_name, password, phone } = {}) {
  const bad = validateStaff({ username, full_name, password, phone });
  if (bad.length) throw httpErr(400, 'Dữ liệu không hợp lệ: ' + bad.join(', '));
  const hash = await hashPassword(password);
  try {
    const [r] = await db.query("INSERT INTO users(full_name,username,password_hash,phone,role) OUTPUT INSERTED.id VALUES(?,?,?,?,'admin')",
      [String(full_name).trim(), username, hash, phone ? String(phone) : null]);
    return findStaff(r.insertId);
  } catch (e) {
    if ((db.isDuplicateError && db.isDuplicateError(e)) || (e && (e.number === 2627 || e.number === 2601))) {
      throw httpErr(409, 'Tên đăng nhập đã tồn tại');
    }
    throw e;
  }
}

async function deleteStaff(actorId, id) {
  if (id === actorId) throw httpErr(409, 'Không thể tự xóa tài khoản Admin của chính mình');
  const [r] = await db.query("DELETE FROM users WHERE id=? AND role='admin'", [id]);
  if (!r.affectedRows) throw httpErr(404, 'Không tìm thấy nhân viên');
  return { ok: true };
}

module.exports = { listStaff, findStaff, createStaff, deleteStaff };
