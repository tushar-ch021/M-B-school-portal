const express = require('express');
const router = express.Router();
const { body, param } = require('express-validator');
const mongoSanitize = require('express-mongo-sanitize');
const {
  admitStudent,
  getStudents,
  getStudentById,
  updateStudent,
  deleteStudent,
  removeStudent,
  getRemovedStudents,
  restoreStudent,
  failStudent,
  checkSerialNo,
  getGeneratedSerialNo,
  getLastSerialNo
} = require('../controllers/studentController');
const { protect } = require('../middleware/authMiddleware');
const upload = require('../middleware/uploadMiddleware');
const { validateFields } = require('../middleware/validationMiddleware');

// Custom parser to transform stringified JSON properties and sanitize multipart form bodies
const parseMultipartJson = (req, res, next) => {
  if (typeof req.body.address === 'string') {
    const trimmed = req.body.address.trim();
    if (!trimmed) {
      req.body.address = { current: '', city: '', state: '', pincode: '' };
    } else {
      try {
        req.body.address = JSON.parse(trimmed);
      } catch (e) {
        return res.status(400).json({ message: 'Invalid address JSON format' });
      }
    }
  }
  if (req.body.previousSchool && typeof req.body.previousSchool === 'string') {
    try {
      req.body.previousSchool = JSON.parse(req.body.previousSchool);
    } catch (e) {
      return res.status(400).json({ message: 'Invalid previousSchool JSON format' });
    }
  }
  if (req.body.siblings && typeof req.body.siblings === 'string') {
    try {
      req.body.siblings = JSON.parse(req.body.siblings);
    } catch (e) {
      return res.status(400).json({ message: 'Invalid siblings JSON format' });
    }
  }
  if (req.body && typeof req.body === 'object') {
    mongoSanitize.sanitize(req.body);
  }
  next();
};

const studentIdParamRule = [
  param('id').isMongoId().withMessage('Invalid student database ID')
];

const studentValidationRules = [
  body('serialNo').isString().notEmpty().withMessage('Serial number is required').trim(),
  body('firstName').isString().notEmpty().withMessage('First name is required').trim(),
  body('lastName').optional({ checkFalsy: true }).isString().trim(),
  body('dob').notEmpty().withMessage('Date of birth is required'),
  body('gender').isIn(['Male', 'Female', 'Other']).withMessage('Gender must be Male, Female or Other'),
  body('class').isString().notEmpty().withMessage('Class is required').trim(),
  body('section').isString().notEmpty().withMessage('Section is required').trim(),
  body('academicYear')
    .isString()
    .notEmpty()
    .withMessage('Academic year is required')
    .matches(/^\d{4}-\d{4}$/)
    .withMessage('Academic year must be in format YYYY-YYYY')
    .trim(),
  body('fatherName').isString().notEmpty().withMessage('Father name is required').trim(),
  body('fatherPhone').isString().notEmpty().withMessage('Father phone is required').trim(),
  body('motherName').isString().notEmpty().withMessage('Mother name is required').trim(),

  // Optional field validators
  body('rollNo').optional({ checkFalsy: true }).isString().trim(),
  body('panNumber').optional({ checkFalsy: true }).isString().trim(),
  body('contactNo').optional({ checkFalsy: true }).isString().trim(),
  body('email').optional({ checkFalsy: true }).isEmail().withMessage('Enter a valid email address'),
  body('category').optional({ checkFalsy: true }).isIn(['General', 'OBC', 'SC', 'ST', 'EWS']).withMessage('Invalid category'),
  body('tuitionFee').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Tuition fee cannot be negative'),
  body('transportFee').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Transport fee cannot be negative'),
  body('apaarId')
    .optional({ checkFalsy: true })
    .isLength({ min: 12, max: 12 }).withMessage('APAAR ID must be exactly 12 digits')
    .isNumeric().withMessage('APAAR ID must contain numbers only'),
  body('aadharNo')
    .optional({ checkFalsy: true })
    .matches(/^\d{12}$/).withMessage('Aadhar Number must be exactly 12 digits'),

  body('address').optional(),
  body('address.current').optional({ checkFalsy: true }).isString().trim(),
  body('address.city').optional({ checkFalsy: true }).isString().trim(),
  body('address.state').optional({ checkFalsy: true }).isString().trim(),
  body('address.pincode')
    .optional({ checkFalsy: true })
    .isString()
    .trim()
    .matches(/^\d{6}$/)
    .withMessage('Pincode must be a 6-digit number')
];

// Student Index and Admission
router.route('/')
  .post(
    protect,
    upload.single('photo'),
    parseMultipartJson,
    studentValidationRules,
    validateFields,
    admitStudent
  )
  .get(protect, getStudents);

// Serial number uniqueness check, generator, and last serial lookup (must be BEFORE /:id to avoid param collision)
router.get('/check-serial', protect, checkSerialNo);
router.get('/generate-serial', protect, getGeneratedSerialNo);
router.get('/last-serial', protect, getLastSerialNo);

// Removed students listing (must be BEFORE /:id to avoid param collision)
router.get('/removed', protect, getRemovedStudents);

// Student Detail operations
router.route('/:id')
  .get(protect, studentIdParamRule, validateFields, getStudentById)
  .put(
    protect,
    studentIdParamRule,
    validateFields,
    upload.single('photo'),
    parseMultipartJson,
    studentValidationRules,
    validateFields,
    updateStudent
  )
  .delete(protect, studentIdParamRule, validateFields, deleteStudent);

// Soft-remove and restore operations
router.put(
  '/:id/remove',
  protect,
  [
    ...studentIdParamRule,
    body('reason').isString().notEmpty().withMessage('Please provide a removal reason').trim(),
    validateFields
  ],
  removeStudent
);
router.put('/:id/restore', protect, studentIdParamRule, validateFields, restoreStudent);
router.put(
  '/:id/fail',
  protect,
  [
    ...studentIdParamRule,
    body('reason').optional({ checkFalsy: true }).isString().trim(),
    body('marks').optional({ checkFalsy: true }).isString().trim(),
    validateFields
  ],
  failStudent
);

module.exports = router;
