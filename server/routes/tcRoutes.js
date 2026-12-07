const express = require('express');
const router = express.Router();
const { body, param } = require('express-validator');
const { issueTC, getTCRecords, getTCDetails } = require('../controllers/tcController');
const { protect } = require('../middleware/authMiddleware');
const { validateFields } = require('../middleware/validationMiddleware');

const tcValidationRules = [
  param('studentId').isMongoId().withMessage('Invalid student database ID'),
  body('reasonForLeaving').isString().notEmpty().withMessage('Reason for leaving is required').trim(),
  body('lastClassAttended').isString().notEmpty().withMessage('Last class attended is required').trim(),
  body('conduct').isString().notEmpty().withMessage('Conduct appraisal is required').trim(),
  body('duesCleared').isBoolean().withMessage('Dues clearance status must be boolean'),
  body('tcIssueDate').optional({ checkFalsy: true }).isISO8601().withMessage('Valid TC issue date is required'),
  body('aadharNo').optional({ checkFalsy: true }).matches(/^\d{12}$/).withMessage('Aadhar Number must be exactly 12 digits'),
  body('apaarId').optional({ checkFalsy: true }).matches(/^\d{12}$/).withMessage('APAAR ID must be exactly 12 digits'),
  body('panNumber').optional({ checkFalsy: true }).isString().trim()
];

// Issue TC
router.post('/issue/:studentId', protect, tcValidationRules, validateFields, issueTC);

// Log of all issued TCs
router.get('/records', protect, getTCRecords);

// Single TC details
router.get(
  '/:studentId',
  protect,
  [param('studentId').isMongoId().withMessage('Invalid student database ID'), validateFields],
  getTCDetails
);

module.exports = router;
