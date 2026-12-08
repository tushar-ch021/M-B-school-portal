const path = require('path');
const fs = require('fs');
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');
const rateLimit = require('express-rate-limit');
const connectDB = require('./config/db');
const { errorHandler } = require('./middleware/errorMiddleware');

// Resolve the React production build directory (supports both server/dist and client/dist)
const serverDistPath = path.join(__dirname, 'dist');
const clientDistPath = path.join(__dirname, '../client/dist');
const clientBuildPath = fs.existsSync(serverDistPath)
  ? serverDistPath
  : fs.existsSync(clientDistPath)
  ? clientDistPath
  : serverDistPath;

// Validate critical security environment variables immediately on load
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('CRITICAL SECURITY ERROR: JWT_SECRET must be configured and contain at least 32 characters.');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1);

// Connect to MongoDB Database
connectDB().then(async () => {
  // Start automated promotion scheduler
  const { startPromotionScheduler } = require('./utils/promotionScheduler');
  startPromotionScheduler();

  // One-time Super Admin seeding & legacy email migration (never overwrites DB password)
  const Admin = require('./models/Admin');
  const bcrypt = require('bcryptjs');

  try {
    const envEmail = process.env.ADMIN_EMAIL ? process.env.ADMIN_EMAIL.toLowerCase().trim() : '';
    const envPassword = process.env.ADMIN_PASSWORD ? process.env.ADMIN_PASSWORD.trim() : '';

    let superAdmin = await Admin.findOne({ role: 'Super Admin' });

    // Handle legacy default account if it exists without Super Admin role
    if (!superAdmin) {
      superAdmin = await Admin.findOne({ email: 'admin@mbps.com' });
      if (superAdmin && superAdmin.role !== 'Super Admin') {
        superAdmin.role = 'Super Admin';
        await superAdmin.save();
      }
    }

    if (!superAdmin) {
      if (envEmail) {
        const existingByEnvEmail = await Admin.findOne({ email: envEmail });
        if (existingByEnvEmail) {
          existingByEnvEmail.role = 'Super Admin';
          await existingByEnvEmail.save();
          console.log(`Promoted existing account ${envEmail} to Super Admin.`);
        } else if (envPassword) {
          const hashedPassword = await bcrypt.hash(envPassword, 12);
          await Admin.create({
            name: 'School Administrator',
            email: envEmail,
            password: hashedPassword,
            role: 'Super Admin'
          });
          console.log(`Initial Super Admin account seeded with email: ${envEmail}`);
        } else {
          console.warn('No Super Admin found in database and ADMIN_PASSWORD is not set for initial seeding.');
        }
      } else {
        console.warn('No Super Admin found in database and ADMIN_EMAIL is not set for initial seeding.');
      }
    } else if (
      superAdmin.email.toLowerCase().trim() === 'admin@mbps.com' &&
      envEmail &&
      envEmail !== 'admin@mbps.com'
    ) {
      // One-time migration from hardcoded default admin@mbps.com to configured Gmail
      const conflict = await Admin.findOne({ email: envEmail, _id: { $ne: superAdmin._id } });
      if (!conflict) {
        superAdmin.email = envEmail;
        await superAdmin.save();
        console.log(`Migrated Super Admin email from admin@mbps.com to ${envEmail} (existing password preserved).`);
      } else {
        console.warn(`Cannot migrate admin@mbps.com to ${envEmail}: another account already uses that email.`);
      }
    }
  } catch (err) {
    console.error('Failed to initialize or migrate Super Admin data:', err);
  }
}).catch((err) => {
  console.error('Failed to connect to MongoDB database:', err);
  process.exit(1);
});

// Configure Security Middleware with strict Content Security Policy (CSP)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "blob:", "https://res.cloudinary.com"],
      connectSrc: ["'self'", "https://api.cloudinary.com"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
const compression = require('compression');
app.use(compression());

// Build strict CORS origin allowlist
const allowedOrigins = new Set();
const registerAllowedOrigin = (rawOrigin) => {
  if (!rawOrigin || typeof rawOrigin !== 'string') return;
  try {
    const parsed = new URL(rawOrigin.trim().replace(/\/$/, ''));
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      allowedOrigins.add(parsed.origin);
    }
  } catch {
    // Ignore malformed origin values
  }
};

(process.env.CLIENT_URL || '').split(',').forEach(registerAllowedOrigin);
(process.env.ALLOWED_ORIGINS || '').split(',').forEach(registerAllowedOrigin);
registerAllowedOrigin(process.env.RENDER_EXTERNAL_URL);

const isLoopbackOrigin = (origin) => {
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
};

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser clients (same-origin requests, health probes, CLI/server requests)
    if (!origin) return callback(null, true);
    if (allowedOrigins.has(origin)) {
      return callback(null, true);
    }
    if (process.env.NODE_ENV !== 'production' && isLoopbackOrigin(origin)) {
      return callback(null, true);
    }
    const corsErr = new Error('Not allowed by CORS');
    corsErr.statusCode = 403;
    return callback(corsErr);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
}));

// Express request parser setup (allow larger JSON payload only on student endpoints for webcam photoBase64)
app.use('/api/students', express.json({ limit: '8mb' }), express.urlencoded({ extended: true, limit: '8mb' }));
app.use(express.json({ limit: '512kb' }));
app.use(express.urlencoded({ extended: true, limit: '512kb' }));

// Sanitize parsed req.body, req.query, and req.params against MongoDB operator injection
app.use(mongoSanitize());

// Set up general API request rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // Accommodates SPA navigation while mitigating automated scraping/floods
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many requests from this IP, please try again after 15 minutes.' }
});
app.use('/api/', apiLimiter);

// Serve React production static assets (CSS, JS, images, fonts, etc.) with strict MIME type headers
app.use(express.static(clientBuildPath, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
      res.setHeader('Content-Type', 'application/javascript; charset=UTF-8');
    } else if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=UTF-8');
    }
  }
}));

// Define API Route handlers
app.use('/api/config', require('./routes/configRoutes'));
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/students', require('./routes/studentRoutes'));
app.use('/api/tc', require('./routes/tcRoutes'));
app.use('/api/fees', require('./routes/feeRoutes'));
app.use('/api/attendance', require('./routes/attendanceRoutes'));
app.use('/api/certificates', require('./routes/certificateRoutes'));

// Return JSON 404 for unknown API routes before falling through to the SPA handler
app.all('/api/*', (req, res) => {
  res.status(404).json({ message: 'API route not found' });
});

// Root health-check endpoint for uptime monitoring (e.g. cron-job.org / Render)
app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

// SPA catch-all: For any GET request that doesn't match an API route or static file,
// serve the React index.html so client-side routing can handle the URL.
// This prevents 404 errors when users reload the page on routes like /students, /fees, etc.
app.get('*', (req, res, next) => {
  const indexPath = path.join(clientBuildPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    next();
  }
});

// Centralized error handling middleware (must be registered last)
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
});
