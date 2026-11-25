import { Router } from 'express';
import { pool } from '../db.js';
import { requireRole } from '../auth.js';

const router = Router();
router.use(requireRole('patron'));

// The logged-in patron's own record (id comes from the signed cookie, never from the URL).
router.get('/profile', async (req, res, next) => {
  try {
    const [[p]] = await pool.query(
      `SELECT p.Card_no AS cardNo, p.Fname AS fname, p.Lname AS lname, p.Email AS email,
              p.Street AS street, p.Zip AS zip, z.City AS city, z.State AS state,
              p.Join_date AS joinDate, p.Membership_type AS membershipType,
              m.Max_loans AS maxLoans, m.Loan_period_days AS loanPeriodDays, m.Daily_fine_rate AS dailyFineRate
         FROM PATRON p
         JOIN ZIP_CODE z ON z.Zip = p.Zip
         JOIN MEMBERSHIP_TYPE m ON m.Membership_type = p.Membership_type
        WHERE p.Card_no = ?`, [req.user.id]);
    if (!p) return res.status(404).json({ error: 'Account not found.' });
    const [phones] = await pool.query('SELECT Phone FROM PATRON_PHONE WHERE Card_no = ? ORDER BY Phone', [req.user.id]);
    res.json({ ...p, phones: phones.map((r) => r.Phone) });
  } catch (e) { next(e); }
});

export default router;
