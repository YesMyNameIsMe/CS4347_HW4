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

const router = express.Router();

// Middleware: ensure user is logged in as a patron
router.use((req, res, next) => {
  if (!req.session?.user || req.session.user.role !== 'patron') {
    return res.status(403).json({ error: 'Unauthorized' });
  }
  next();
});

router.get('/profile', async (req, res) => {
  try { res.json(await getPatronProfile(req.session.user.id)); } 
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/loans', async (req, res) => {
  try { res.json(await getPatronActiveLoans(req.session.user.id)); } 
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/holds', async (req, res) => {
  try { res.json(await getPatronHolds(req.session.user.id)); } 
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/digital', async (req, res) => {
  try { res.json(await getPatronDigitalAccess(req.session.user.id)); } 
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/loans/history', async (req, res) => {
  try {
    const page = Number(req.query.page) || 1;
    res.json(await getPatronLoanHistory(req.session.user.id, page));
  } catch (e) { 
    res.status(500).json({ error: e.message }); 
  }
});

// Check status of a specific title for the logged-in patron
router.get('/title-status/:id', async (req, res) => {
  try { 
    res.json(await getTitleStatus(req.session.user.id, req.params.id)); 
  } catch (e) { 
    res.status(500).json({ error: e.message }); 
  }
});

// Place a hold
router.post('/holds', async (req, res) => {
  try { 
    await placeHold(req.session.user.id, req.body.catalogId);
    res.json({ message: 'Hold placed successfully' });
  } catch (e) { 
    res.status(400).json({ error: e.message || 'Failed to place hold' }); 
  }
});

// Cancel a hold
router.delete('/holds/:catalogId/:datePlaced', async (req, res) => {
  try {
    await cancelHold(req.session.user.id, req.params.catalogId, req.params.datePlaced);
    res.json({ message: 'Hold cancelled' });
  } catch (e) { 
    res.status(400).json({ error: e.message }); 
  }
});

// Borrow an E-Book or Start a Stream
router.post('/digital/borrow', async (req, res) => {
  try {
    await startDigitalAccess(req.session.user.id, req.body.catalogId);
    res.json({ message: 'Digital access started successfully' });
  } catch (e) { 
    res.status(400).json({ error: e.message }); 
  }
});

// Return an E-Book or Stop a Stream early
router.post('/digital/end', async (req, res) => {
  try {
    await endDigitalAccess(req.session.user.id, req.body.catalogId, req.body.startDate);
    res.json({ message: 'Digital access ended successfully' });
  } catch (e) { 
    res.status(400).json({ error: e.message }); 
  }
});

export default router;