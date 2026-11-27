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
import { sendError, toPositiveInt, toPage } from '../errors.js';

const router = express.Router();

// Server-side role check: the client redirect is only cosmetic.
router.use((req, res, next) => {
  if (!req.session?.user) return res.status(401).json({ error: 'Please log in.' });
  if (req.session.user.role !== 'staff') return res.status(403).json({ error: 'Staff only.' });
  next();
});

router.post('/checkout', async (req, res) => {
  try {
    const employeeId = req.session.user.id;   // the staff member who is logged in
    const catalogId = toPositiveInt(req.body?.catalogId, 'catalog id');
    const copyNo = toPositiveInt(req.body?.copyNo, 'copy number');
    const cardNo = toPositiveInt(req.body?.cardNo, 'card number');

    await processCheckout(catalogId, copyNo, cardNo, employeeId);
    res.json({ message: 'Checkout successful' });
  } catch (error) {
    sendError(res, error, 'Checkout failed.');
  }
});

router.post('/return', async (req, res) => {
  try {
    const catalogId = toPositiveInt(req.body?.catalogId, 'catalog id');
    const copyNo = toPositiveInt(req.body?.copyNo, 'copy number');

    const fine = await processReturn(catalogId, copyNo);
    res.json({ message: 'Return successful!', fine: fine });
  } catch (error) {
    sendError(res, error, 'Return failed.');
  }
});

router.get('/reports/overdue', async (req, res) => {
  try { res.json(await getOverdueReport(toPage(req.query.page))); }
  catch (error) { sendError(res, error, 'Failed to generate overdue report'); }
});

// Get available months for the dropdown
router.get('/reports/loan-months', async (req, res) => {
  try { res.json(await getLoanMonths()); }
  catch (e) { sendError(res, e); }
});

// Get top 10 titles for a specific month
router.get('/reports/top-titles', async (req, res) => {
  try { res.json(await getTopTitles(req.query.month)); }
  catch (e) { sendError(res, e); }
});

// Get available genres for the dropdown
router.get('/genres', async (req, res) => {
  try { res.json(await getGenres()); }
  catch (e) { sendError(res, e); }
});

// Get loans per membership type for a specific genre
router.get('/reports/genre-loans', async (req, res) => {
  try { res.json(await getGenreLoans(req.query.genre)); }
  catch (e) { sendError(res, e); }
});

export default router;
