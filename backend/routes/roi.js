const express = require('express');
const router = express.Router();
const roiController = require('../controllers/roiController');
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');

router.use(auth, tenantMiddleware);

router.get('/campaign-costs', roiController.getCampaignCosts);
router.get('/financial', roiController.getFinancialSummary);
router.post('/calculate', roiController.calculateRoi);

module.exports = router;
