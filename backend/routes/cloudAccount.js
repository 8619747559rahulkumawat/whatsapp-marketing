const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');
const cloudAccountController = require('../controllers/cloudAccountController');

router.use(auth);
router.use(tenantMiddleware);

router.get('/account', cloudAccountController.getAccount);
router.post('/account/sync', cloudAccountController.syncAccount);
router.get('/templates', cloudAccountController.getTemplates);
router.post('/templates/sync', cloudAccountController.syncTemplates);
router.get('/errors', cloudAccountController.getErrorMonitoring);

module.exports = router;
