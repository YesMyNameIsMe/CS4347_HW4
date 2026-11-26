import express from 'express';
import { 
  processCheckout, 
  processReturn, 
  getOverdueReport,
  getLoanMonths,
  getTopTitles,
  getGenres,
  getGenreLoans
} from '../queries.js';

const router = express.Router();

// Server-side role check: the client redirect is only cosmetic.
router.use((req, res, next) => {
  if (!req.session?.user) return res.status(401).json({ error: 'Please log in.' });
  if (req.session.user.role !== 'staff') return res.status(403).json({ error: 'Staff only.' });
  next();
});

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

// Get available months for the dropdown
router.get('/reports/loan-months', async (req, res) => {
  try { res.json(await getLoanMonths()); } 
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Get top 10 titles for a specific month
router.get('/reports/top-titles', async (req, res) => {
  try { res.json(await getTopTitles(req.query.month)); } 
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Get available genres for the dropdown
router.get('/genres', async (req, res) => {
  try { res.json(await getGenres()); } 
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Get loans per membership type for a specific genre
router.get('/reports/genre-loans', async (req, res) => {
  try { res.json(await getGenreLoans(req.query.genre)); } 
  catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;