import express from 'express';
import { processCheckout, processReturn } from '../queries.js';
import { getOverdueReport } from '../queries.js';

const router = express.Router();

router.post('/checkout', async (req, res) => {
  try {
    const { catalogId, copyNo, cardNo } = req.body;
    const employeeId = req.user?.id || req.user?.Employee_id || 1;
    
    await processCheckout(catalogId, copyNo, cardNo, employeeId);
    res.json({ message: 'Checkout successful!' });
  } catch (error) {
    console.error(error);
    res.status(400).json({ error: error.message || 'Checkout failed.' });
  }
});

router.post('/return', async (req, res) => {
  try {
    const { catalogId, copyNo } = req.body;
    
    const fine = await processReturn(catalogId, copyNo);
    res.json({ message: 'Return successful!', fine: fine });
  } catch (error) {
    console.error(error);
    res.status(400).json({ error: error.message || 'Return failed.' });
  }
});

router.get('/reports/overdue', async (req, res) => {
  try {
    const page = Number(req.query.page) || 1;
    const reportData = await getOverdueReport(page);
    res.json(reportData);
  } catch (error) {
    console.error("Report error:", error);
    res.status(500).json({ error: 'Failed to generate overdue report' });
  }
});

export default router;