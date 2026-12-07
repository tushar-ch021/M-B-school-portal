const multer = require('multer');

// Configure in-memory storage to get buffer access for Cloudinary utility
const storage = multer.memoryStorage();

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif'
]);

const fileFilter = (req, file, cb) => {
  const mime = typeof file.mimetype === 'string' ? file.mimetype.toLowerCase().trim() : '';
  if (ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    cb(null, true);
  } else {
    const err = new Error('Invalid file type. Only JPEG, PNG, WebP, or GIF images are allowed.');
    err.statusCode = 400;
    cb(err, false);
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 15 * 1024 * 1024 // 15MB limit to accommodate raw high-res camera photos
  }
});

module.exports = upload;
