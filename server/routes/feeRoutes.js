const express = require('express');
const router = express.Router();
const { body, param, query } = require('express-validator');
const { 
  collectFee, 
  getFeeHistoryByStudent, 
  updateStudentDues, 
  getStudentFeeSummary, 
  getDashboardStats,
  setMonthlyFeeConfig,
  getMonthlyFeeConfig,
  getClassMonthlyFeeOverview,
  getStudentMonthlyFees,
  collectMonthlyFeePayment,
  setIndividualStudentMonthlyFee
} = require('../controllers/feeController');
const { protect } = require('../middleware/authMiddleware');
const { validateFields } = require('../middleware/validationMiddleware');

const studentIdParamRule = [
  param('studentId').isMongoId().withMessage('Invalid student database ID'),
  validateFields
];

const collectFeeValidationRules = [
  body('studentId').notEmpty().withMessage('Student ID is required').isMongoId().withMessage('Invalid student database key'),
  body('academicYear').isString().notEmpty().withMessage('Academic year is required').trim(),
  body('paymentMode').isIn(['Cash', 'Cheque', 'DD', 'Online', 'UPI']).withMessage('Invalid payment mode option'),
  body('feeItems').isArray({ min: 1 }).withMessage('At least one fee item must be specified'),
  body('feeItems.*.particular').isString().notEmpty().withMessage('Particular title is required').trim(),
  body('feeItems.*.dues').isFloat({ min: 0 }).withMessage('Dues must be non-negative').toFloat(),
  body('feeItems.*.received').isFloat({ min: 0 }).withMessage('Received amount must be non-negative').toFloat()
];

// Fee collection entry
router.post('/collect', protect, collectFeeValidationRules, validateFields, collectFee);

// Student ledger logs
router.get('/student/:studentId', protect, studentIdParamRule, getFeeHistoryByStudent);

// Student single source of truth fee summary
router.get('/student/:studentId/summary', protect, studentIdParamRule, getStudentFeeSummary);

// Update student total fee / dues structure
router.put(
  '/student/:studentId/update-dues',
  protect,
  [
    param('studentId').isMongoId().withMessage('Invalid student database ID'),
    body('tuitionFee').optional().isFloat({ min: 0 }).withMessage('Tuition fee must be a non-negative number'),
    body('transportFee').optional().isFloat({ min: 0 }).withMessage('Transport fee must be a non-negative number'),
    validateFields
  ],
  updateStudentDues
);

// Dashboard aggregate statistics
router.get(
  '/dashboard-stats',
  protect,
  [
    query('className').optional().isString().trim(),
    query('section').optional().isString().trim(),
    validateFields
  ],
  getDashboardStats
);

// Monthly Fee Tracking Routes (Feature 5)
router.post(
  '/monthly/config',
  protect,
  [
    body('className').isString().notEmpty().withMessage('Class name is required').trim(),
    body('month').isString().notEmpty().withMessage('Month is required').trim(),
    body('monthIndex').isInt({ min: 1, max: 12 }).withMessage('Month index must be 1-12'),
    body('year').isInt({ min: 1900, max: 2200 }).withMessage('Year must be a valid year'),
    body('academicYear').optional().isString().trim(),
    body('amountDue').isFloat({ min: 0 }).withMessage('Fee amount must be a non-negative number'),
    validateFields
  ],
  setMonthlyFeeConfig
);

router.get(
  '/monthly/config',
  protect,
  [
    query('className').isString().notEmpty().withMessage('Class name is required').trim(),
    query('month').isString().notEmpty().withMessage('Month is required').trim(),
    query('academicYear').optional().isString().trim(),
    validateFields
  ],
  getMonthlyFeeConfig
);

router.get(
  '/monthly/class',
  protect,
  [
    query('className').isString().notEmpty().withMessage('Class name is required').trim(),
    query('month').isString().notEmpty().withMessage('Month is required').trim(),
    query('section').optional().isString().trim(),
    query('academicYear').optional().isString().trim(),
    validateFields
  ],
  getClassMonthlyFeeOverview
);

router.get(
  '/monthly/student/:studentId',
  protect,
  [
    param('studentId').isMongoId().withMessage('Invalid student database ID'),
    query('academicYear').optional().isString().trim(),
    validateFields
  ],
  getStudentMonthlyFees
);

router.put(
  '/monthly/student-fee',
  protect,
  [
    body('studentId').notEmpty().withMessage('Student ID is required').isMongoId().withMessage('Invalid student database ID'),
    body('month').isString().notEmpty().withMessage('Month is required').trim(),
    body('year').isInt({ min: 1900, max: 2200 }).withMessage('Year is required'),
    body('academicYear').optional().isString().trim(),
    body('amountDue').optional().isFloat({ min: 0 }).withMessage('Fee amount must be a non-negative number'),
    body('tuitionFee').optional().isFloat({ min: 0 }).withMessage('Tuition fee must be non-negative'),
    body('transportFee').optional().isFloat({ min: 0 }).withMessage('Transport fee must be non-negative'),
    body('otherFee').optional().isFloat({ min: 0 }).withMessage('Other fee must be non-negative'),
    body('otherFeeType').optional().isString().trim(),
    body('otherFees').optional().isArray(),
    body('otherFees.*.category').optional().isString().trim(),
    body('otherFees.*.amount').optional().isFloat({ min: 0 }).withMessage('Other fee item amount must be non-negative'),
    validateFields
  ],
  setIndividualStudentMonthlyFee
);

router.post(
  '/monthly/payment',
  protect,
  [
    body('studentId').notEmpty().withMessage('Student ID is required').isMongoId().withMessage('Invalid student database ID'),
    body('month').isString().notEmpty().withMessage('Month is required').trim(),
    body('year').isInt({ min: 1900, max: 2200 }).withMessage('Year is required'),
    body('academicYear').optional().isString().trim(),
    body('amount').isFloat({ min: 0 }).withMessage('Payment amount cannot be negative'),
    body('paymentMode').optional().isIn(['Cash', 'Cheque', 'DD', 'Online', 'UPI']).withMessage('Invalid payment mode'),
    body('tuitionPaid').optional().isFloat({ min: 0 }).withMessage('Tuition paid amount cannot be negative'),
    body('transportPaid').optional().isFloat({ min: 0 }).withMessage('Transport paid amount cannot be negative'),
    body('otherPaid').optional().isFloat({ min: 0 }).withMessage('Other paid amount cannot be negative'),
    body('carriedPaid').optional().isFloat({ min: 0 }).withMessage('Carried paid amount cannot be negative'),
    body('compensationAmount').optional().isFloat({ min: 0 }).withMessage('Compensation amount cannot be negative'),
    body('otherFeesPaid').optional().isArray(),
    body('otherFeesPaid.*.category').optional().isString().trim(),
    body('otherFeesPaid.*.paid').optional().isFloat({ min: 0 }).withMessage('Other fee paid amount cannot be negative'),
    body('carryForwardMonths').optional().isArray(),
    validateFields
  ],
  collectMonthlyFeePayment
);

module.exports = router;
