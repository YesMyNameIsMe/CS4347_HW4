// Creates login accounts after data.sql has been loaded:
//   * every STAFF row without a password gets one (each hash has its own random salt)
//   * one known admin staff account is added
//   * the first 20 bulk-loaded patrons get a password so you can log in as a patron
// Safe to re-run: it only fills in rows whose Password_hash is NULL.
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';

const COST = Number(process.env.BCRYPT_COST || 10);
const STAFF_PASSWORD = 'staffpass1';
const PATRON_PASSWORD = 'patronpass1';
const ADMIN_EMAIL = 'admin@library.example.org';

async function fill(table, idCol, password, whereExtra = '') {
  const [rows] = await pool.query(`SELECT ${idCol} AS id FROM ${table} WHERE Password_hash IS NULL ${whereExtra}`);
  for (const r of rows) {
    const hash = await bcrypt.hash(password, COST);
    await pool.query(`UPDATE ${table} SET Password_hash = ? WHERE ${idCol} = ?`, [hash, r.id]);
  }
  return rows.length;
}

const adminHash = await bcrypt.hash(STAFF_PASSWORD, COST);
await pool.query(
  `INSERT INTO STAFF (Fname, Lname, Email, Phone, Job_title, Hire_date, Password_hash)
   VALUES ('Library', 'Admin', ?, '214-555-0100', 'Library Administrator', '2020-01-01', ?)
   ON DUPLICATE KEY UPDATE Password_hash = IFNULL(Password_hash, ?)`,
  [ADMIN_EMAIL, adminHash, adminHash]);

const staffN = await fill('STAFF', 'Employee_id', STAFF_PASSWORD);
const patronN = await fill('PATRON', 'Card_no', PATRON_PASSWORD, 'AND Card_no <= 20');
console.log(`Set passwords for ${staffN} staff and ${patronN} patrons.`);

const [[p]] = await pool.query('SELECT Email FROM PATRON WHERE Card_no = 1');
console.log(`\nStaff login:  ${ADMIN_EMAIL}  /  ${STAFF_PASSWORD}   (any STAFF e-mail works with this password)`);
console.log(`Patron login: ${p.Email}  /  ${PATRON_PASSWORD}   (patrons 1-20)`);
await pool.end();
