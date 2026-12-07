const mongoose = require('mongoose');

const adminSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please enter a name']
    },
    email: {
      type: String,
      required: [true, 'Please enter an email'],
      unique: true,
      trim: true,
      lowercase: true,
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        'Please enter a valid email address'
      ]
    },
    password: {
      type: String,
      required: [true, 'Please enter a password'],
      minlength: 6
    },
    resetOtpHash: {
      type: String,
      default: null,
      select: false
    },
    resetOtpExpires: {
      type: Date,
      default: null,
      select: false
    },
    resetOtpAttempts: {
      type: Number,
      default: 0,
      select: false
    },
    resetOtpSentAt: {
      type: Date,
      default: null,
      select: false
    },
    tokenVersion: {
      type: Number,
      default: 0
    },
    signatureUrl: {
      type: String,
      default: ''
    },
    phone: {
      type: String,
      trim: true,
      default: ''
    },
    role: {
      type: String,
      trim: true,
      default: 'Teacher'
    },
    assignedClass: {
      type: String,
      trim: true,
      default: ''
    },
    assignedSection: {
      type: String,
      trim: true,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model('Admin', adminSchema);
