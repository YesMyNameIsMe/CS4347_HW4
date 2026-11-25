import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool } from '../db.js';
import { startSession, endSession } from '../auth.js';
import { validateRegistration } from '../validate.js';

const router = Router();
const COST = Number(process.env.BCRYPT_COST || 10);
// Compared against when the e-mail is unknown, so response time doesn't reveal which e-mails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', COST);

// ---------------------------------------------------------------- register (patrons only)
router.post('/register', async (req, res, next) => {
  const { errors, value: v } = validateRegistration(req.body);
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: errors });
  }

  const hash = await bcrypt.hash(v.password, COST);   // salted; the plain password is never stored
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // ZIP_CODE holds City/State (Zip -> City, State). Create the row if it is new.
    await conn.query('INSERT INTO ZIP_CODE (Zip, City, State) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE Zip = Zip',
      [v.zip, v.city, v.state]);
    const [[z]] = await conn.query('SELECT City, State FROM ZIP_CODE WHERE Zip = ?', [v.zip]);
    if (z.City.toLowerCase() !== v.city.toLowerCase() || z.State !== v.state) {
      await conn.rollback();
      return res.status(400).json({
        error: 'Please fix the highlighted fields.',
        fields: { zip: `ZIP ${v.zip} is already on file as ${z.City}, ${z.State}` },
      });
    }

    // No "does this e-mail exist?" pre-check: the UNIQUE constraint uq_patron_email is the guard,
    // so two simultaneous sign-ups with the same e-mail cannot both succeed.
    const [r] = await conn.query(
      `INSERT INTO PATRON (Fname, Lname, Email, Street, Zip, Membership_type, Join_date, Password_hash)
       VALUES (?, ?, ?, ?, ?, ?, CURDATE(), ?)`,
      [v.fname, v.lname, v.email, v.street, v.zip, v.membershipType, hash]);
    const cardNo = r.insertId;

    await conn.query('INSERT INTO PATRON_PHONE (Card_no, Phone) VALUES ?', [v.phones.map((p) => [cardNo, p])]);
    await conn.commit();

    const user = { id: cardNo, role: 'patron', name: `${v.fname} ${v.lname}` };
    startSession(res, user);
    res.status(201).json({ user });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY' && /uq_patron_email/.test(err.sqlMessage)) {
      return res.status(409).json({
        error: 'Please fix the highlighted fields.',
        fields: { email: 'This e-mail is already registered' },
      });
    }
    if (err.code === 'ER_NO_REFERENCED_ROW_2') {   // FK on Membership_type
      return res.status(400).json({
        error: 'Please fix the highlighted fields.',
        fields: { membershipType: 'Unknown membership type' },
      });
    }
    next(err);
  } finally {
    conn.release();
  }
});

// ---------------------------------------------------------------- login (patron or staff)
router.post('/login', async (req, res, next) => {
  try {
    const { role, email, password } = req.body || {};
    if (!['patron', 'staff'].includes(role) || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Role, e-mail and password are required.' });
    }
    const sql = role === 'staff'
      ? 'SELECT Employee_id AS id, Fname, Lname, Password_hash FROM STAFF WHERE Email = ?'
      : 'SELECT Card_no AS id, Fname, Lname, Password_hash FROM PATRON WHERE Email = ?';
    const [rows] = await pool.query(sql, [email.trim()]);
    const u = rows[0];

    const ok = await bcrypt.compare(password, u?.Password_hash || DUMMY_HASH);
    if (!u || !u.Password_hash || !ok) {
      return res.status(401).json({ error: 'Invalid e-mail or password.' });   // same message for every failure
    }
    const user = { id: u.id, role, name: `${u.Fname} ${u.Lname}` };
    startSession(res, user);
    res.json({ user });
  } catch (e) { next(e); }
});

router.post('/logout', (_req, res) => {
  endSession(res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not logged in.' });
  res.json({ user: req.user });
});

export default router;
