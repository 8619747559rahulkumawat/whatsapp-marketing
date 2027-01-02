const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const { auth, adminOnly } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');
const { auditMiddleware } = require('../middleware/audit');

router.put('/my-credits', auth, tenantMiddleware, adminOnly, auditMiddleware('admin_update_my_credits', 'wallet'), adminController.updateMyCredits);
router.post('/users', auth, tenantMiddleware, adminOnly, auditMiddleware('admin_create_user', 'user'), adminController.createUser);
router.get('/dashboard', auth, adminOnly, tenantMiddleware, adminController.getAdminDashboard);
router.get('/users', auth, adminOnly, tenantMiddleware, adminController.getUsers);
router.put('/users/:id', auth, tenantMiddleware, adminOnly, auditMiddleware('admin_update_user', 'user'), adminController.updateUser);
router.delete('/users/:id', auth, tenantMiddleware, adminOnly, auditMiddleware('admin_delete_user', 'user'), adminController.deleteUser);
router.get('/settings', auth, adminOnly, tenantMiddleware, adminController.getSettings);
router.put('/settings', auth, tenantMiddleware, adminOnly, auditMiddleware('admin_update_setting', 'setting'), adminController.updateSetting);
router.get('/transactions', auth, adminOnly, tenantMiddleware, adminController.getAllTransactions);
router.put('/users/:id/plan', auth, tenantMiddleware, adminOnly, auditMiddleware('admin_update_user_plan', 'subscription'), adminController.updateUserPlan);
router.get('/subscriptions', auth, adminOnly, tenantMiddleware, adminController.getSubscriptions);
router.get('/subscriptions/stats', auth, adminOnly, tenantMiddleware, adminController.getSubscriptionStats);

module.exports = router;
