const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const asyncHandler = require('../utils/asyncHandler');
const cloudinary = require('../config/cloudinary');
const { isMailerConfigured, sendPasswordResetOtp } = require('../utils/mailer');

const OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds cooldown before re-issuing OTP
const MAX_OTP_ATTEMPTS = 5;
const MIN_NEW_PASSWORD_LENGTH = 8;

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
 * @param {Object} admin Admin document
 * @returns {string} Signed JWT Token
 */
const generateToken = (admin) => {
  return jwt.sign(
    {
      id: admin._id,
      role: admin.role,
      tv: Number(admin.tokenVersion) || 0
    },
    process.env.JWT_SECRET,
    {
      expiresIn: '24h'
    }
  );
};

// @desc    Auth Admin & Get Token
// @route   POST /api/auth/login
// @access  Public
const loginAdmin = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    res.status(400);
    throw new Error('Please provide email and password');
  }

  const cleanEmail = email.trim().toLowerCase();
  let admin = await Admin.findOne({ email: cleanEmail, role: 'Super Admin' });

  if (!admin) {
    admin = await Admin.findOne({
      email: { $regex: new RegExp(`^${cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
      role: 'Super Admin'
    });
  }

  if (!admin || admin.role !== 'Super Admin') {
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
    token: generateToken(admin)
  });
});

// @desc    Logout Admin & revoke active JWTs
// @route   POST /api/auth/logout
// @access  Private
const logoutAdmin = asyncHandler(async (req, res) => {
  await Admin.findByIdAndUpdate(req.admin._id, { $inc: { tokenVersion: 1 } });
  res.status(200).json({ message: 'Logged out successfully' });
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

  let rotatedToken = null;
  if (cleanEmail && cleanEmail !== admin.email.toLowerCase()) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400);
      throw new Error('Please enter a valid email address');
    }

    if (typeof currentPassword !== 'string' || !currentPassword.trim()) {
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
    admin.resetOtpSentAt = null;
    admin.tokenVersion = (Number(admin.tokenVersion) || 0) + 1;
    rotatedToken = generateToken(admin);
  }

  if (trimmedName) {
    admin.name = trimmedName;
  }

  await admin.save();

  res.status(200).json({
    message: 'Account details updated successfully',
    ...(rotatedToken ? { token: rotatedToken } : {}),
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

  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
    res.status(400);
    throw new Error('Please provide your current password and new password');
  }

  const trimmedNew = newPassword.trim();
  if (trimmedNew.length < MIN_NEW_PASSWORD_LENGTH) {
    res.status(400);
    throw new Error(`New password must be at least ${MIN_NEW_PASSWORD_LENGTH} characters long`);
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
  admin.resetOtpSentAt = null;
  admin.tokenVersion = (Number(admin.tokenVersion) || 0) + 1;
  await admin.save();

  res.status(200).json({
    message: 'Password changed successfully',
    token: generateToken(admin)
  });
});

// @desc    Request Password Reset OTP via Gmail
// @route   POST /api/auth/forgot-password
// @access  Public
const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;

  if (typeof email !== 'string' || !email.trim()) {
    res.status(400);
    throw new Error('Please enter your admin Gmail address');
  }

  if (!isMailerConfigured()) {
    res.status(503);
    throw new Error(
      'Password reset email service is not configured on the server.'
    );
  }

  const cleanEmail = email.trim().toLowerCase();
  const genericSuccessMsg =
    'If an administrator account matches that email, a 6-digit OTP has been sent to Gmail. Please check your inbox and spam folder.';

  const admin = await Admin.findOne({ email: cleanEmail, role: 'Super Admin' })
    .select('+resetOtpHash +resetOtpExpires +resetOtpAttempts +resetOtpSentAt');

  if (!admin) {
    return res.status(200).json({ message: genericSuccessMsg });
  }

  if (
    admin.resetOtpSentAt &&
    admin.resetOtpExpires &&
    admin.resetOtpExpires.getTime() > Date.now() &&
    Date.now() - admin.resetOtpSentAt.getTime() < OTP_COOLDOWN_MS
  ) {
    res.status(429);
    throw new Error('Please wait 60 seconds before requesting another OTP.');
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  admin.resetOtpHash = hashOtp(otp);
  admin.resetOtpExpires = new Date(Date.now() + OTP_EXPIRY_MS);
  admin.resetOtpAttempts = 0;
  admin.resetOtpSentAt = new Date();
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
    admin.resetOtpSentAt = null;
    await admin.save();

    res.status(500);
    if (mailError?.code === 'EAUTH') {
      throw new Error('Email authentication failed on server. Please contact the system administrator.');
    }
    if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ENETUNREACH', 'ECONNREFUSED'].includes(mailError?.code)) {
      throw new Error('Email delivery timed out or SMTP is blocked on this hosting tier.');
    }
    throw new Error('Failed to send OTP email. Please try again later.');
  }

  res.status(200).json({
    message: genericSuccessMsg
  });
});

// @desc    Verify Gmail OTP and Reset Password
// @route   POST /api/auth/reset-password
// @access  Public
const resetPassword = asyncHandler(async (req, res) => {
  const { email, otp, newPassword } = req.body;

  if (typeof email !== 'string' || typeof newPassword !== 'string' || otp === undefined || otp === null || !email || !newPassword) {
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

  if (trimmedNew.length < MIN_NEW_PASSWORD_LENGTH) {
    res.status(400);
    throw new Error(`New password must be at least ${MIN_NEW_PASSWORD_LENGTH} characters long`);
  }

  const admin = await Admin.findOne({ email: cleanEmail, role: 'Super Admin' })
    .select('+resetOtpHash +resetOtpExpires +resetOtpAttempts +resetOtpSentAt');

  if (!admin || !admin.resetOtpHash || !admin.resetOtpExpires) {
    res.status(400);
    throw new Error('Invalid or expired OTP');
  }

  if (admin.resetOtpExpires.getTime() < Date.now()) {
    admin.resetOtpHash = null;
    admin.resetOtpExpires = null;
    admin.resetOtpAttempts = 0;
    admin.resetOtpSentAt = null;
    await admin.save();
    res.status(400);
    throw new Error('OTP has expired. Please request a new one.');
  }

  if (admin.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
    admin.resetOtpHash = null;
    admin.resetOtpExpires = null;
    admin.resetOtpAttempts = 0;
    admin.resetOtpSentAt = null;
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
      admin.resetOtpSentAt = null;
    }
    await admin.save();
    res.status(400);
    throw new Error('Invalid or expired OTP');
  }

  admin.password = await bcrypt.hash(trimmedNew, 12);
  admin.resetOtpHash = null;
  admin.resetOtpExpires = null;
  admin.resetOtpAttempts = 0;
  admin.resetOtpSentAt = null;
  admin.tokenVersion = (Number(admin.tokenVersion) || 0) + 1;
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

const cleanupCloudinaryAsset = async (assetUrl) => {
  if (!assetUrl) return;
  try {
    const parts = assetUrl.split('/upload/');
    if (parts.length === 2) {
      const pathParts = parts[1].split('/');
      const startIndex = pathParts[0].match(/^v\d+$/) ? 1 : 0;
      const publicIdWithExt = pathParts.slice(startIndex).join('/');
      const publicId = publicIdWithExt.replace(/\.[^.]+$/, '');
      if (publicId) {
        await cloudinary.uploader.destroy(publicId);
      }
    }
  } catch (cleanupErr) {
    console.error('Failed to clean up old asset from Cloudinary:', cleanupErr);
  }
};

// @desc    Upload Principal Signature
// @route   PUT /api/auth/signature
// @access  Private
const uploadSignature = asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400);
    throw new Error('Please select a signature image file to upload.');
  }

  const admin = await Admin.findById(req.admin._id);
  if (!admin) {
    res.status(404);
    throw new Error('Admin not found');
  }

  const { uploadAndOptimize } = require('../utils/cloudinaryUpload');

  // Upload new signature to branding folder without face cropping
  const uploadResult = await uploadAndOptimize(req.file.buffer, {
    folder: 'br-school/branding',
    isStudentPhoto: false
  });

  if (admin.signatureUrl) {
    await cleanupCloudinaryAsset(admin.signatureUrl);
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
    await cleanupCloudinaryAsset(admin.signatureUrl);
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
  logoutAdmin,
  getAdminProfile,
  updateAccount,
  changePassword,
  forgotPassword,
  resetPassword,
  uploadSignature,
  deleteSignature
};
