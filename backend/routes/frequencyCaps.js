const express = require('express');
const router = express.Router();
const frequencyCapController = require('../controllers/frequencyCapController');
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');

router.use(auth, tenantMiddleware);

router.get('/', frequencyCapController.getCap);
router.put('/', frequencyCapController.updateCap);
router.get('/check', frequencyCapController.checkPhone);

module.exports = router;
