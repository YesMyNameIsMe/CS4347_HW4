import express from 'express';
import { searchCatalog, getMaterialDetails, getMembershipTypes, getZip } from '../queries.js';
import { sendError, toPositiveInt, toPage } from '../errors.js';

const router = express.Router();

router.get('/catalog', async (req, res) => {
  try {
    const filters = req.query;
    const page = toPage(filters.page);
    const limit = 20;
    const offset = (page - 1) * limit;

    const result = await searchCatalog(filters, limit, offset);

    res.json({
      data: result.data,
      total: result.total,
      page: page,
      totalPages: Math.ceil(result.total / limit)
    });
  } catch (error) {
    sendError(res, error, 'Database search failed');
  }
});

router.get('/catalog/:id', async (req, res) => {
  try {
    const material = await getMaterialDetails(toPositiveInt(req.params.id, 'catalog id'));
    if (!material) {
      return res.status(404).json({ error: 'Material not found' });
    }
    res.json(material);
  } catch (error) {
    sendError(res, error, 'Database error');
  }
});

// Used by the registration page.
router.get('/membership-types', async (_req, res) => {
  try { res.json(await getMembershipTypes()); }
  catch (e) { sendError(res, e, 'Database error'); }
});

router.get('/zip/:zip', async (req, res) => {
  try {
    const z = await getZip(req.params.zip);
    if (!z) return res.status(404).json({ error: 'Unknown ZIP' });
    res.json(z);
  } catch (e) { sendError(res, e, 'Database error'); }
});

export default router;
