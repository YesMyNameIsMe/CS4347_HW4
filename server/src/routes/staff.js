import express from 'express';
import {pool} from '../db.js'; // Adjust path if your db pool export is different

const router = express.Router();

// Checkout a copy to a patron
router.post('/checkout', async (req, res) => {
  const { catalogId, copyNo, cardNo } = req.body;
  const employeeId = req.user?.id || req.user?.Employee_id || 1; // Fallback based on your auth structure

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Check if the copy is available
    const [copyRows] = await conn.query(
      `SELECT Status FROM COPY WHERE Catalog_id = ? AND Copy_no = ? FOR UPDATE`, 
      [catalogId, copyNo]
    );
    if (copyRows.length === 0) throw new Error('Copy not found.');
    if (copyRows[0].Status !== 'Available') throw new Error(`Checkout failed: Copy is currently '${copyRows[0].Status}'.`);

    // 2. Fetch Patron and Membership rules
    const [patronRows] = await conn.query(`
      SELECT p.Membership_type, m.Max_loans, m.Loan_period_days 
      FROM PATRON p 
      JOIN MEMBERSHIP_TYPE m ON p.Membership_type = m.Membership_type 
      WHERE p.Card_no = ?
    `, [cardNo]);
    if (patronRows.length === 0) throw new Error('Patron not found.');
    const patron = patronRows[0];

    // 3. Enforce Max Loans rule
    const [loanCountRows] = await conn.query(
      `SELECT COUNT(*) as active_loans FROM LOAN WHERE Card_no = ? AND Return_date IS NULL`, 
      [cardNo]
    );
    if (loanCountRows[0].active_loans >= patron.Max_loans) {
      throw new Error(`Checkout failed: Patron has reached their maximum limit of ${patron.Max_loans} active loans.`);
    }

    // 4. Create the Loan (Due date = Today + Loan Period)
    await conn.query(`
      INSERT INTO LOAN (Checkout_date, Due_date, Catalog_id, Copy_no, Card_no, Employee_id)
      VALUES (CURDATE(), DATE_ADD(CURDATE(), INTERVAL ? DAY), ?, ?, ?, ?)
    `, [patron.Loan_period_days, catalogId, copyNo, cardNo, employeeId]);

    // 5. Update Copy Status
    await conn.query(
      `UPDATE COPY SET Status = 'Checked Out' WHERE Catalog_id = ? AND Copy_no = ?`, 
      [catalogId, copyNo]
    );

    await conn.commit();
    res.json({ message: 'Checkout successful!' });
  } catch (error) {
    await conn.rollback();
    console.error(error);
    res.status(400).json({ error: error.message || 'Checkout failed.' });
  } finally {
    conn.release();
  }
});

// Return a copy and calculate fine
router.post('/return', async (req, res) => {
  const { catalogId, copyNo } = req.body;
  
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Find the active loan and the patron's fine rate
    const [activeLoans] = await conn.query(`
      SELECT l.Loan_id, l.Due_date, m.Daily_fine_rate
      FROM LOAN l
      JOIN PATRON p ON l.Card_no = p.Card_no
      JOIN MEMBERSHIP_TYPE m ON p.Membership_type = m.Membership_type
      WHERE l.Catalog_id = ? AND l.Copy_no = ? AND l.Return_date IS NULL
      FOR UPDATE
    `, [catalogId, copyNo]);

    if (activeLoans.length === 0) {
      throw new Error('No active loan found for this item.');
    }
    const loan = activeLoans[0];

    // 2. Update the Loan (Compute fine: days overdue * daily rate)
    await conn.query(`
      UPDATE LOAN 
      SET Return_date = CURDATE(),
          Fine_amount = GREATEST(0, DATEDIFF(CURDATE(), Due_date)) * ?
      WHERE Loan_id = ?
    `, [loan.Daily_fine_rate, loan.Loan_id]);

    // 3. Update the Copy Status
    await conn.query(
      `UPDATE COPY SET Status = 'Available' WHERE Catalog_id = ? AND Copy_no = ?`, 
      [catalogId, copyNo]
    );

    // 4. Retrieve the calculated fine to show the staff
    const [updatedLoan] = await conn.query(`SELECT Fine_amount FROM LOAN WHERE Loan_id = ?`, [loan.Loan_id]);

    await conn.commit();
    res.json({ 
      message: 'Return successful!', 
      fine: updatedLoan[0].Fine_amount 
    });
  } catch (error) {
    await conn.rollback();
    console.error(error);
    res.status(400).json({ error: error.message || 'Return failed.' });
  } finally {
    conn.release();
  }
});

export default router;