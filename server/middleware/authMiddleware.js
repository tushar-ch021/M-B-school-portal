const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const asyncHandler = require('../utils/asyncHandler');

const protect = asyncHandler(async (req, res, next) => {
  let token;

  // Retrieve token from Authorization header
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    res.status(401);
    throw new Error('Not authorized to access this resource. Token missing.');
  }

  try {
    // Verify token signature & expiration
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Fetch admin details and attach to request
    req.admin = await Admin.findById(decoded.id).select('-password');
    if (!req.admin) {
      res.status(401);
      throw new Error('Not authorized. Admin user not found.');
    }

    // Enforce RBAC: only Super Admin accounts may access portal endpoints
    if (req.admin.role !== 'Super Admin') {
      res.status(403);
      throw new Error('Forbidden. Super Admin privileges are required.');
    }

    // Verify tokenVersion so password changes, resets, email updates, and logouts revoke old JWTs
    const currentVersion = Number(req.admin.tokenVersion) || 0;
    if (typeof decoded.tv !== 'number' || decoded.tv !== currentVersion) {
      res.status(401);
      throw new Error('Session expired or invalidated. Please sign in again.');
    }

    next();
  } catch (error) {
    if (res.statusCode !== 403) {
      res.status(401);
    }
    throw new Error(error.message || 'Not authorized. Token verification failed.');
  }
});

module.exports = { protect };
