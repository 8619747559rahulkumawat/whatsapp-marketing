const express = require('express');
const router = express.Router();
const segmentController = require('../controllers/segmentController');
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');

router.use(auth, tenantMiddleware);

router.get('/', segmentController.getSegments);
router.post('/', segmentController.createSegment);
router.get('/:id/resolve', segmentController.resolveSegment);
router.put('/:id', segmentController.updateSegment);
router.delete('/:id', segmentController.deleteSegment);

module.exports = router;
