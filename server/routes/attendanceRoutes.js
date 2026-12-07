const express = require('express');
const router = express.Router();
const { body, param, query } = require('express-validator');
const {
  markStudentAttendanceBulk,
  getClassAttendanceByDate,
  getStudentAttendanceHistory,
  markStaffAttendanceBulk,
  getStaffAttendanceByDate,
  addStaffMember,
  getMonthWiseAttendance,
  getClassMonthlyRegister
} = require('../controllers/attendanceController');
const { protect } = require('../middleware/authMiddleware');
const { validateFields } = require('../middleware/validationMiddleware');

// All attendance routes require admin authentication
router.use(protect);

// Month-wise Attendance Route (Single Student or Staff)
router.get(
  '/monthly',
  [
    query('id').notEmpty().withMessage('Target ID is required').isMongoId().withMessage('Invalid target ID'),
    query('type').optional().isIn(['student', 'staff']).withMessage('Invalid attendance type'),
    query('month').optional().isInt({ min: 1, max: 12 }).withMessage('Invalid month parameter'),
    query('year').optional().isInt({ min: 1900, max: 2200 }).withMessage('Invalid year parameter'),
    validateFields
  ],
  getMonthWiseAttendance
);

// Class Month-wise Attendance Matrix Register
router.get(
  '/student/class/monthly',
  [
    query('class').isString().notEmpty().withMessage('Class parameter is required').trim(),
    query('section').isString().notEmpty().withMessage('Section parameter is required').trim(),
    query('month').optional().isInt({ min: 1, max: 12 }).withMessage('Invalid month parameter'),
    query('year').optional().isInt({ min: 1900, max: 2200 }).withMessage('Invalid year parameter'),
    validateFields
  ],
  getClassMonthlyRegister
);

// Student Attendance Routes
router.post(
  '/student/bulk',
  [
    body('date').notEmpty().withMessage('Date is required').isISO8601().withMessage('Valid date format is required'),
    body('class').isString().notEmpty().withMessage('Class is required').trim(),
    body('section').isString().notEmpty().withMessage('Section is required').trim(),
    body('records').isArray({ min: 1 }).withMessage('Records must be a non-empty array'),
    body('records.*.studentId').notEmpty().withMessage('Student ID is required for each record').isMongoId().withMessage('Invalid student ID'),
    body('records.*.status').isIn(['Present', 'Absent', 'Leave']).withMessage('Status must be Present, Absent or Leave'),
    body('records.*.remark').optional().isString().trim(),
    validateFields
  ],
  markStudentAttendanceBulk
);

router.get(
  '/student/class',
  [
    query('class').isString().notEmpty().withMessage('Class parameter is required').trim(),
    query('section').isString().notEmpty().withMessage('Section parameter is required').trim(),
    query('date').notEmpty().withMessage('Date parameter is required').isISO8601().withMessage('Valid date format is required'),
    validateFields
  ],
  getClassAttendanceByDate
);

router.get(
  '/student/:studentId/history',
  [
    param('studentId').isMongoId().withMessage('Invalid student ID'),
    query('startDate').optional({ checkFalsy: true }).isISO8601().withMessage('Invalid startDate format'),
    query('endDate').optional({ checkFalsy: true }).isISO8601().withMessage('Invalid endDate format'),
    validateFields
  ],
  getStudentAttendanceHistory
);

// Staff Attendance Routes (Feature 2)
router.post(
  '/staff/bulk',
  [
    body('date').notEmpty().withMessage('Date is required').isISO8601().withMessage('Valid date format is required'),
    body('records').isArray({ min: 1 }).withMessage('Records must be a non-empty array'),
    body('records.*.staffId').notEmpty().withMessage('Staff ID is required for each record').isMongoId().withMessage('Invalid staff ID'),
    body('records.*.status').isIn(['Present', 'Absent', 'Leave']).withMessage('Status must be Present, Absent or Leave'),
    body('records.*.remark').optional().isString().trim(),
    validateFields
  ],
  markStaffAttendanceBulk
);

router.get(
  '/staff',
  [
    query('date').notEmpty().withMessage('Date parameter is required').isISO8601().withMessage('Valid date format is required'),
    validateFields
  ],
  getStaffAttendanceByDate
);

router.post(
  '/staff',
  [
    body('name').isString().notEmpty().withMessage('Staff name is required').trim(),
    body('email').optional({ checkFalsy: true }).isEmail().withMessage('Valid email format is required'),
    body('phone').optional({ checkFalsy: true }).isString().trim(),
    body('role').optional({ checkFalsy: true }).isString().trim(),
    body('assignedClass').optional({ checkFalsy: true }).isString().trim(),
    body('assignedSection').optional({ checkFalsy: true }).isString().trim(),
    validateFields
  ],
  addStaffMember
);

module.exports = router;
