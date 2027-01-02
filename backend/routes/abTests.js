const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');
const abTestController = require('../controllers/abTestController');

router.use(auth);
router.use(tenantMiddleware);

router.get('/', abTestController.listTests);
router.post('/', abTestController.createTest);
router.get('/:id', abTestController.getTest);
router.post('/:id/start', abTestController.startTest);
router.post('/:id/finish', abTestController.finishTest);
router.delete('/:id', abTestController.deleteTest);

module.exports = router;
