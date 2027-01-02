const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');
const nlCommandController = require('../controllers/nlCommandController');

router.use(auth);
router.use(tenantMiddleware);

router.post('/command', nlCommandController.runCommand);
router.get('/', nlCommandController.listCommands);

module.exports = router;
