/**
 * Magic-byte raster image validator.
 * Explicitly accepts only JPEG, PNG, WebP, and GIF buffers (rejecting SVGs, HTML, executables, etc.).
 */
const ALLOWED_BASE64_PREFIX = /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i;
const RAW_BASE64_PATTERN = /^[A-Za-z0-9+/=\s]+$/;

const detectRasterImageMime = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // Reject SVG / XML / HTML payloads masquerading as images
  const headerSnippet = buffer.subarray(0, Math.min(buffer.length, 256)).toString('utf8').trimStart().toLowerCase();
  if (headerSnippet.startsWith('<svg') || headerSnippet.startsWith('<?xml') || headerSnippet.startsWith('<html') || headerSnippet.startsWith('<!doctype')) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // GIF: GIF87a or GIF89a
  const gifSig = buffer.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return 'image/gif';
  }

  return null;
};

const validateUploadedImageBuffer = (buffer, maxBytes = 15 * 1024 * 1024) => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('Uploaded image file is empty or invalid.');
    err.statusCode = 400;
    throw err;
  }
  if (buffer.length > maxBytes) {
    const err = new Error(`Image file exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))}MB).`);
    err.statusCode = 400;
    throw err;
  }
  const detectedMime = detectRasterImageMime(buffer);
  if (!detectedMime) {
    const err = new Error('Invalid image file content. Only JPEG, PNG, WebP, or GIF images are allowed.');
    err.statusCode = 400;
    throw err;
  }
  return detectedMime;
};

const decodeAndValidateBase64Image = (base64Input, maxBytes = 8 * 1024 * 1024) => {
  if (typeof base64Input !== 'string' || !base64Input.trim()) {
    const err = new Error('Invalid base64 image payload.');
    err.statusCode = 400;
    throw err;
  }

  const trimmed = base64Input.trim();
  let rawBase64 = trimmed;
  if (trimmed.startsWith('data:')) {
    if (!ALLOWED_BASE64_PREFIX.test(trimmed)) {
      const err = new Error('Unsupported base64 image MIME type. Only JPEG, PNG, WebP, or GIF images are allowed.');
      err.statusCode = 400;
      throw err;
    }
    rawBase64 = trimmed.split(';base64,').slice(1).join(';base64,');
  }

  if (!rawBase64 || !RAW_BASE64_PATTERN.test(rawBase64)) {
    const err = new Error('Malformed base64 image payload.');
    err.statusCode = 400;
    throw err;
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  validateUploadedImageBuffer(buffer, maxBytes);
  return buffer;
};

module.exports = {
  detectRasterImageMime,
  validateUploadedImageBuffer,
  decodeAndValidateBase64Image
};
