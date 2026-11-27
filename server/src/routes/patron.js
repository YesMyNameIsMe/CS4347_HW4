import express from 'express';
import {
  getPatronProfile,
  getPatronActiveLoans,
  getPatronHolds,
  getPatronDigitalAccess,
  getPatronLoanHistory,
  getTitleStatus,
  placeHold,
  cancelHold,
  startDigitalAccess,
  endDigitalAccess
} from '../queries.js';
import { sendError, toPositiveInt, toIsoDate, toPage } from '../errors.js';

const router = express.Router();

// Middleware: ensure user is logged in as a patron. The patron id always comes from the signed session,
// never from the URL or the request body.
router.use((req, res, next) => {
  if (!req.session?.user) return res.status(401).json({ error: 'Please log in.' });
  if (req.session.user.role !== 'patron') return res.status(403).json({ error: 'Patrons only.' });
  next();
});

router.get('/profile', async (req, res) => {
  try { res.json(await getPatronProfile(req.session.user.id)); }
  catch (e) { sendError(res, e); }
});

router.get('/loans', async (req, res) => {
  try { res.json(await getPatronActiveLoans(req.session.user.id)); }
  catch (e) { sendError(res, e); }
});

router.get('/holds', async (req, res) => {
  try { res.json(await getPatronHolds(req.session.user.id)); }
  catch (e) { sendError(res, e); }
});

router.get('/digital', async (req, res) => {
  try { res.json(await getPatronDigitalAccess(req.session.user.id)); }
  catch (e) { sendError(res, e); }
});

router.get('/loans/history', async (req, res) => {
  try { res.json(await getPatronLoanHistory(req.session.user.id, toPage(req.query.page))); }
  catch (e) { sendError(res, e); }
});

// Check status of a specific title for the logged-in patron
router.get('/title-status/:id', async (req, res) => {
  try { res.json(await getTitleStatus(req.session.user.id, toPositiveInt(req.params.id, 'catalog id'))); }
  catch (e) { sendError(res, e); }
});

// Place a hold
router.post('/holds', async (req, res) => {
  try {
    await placeHold(req.session.user.id, toPositiveInt(req.body?.catalogId, 'catalog id'));
    res.json({ message: 'Hold placed successfully' });
  } catch (e) { sendError(res, e, 'Failed to place hold'); }
});

// Cancel a hold
router.delete('/holds/:catalogId/:datePlaced', async (req, res) => {
  try {
    await cancelHold(req.session.user.id, toPositiveInt(req.params.catalogId, 'catalog id'), toIsoDate(req.params.datePlaced));
    res.json({ message: 'Hold cancelled' });
  } catch (e) { sendError(res, e, 'Failed to cancel hold'); }
});

// Borrow an E-Book or Start a Stream
router.post('/digital/borrow', async (req, res) => {
  try {
    const { accessType, endDate } = await startDigitalAccess(req.session.user.id, toPositiveInt(req.body?.catalogId, 'catalog id'));
    res.json({
      message: accessType === 'Borrow' ? `E-book borrowed until ${endDate}.` : `Stream started; access runs until ${endDate}.`,
      accessType, endDate,
    });
  } catch (e) { sendError(res, e, 'Failed to start digital access'); }
});

// Return an E-Book or Stop a Stream early
router.post('/digital/end', async (req, res) => {
  try {
    await endDigitalAccess(req.session.user.id, toPositiveInt(req.body?.catalogId, 'catalog id'), toIsoDate(req.body?.startDate));
    res.json({ message: 'Digital access ended successfully' });
  } catch (e) { sendError(res, e, 'Failed to end digital access'); }
});

export default router;
