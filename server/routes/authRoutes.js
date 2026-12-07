const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const {
  loginAdmin,
  logoutAdmin,
  getAdminProfile,
  updateAccount,
  changePassword,
  forgotPassword,
  resetPassword,
  uploadSignature,
  deleteSignature
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const upload = require('../middleware/uploadMiddleware');

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many failed login attempts. Please try again after 15 minutes.' }
});

const forgotOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many password reset requests. Please try again after 15 minutes.' }
});

const resetOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many password reset verification attempts. Please try again after 15 minutes.' }
});

// Public auth routes
router.post('/login', loginLimiter, loginAdmin);
router.post('/forgot-password', forgotOtpLimiter, forgotPassword);
router.post('/reset-password', resetOtpLimiter, resetPassword);

// Private admin account routes
router.post('/logout', protect, logoutAdmin);
router.get('/profile', protect, getAdminProfile);
router.put('/update-account', protect, updateAccount);
router.put('/change-password', protect, changePassword);

// Signature endpoints
router.put('/signature', protect, upload.single('signature'), uploadSignature);
router.delete('/signature', protect, deleteSignature);

module.exports = router;
