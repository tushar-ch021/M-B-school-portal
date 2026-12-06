const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const {
  loginAdmin,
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
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many login attempts. Please try again after 15 minutes.' }
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many password reset requests. Please try again after 15 minutes.' }
});

// Public auth routes
router.post('/login', loginLimiter, loginAdmin);
router.post('/forgot-password', otpLimiter, forgotPassword);
router.post('/reset-password', otpLimiter, resetPassword);

// Private admin account routes
router.get('/profile', protect, getAdminProfile);
router.put('/update-account', protect, updateAccount);
router.put('/change-password', protect, changePassword);

// Signature endpoints
router.put('/signature', protect, upload.single('signature'), uploadSignature);
router.delete('/signature', protect, deleteSignature);

module.exports = router;
