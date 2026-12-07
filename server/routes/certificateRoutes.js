const express = require('express');
const router = express.Router();
const { body, param, query } = require('express-validator');
const {
  createCertificate,
  getCertificates,
  getCertificateById,
  deleteCertificate
} = require('../controllers/certificateController');
const { protect } = require('../middleware/authMiddleware');
const { validateFields } = require('../middleware/validationMiddleware');

router.use(protect);

const idParamRule = [
  param('id').isMongoId().withMessage('Invalid certificate database ID'),
  validateFields
];

router.post(
  '/',
  [
    body('studentId').notEmpty().withMessage('Student ID is required').isMongoId().withMessage('Invalid student database ID'),
    body('category')
      .isIn(['Sports', 'Annual', 'Competition', 'Academic Excellence', 'Character', 'Custom'])
      .withMessage('Valid certificate category is required'),
    body('title').isString().notEmpty().withMessage('Certificate title is required').trim(),
    body('reasonText').isString().notEmpty().withMessage('Certificate reason text is required').trim(),
    body('issueDate').optional({ checkFalsy: true }).isISO8601().withMessage('Valid issue date is required'),
    validateFields
  ],
  createCertificate
);

router.get(
  '/',
  [
    query('category').optional().isString().trim(),
    query('search').optional().isString().trim(),
    validateFields
  ],
  getCertificates
);
router.get('/:id', idParamRule, getCertificateById);
router.delete('/:id', idParamRule, deleteCertificate);

module.exports = router;
