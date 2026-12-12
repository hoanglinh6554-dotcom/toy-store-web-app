require('dotenv').config();
const db = require('../src/config/db');
const { hashPassword, isStrongPassword } = require('../src/utils/password');
const { USERNAME_RE } = require('../src/services/validators');

(async () => {
  const [username, fullName, password] = process.argv.slice(2);
  if (!USERNAME_RE.test(username || '') || !fullName || !isStrongPassword(password)) {
    console.error('Cách dùng: node scripts/create-admin.js <username 3-30 ký tự> "<Họ tên>" <mật khẩu >= 8 ký tự, có chữ và số>');
    process.exit(1);
  }
  await db.query("INSERT INTO users(full_name,username,password_hash,role) VALUES(?,?,?,'admin')", [fullName, username, await hashPassword(password)]);
  console.log('Đã tạo Admin:', username);
  await db.end(); process.exit(0);
})().catch((e) => { console.error(db.isDuplicateError(e) ? 'Tên đăng nhập đã tồn tại' : e); process.exit(1); });
