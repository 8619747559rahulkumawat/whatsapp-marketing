const express = require('express');
const router = express.Router();
const businessGrowthController = require('../controllers/businessGrowthController');
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');

// Phase 6 — Private AI Business Growth Engine. Auth + tenant context first,
// then the server-side growth-access guard on EVERY route below.
router.use(auth, tenantMiddleware);
router.use(businessGrowthController.requireGrowthAccess);

router.get('/stats', businessGrowthController.getStats);
router.get('/discover-status', businessGrowthController.getDiscoverStatus);
router.get('/leads/export', businessGrowthController.exportLeads);
router.get('/leads', businessGrowthController.listLeads);
router.post('/leads', businessGrowthController.createLead);
router.post('/discover', businessGrowthController.discoverLeads);
router.post('/leads/:id/pitch', businessGrowthController.generatePitch);
router.get('/leads/:id', businessGrowthController.getLead);
router.put('/leads/:id', businessGrowthController.updateLead);
router.delete('/leads/:id', businessGrowthController.deleteLead);

module.exports = router;
