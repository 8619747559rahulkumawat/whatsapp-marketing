const express = require('express');
const router = express.Router();
const { auditMiddleware } = require('../middleware/audit');
const walletController = require('../controllers/walletController');
const { auth, adminOnly } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');

router.use(auth, tenantMiddleware);

router.get('/balance', walletController.getBalance);
router.get('/transactions', walletController.getTransactions);
router.post('/add', adminOnly, auditMiddleware('admin_add_credits', 'wallet'), walletController.addCredits);
router.post('/deduct', adminOnly, auditMiddleware('admin_deduct_credits', 'wallet'), walletController.deductCredits);

module.exports = router;
