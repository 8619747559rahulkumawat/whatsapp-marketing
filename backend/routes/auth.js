const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { auth } = require('../middleware/auth');
const { tenantMiddleware } = require('../middleware/tenant');
const { authLimiter } = require('../middleware/rateLimiter');

// Public routes (no auth required)
router.post('/login', authLimiter, authController.login);
router.post('/register', authLimiter, authController.register);
router.post('/send-otp', authLimiter, authController.sendOtp);
router.post('/verify-otp', authLimiter, authController.verifyOtp);
router.post('/firebase-register', authLimiter, authController.registerWithFirebase);

// Protected routes
router.use(auth);
router.post('/logout', authController.logout);
router.use('/me', tenantMiddleware);
router.use('/profile', tenantMiddleware);
router.use('/change-password', tenantMiddleware);

router.get('/me', authController.getMe);
router.put('/profile', authController.updateProfile);
router.post('/change-password', authController.changePassword);
router.put('/change-password', authController.changePassword);

module.exports = router;
