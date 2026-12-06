const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const asyncHandler = require('../utils/asyncHandler');
const cloudinary = require('../config/cloudinary');
const { isMailerConfigured, sendPasswordResetOtp } = require('../utils/mailer');

const OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes
const MAX_OTP_ATTEMPTS = 5;

const hashOtp = (otp) => crypto.createHash('sha256').update(String(otp)).digest('hex');

const escapeHtml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Generates JWT token for the authenticated admin
 * @param {string} id Admin MongoDB ObjectId
 * @returns {string} Signed JWT Token
 */
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d' // Token expires in 30 days
  });
};

// @desc    Auth Admin & Get Token
// @route   POST /api/auth/login
// @access  Public
const loginAdmin = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    res.status(400);
    throw new Error('Please provide email and password');
  }

  const cleanEmail = email.trim().toLowerCase();
  let admin = await Admin.findOne({ email: cleanEmail });

  if (!admin) {
    admin = await Admin.findOne({ email: { $regex: new RegExp(`^${cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
  }

  if (!admin) {
    res.status(401);
    throw new Error('Invalid email or password');
  }

  const isMatch = await bcrypt.compare(password.trim(), admin.password);
  if (!isMatch) {
    res.status(401);
    throw new Error('Invalid email or password');
  }

  res.status(200).json({
    _id: admin._id,
    name: admin.name,
    email: admin.email,
    role: admin.role,
    signatureUrl: admin.signatureUrl || '',
    token: generateToken(admin._id)
  });
});

// @desc    Update Admin Account Details (Name / Login Email)
// @route   PUT /api/auth/update-account
// @access  Private
const updateAccount = asyncHandler(async (req, res) => {
  const { name, email, currentPassword } = req.body;

  const admin = await Admin.findById(req.admin._id);
  if (!admin) {
    res.status(404);
    throw new Error('Admin not found');
  }

  const trimmedName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

  if (!trimmedName && !cleanEmail) {
    res.status(400);
    throw new Error('Please provide a name or email to update');
  }

  if (cleanEmail && cleanEmail !== admin.email.toLowerCase()) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400);
      throw new Error('Please enter a valid email address');
    }

    if (!currentPassword || !currentPassword.trim()) {
      res.status(400);
      throw new Error('Current password is required to change your login email');
    }

    const isMatch = await bcrypt.compare(currentPassword.trim(), admin.password);
    if (!isMatch) {
      res.status(401);
      throw new Error('Current password is incorrect');
    }

    const existing = await Admin.findOne({ email: cleanEmail, _id: { $ne: admin._id } });
    if (existing) {
      res.status(400);
      throw new Error('Another account is already using this email address');
    }

    admin.email = cleanEmail;
    admin.resetOtpHash = null;
    admin.resetOtpExpires = null;
    admin.resetOtpAttempts = 0;
  }

  if (trimmedName) {
    admin.name = trimmedName;
  }

  await admin.save();

  res.status(200).json({
    message: 'Account details updated successfully',
    admin: {
      _id: admin._id,
      name: admin.name,
      email: admin.email,
      role: admin.role,
      signatureUrl: admin.signatureUrl || ''
    }
  });
});

// @desc    Change Admin Password (while logged in)
// @route   PUT /api/auth/change-password
// @access  Private
const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    res.status(400);
    throw new Error('Please provide your current password and new password');
  }

  const trimmedNew = newPassword.trim();
  if (trimmedNew.length < 6) {
    res.status(400);
    throw new Error('New password must be at least 6 characters long');
  }

  const admin = await Admin.findById(req.admin._id);
  if (!admin) {
    res.status(404);
    throw new Error('Admin not found');
  }

  const isMatch = await bcrypt.compare(currentPassword.trim(), admin.password);
  if (!isMatch) {
    res.status(401);
    throw new Error('Current password is incorrect');
  }

  admin.password = await bcrypt.hash(trimmedNew, 12);
  admin.resetOtpHash = null;
  admin.resetOtpExpires = null;
  admin.resetOtpAttempts = 0;
  await admin.save();

  res.status(200).json({
    message: 'Password changed successfully'
  });
});

// @desc    Request Password Reset OTP via Gmail
// @route   POST /api/auth/forgot-password
// @access  Public
const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;

  if (!email || !email.trim()) {
    res.status(400);
    throw new Error('Please enter your admin Gmail address');
  }

  if (!isMailerConfigured()) {
    res.status(503);
    throw new Error(
      'Gmail OTP service is not properly configured on the server. Set SMTP_USER to your full Gmail address (e.g. yourname@gmail.com) and SMTP_PASS to your 16-character Google App Password.'
    );
  }

  const cleanEmail = email.trim().toLowerCase();
  const admin = await Admin.findOne({ email: cleanEmail, role: 'Super Admin' })
    .select('+resetOtpHash +resetOtpExpires +resetOtpAttempts');

  if (!admin) {
    res.status(404);
    throw new Error('No administrator account found with this email address.');
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  admin.resetOtpHash = hashOtp(otp);
  admin.resetOtpExpires = new Date(Date.now() + OTP_EXPIRY_MS);
  admin.resetOtpAttempts = 0;
  await admin.save();

  try {
    await sendPasswordResetOtp({
      to: admin.email,
      otp,
      adminName: escapeHtml(admin.name || 'Administrator'),
      schoolName: escapeHtml(process.env.SCHOOL_NAME || 'M.B. Public School')
    });
  } catch (mailError) {
    console.error('Failed to send password reset OTP email:', mailError);
    admin.resetOtpHash = null;
    admin.resetOtpExpires = null;
    admin.resetOtpAttempts = 0;
    await admin.save();

    res.status(500);
    if (mailError?.code === 'EAUTH') {
      throw new Error('Gmail SMTP authentication failed. Check that SMTP_USER is your full Gmail address and SMTP_PASS is a valid Google App Password.');
    }
    if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ENETUNREACH', 'ECONNREFUSED'].includes(mailError?.code)) {
      throw new Error(
        'Outbound SMTP ports (465/587) are blocked on this hosting tier (Render Free Tier blocks SMTP). Set EMAIL_WEBHOOK_URL, BREVO_API_KEY, or RESEND_API_KEY in Render Environment Variables to send OTPs over HTTPS.'
      );
    }
    throw new Error(`Failed to send OTP email: ${mailError?.message || 'Please verify email configuration.'}`);
  }

  res.status(200).json({
    message: `A 6-digit OTP has been sent to ${admin.email}. Please check your inbox and spam folder.`
  });
});

// @desc    Verify Gmail OTP and Reset Password
// @route   POST /api/auth/reset-password
// @access  Public
const resetPassword = asyncHandler(async (req, res) => {
  const { email, otp, newPassword } = req.body;

  if (!email || !otp || !newPassword) {
    res.status(400);
    throw new Error('Please provide email, 6-digit OTP, and a new password');
  }

  const cleanEmail = email.trim().toLowerCase();
  const cleanOtp = String(otp).trim();
  const trimmedNew = newPassword.trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    res.status(400);
    throw new Error('OTP must be a valid 6-digit code');
  }

  if (trimmedNew.length < 6) {
    res.status(400);
    throw new Error('New password must be at least 6 characters long');
  }

  const admin = await Admin.findOne({ email: cleanEmail, role: 'Super Admin' })
    .select('+resetOtpHash +resetOtpExpires +resetOtpAttempts');

  if (!admin || !admin.resetOtpHash || !admin.resetOtpExpires) {
    res.status(400);
    throw new Error('Invalid or expired OTP');
  }

  if (admin.resetOtpExpires.getTime() < Date.now()) {
    admin.resetOtpHash = null;
    admin.resetOtpExpires = null;
    admin.resetOtpAttempts = 0;
    await admin.save();
    res.status(400);
    throw new Error('OTP has expired. Please request a new one.');
  }

  if (admin.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
    admin.resetOtpHash = null;
    admin.resetOtpExpires = null;
    admin.resetOtpAttempts = 0;
    await admin.save();
    res.status(429);
    throw new Error('Too many invalid OTP attempts. Please request a new OTP.');
  }

  const incomingHash = Buffer.from(hashOtp(cleanOtp), 'hex');
  const storedHash = Buffer.from(admin.resetOtpHash, 'hex');
  const isOtpValid =
    incomingHash.length === storedHash.length &&
    crypto.timingSafeEqual(incomingHash, storedHash);

  if (!isOtpValid) {
    admin.resetOtpAttempts += 1;
    if (admin.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
      admin.resetOtpHash = null;
      admin.resetOtpExpires = null;
    }
    await admin.save();
    res.status(400);
    throw new Error('Invalid or expired OTP');
  }

  admin.password = await bcrypt.hash(trimmedNew, 12);
  admin.resetOtpHash = null;
  admin.resetOtpExpires = null;
  admin.resetOtpAttempts = 0;
  await admin.save();

  res.status(200).json({
    message: 'Password reset successful! You can now sign in with your new password.'
  });
});

// @desc    Get Admin profile (verify active login status)
// @route   GET /api/auth/profile
// @access  Private
const getAdminProfile = asyncHandler(async (req, res) => {
  const admin = await Admin.findById(req.admin._id).select('-password');
  if (admin) {
    res.status(200).json(admin);
  } else {
    res.status(404);
    throw new Error('Admin not found');
  }
});

// @desc    Upload Principal Signature
// @route   PUT /api/auth/signature
// @access  Private
const uploadSignature = asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400);
    throw new Error('Please select a signature image file to upload.');
  }

  const { uploadAndOptimize } = require('../utils/cloudinaryUpload');

  // Upload to branding folder without face cropping
  const uploadResult = await uploadAndOptimize(req.file.buffer, {
    folder: 'br-school/branding',
    isStudentPhoto: false
  });

  const admin = await Admin.findById(req.admin._id);
  if (!admin) {
    res.status(404);
    throw new Error('Admin not found');
  }

  admin.signatureUrl = uploadResult.url;
  await admin.save();

  res.status(200).json({
    message: 'Principal signature uploaded successfully',
    signatureUrl: admin.signatureUrl
  });
});

// @desc    Delete Principal Signature
// @route   DELETE /api/auth/signature
// @access  Private
const deleteSignature = asyncHandler(async (req, res) => {
  const admin = await Admin.findById(req.admin._id);
  if (!admin) {
    res.status(404);
    throw new Error('Admin not found');
  }

  // Clean up the old signature image from Cloudinary to prevent orphaned assets
  if (admin.signatureUrl) {
    try {
      const parts = admin.signatureUrl.split('/upload/');
      if (parts.length === 2) {
        // Extract public_id by removing file extension from the path segment
        const pathParts = parts[1].split('/');
        // Remove version prefix (v1234567890) if present
        const startIndex = pathParts[0].match(/^v\d+$/) ? 1 : 0;
        const publicIdWithExt = pathParts.slice(startIndex).join('/');
        const publicId = publicIdWithExt.replace(/\.[^.]+$/, '');
        if (publicId) {
          await cloudinary.uploader.destroy(publicId);
        }
      }
    } catch (cleanupErr) {
      console.error('Failed to clean up old signature from Cloudinary:', cleanupErr);
    }
  }

  admin.signatureUrl = '';
  await admin.save();

  res.status(200).json({
    message: 'Principal signature removed successfully',
    signatureUrl: ''
  });
});

module.exports = {
  loginAdmin,
  getAdminProfile,
  updateAccount,
  changePassword,
  forgotPassword,
  resetPassword,
  uploadSignature,
  deleteSignature
};
