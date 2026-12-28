const env = require('./config/env');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const { v4: uuidv4 } = require('uuid');
const morgan = require('morgan');
const path = require('path');
const dotenv = require('dotenv');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;

dotenv.config();

const authRoutes = require('./routes/auth');
const churchRoutes = require('./routes/church');
const musiciansRoutes = require('./routes/musicians');
const positionsRoutes = require('./routes/positions');
const servicesRoutes = require('./routes/services');
const songsRoutes = require('./routes/songs');
const groupsRoutes = require('./routes/groups');
const notificationsRoutes = require('./routes/notifications');
const publicRoutes = require('./routes/public');
const serviceTypesRoutes = require('./routes/serviceTypes');
const communityRoutes = require('./routes/community');
const songbookRoutes = require('./routes/songbook');
const feedRoutes = require('./routes/feed');
const whatsappRoutes = require('./routes/whatsapp');
const approvalsRoutes = require('./routes/approvals');
const { startDeadlineMonitor } = require('./services/cronService');

const app = express();
const PORT = process.env.PORT || 3000;

// Trust reverse proxy exact hop count (1 = Cloudflare Tunnel / cloudflared; never 'true')
app.set('trust proxy', parseInt(process.env.TRUST_PROXY_HOPS || '1', 10));
app.set('etag', false);
app.disable('x-powered-by');

// Request ID for error correlation
app.use((req, res, next) => {
  req.requestId = uuidv4();
  res.setHeader('X-Request-Id', req.requestId);
  next();
});

// Security headers via helmet (CSP tuned for Vite build + YouTube Live embed)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: ["'self'", 'blob:', 'https:'],
        frameSrc: ["'self'", 'https://www.youtube.com', 'https://www.youtube-nocookie.com'],
        connectSrc: ["'self'", 'https:'],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);
app.use((req, res, next) => {
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// CORS configuration (allow environment specified origin, church domains, and local dev)
const allowedOrigins = process.env.CORS_ORIGIN 
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
  : ['http://localhost:3000', 'http://localhost:3030', 'http://localhost:5173', 'https://serve.creativeclicks.art'];

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps, curl, server-to-server)
    if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
}));

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(cookieParser());
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// Rate Limiting
const globalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many requests. Please slow down.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}:${String(req.body?.username || req.body?.email || '').toLowerCase()}`,
  message: { error: 'Too many login attempts. Please try again after 15 minutes.' },
});

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many webhook requests.' },
});

const publicAvailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 120, // 120 requests per 15 min
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attendance confirmation requests. Please try again in a few minutes.' },
});

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'churchflow-worship-management',
    timestamp: new Date().toISOString(),
    church: 'Jesus My Rock Church',
  });
});

// In production, serve React frontend build for /app and SPA routes
const frontendDist = path.join(__dirname, '../../frontend/dist');

// Marketing page as main root route (https://serve.creativeclicks.art/)
// Native mobile apps and /app requests always bypass marketing and go straight to the app
app.get(['/', '/landing', '/about', '/app'], (req, res, next) => {
  const userAgent = req.headers['user-agent'] || '';
  const isMobileApp = 
    req.path === '/app' || 
    req.query.platform === 'ios' || 
    req.query.platform === 'android' || 
    req.query.app === '1' || 
    userAgent.includes('ChurchFlow') ||
    userAgent.includes('StageChart') ||
    req.headers['x-requested-with'] === 'art.creativeclicks.churchflow';

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  if (isMobileApp || req.path === '/app') {
    return res.sendFile(path.join(frontendDist, 'index.html'));
  }

  res.sendFile(path.join(__dirname, '../public/landing.html'));
});
app.get(['/live-player/:videoId', '/player/:videoId', '/api/live-player/:videoId', '/api/player/:videoId'], (req, res) => {
  const rawId = req.params.videoId || '';
  const videoId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
    <meta name="referrer" content="strict-origin-when-cross-origin">
    <title>Jesus My Rock Live</title>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 100%; height: 100%; background: #000; overflow: hidden; }
      .player-box { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }
      iframe { width: 100%; height: 100%; border: 0; }
    </style>
  </head>
  <body>
    <div class="player-box">
      <iframe
        id="ytplayer"
        type="text/html"
        src="https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&enablejsapi=1&rel=0&modestbranding=1&origin=https://serve.creativeclicks.art"
        frameborder="0"
        referrerpolicy="strict-origin-when-cross-origin"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen>
      </iframe>
    </div>
  </body>
</html>`);
});

// Explicit MP4 video tour route with HTTP 206 Byte-Range streaming support
app.get('/ChurchFlow_vs.mp4', (req, res) => {
  const publicVideoPath = path.join(__dirname, '../public/ChurchFlow_vs.mp4');
  const rootVideoPath = path.join(__dirname, '../../ChurchFlow_vs.mp4');
  const fs = require('fs');
  const videoPath = fs.existsSync(publicVideoPath) ? publicVideoPath : rootVideoPath;

  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(videoPath, { acceptRanges: true, cacheControl: false });
});

// Explicit APK download route with strict no-cache headers
app.get(['/churchflow.apk', '/churchflow-latest.apk', '/churchflow-v1.3.0.apk', '/churchflow-v1.4.0.apk', '/servesync.apk'], (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="ChurchFlow-v1.4.0.apk"');
  res.sendFile(path.join(__dirname, '../public/churchflow.apk'));
});

// Musician-facing token URL routes to public HTML view
app.get('/avail/:token', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/avail.html'));
});

// Public volunteer onboarding link (accessible without login)
app.get(['/join', '/volunteer-join', '/register-member'], (req, res) => {
  res.sendFile(path.join(__dirname, '../public/join.html'));
});

// Serve public static assets (with index: false so index.html never overrides /)
app.use(express.static(path.join(__dirname, '../public'), {
  index: false,
  etag: true,
  lastModified: true,
  acceptRanges: true,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.mp4')) {
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return;
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    if (filePath.includes(path.join('public', 'uploads'))) {
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }
  }
}));

// Never cache API responses (live server data only)
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// API Routes with rate limiters
app.use('/api', globalApiLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/refresh', authLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/public', publicAvailLimiter, publicRoutes);
app.use('/api/church', churchRoutes);
app.use('/api/musicians', musiciansRoutes);
app.use('/api/positions', positionsRoutes);
app.use('/api/services', servicesRoutes);
app.use('/api/songs', songsRoutes);
app.use('/api/groups', groupsRoutes);
app.use('/api/ministries', groupsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/service-types', serviceTypesRoutes);
app.use('/api/community', communityRoutes);
app.use('/api/songbook', songbookRoutes);
app.use('/api/feed', feedRoutes);
app.use('/api/whatsapp', webhookLimiter, whatsappRoutes);
app.use('/api/approvals', approvalsRoutes);

// Serve hashed static assets with caching, but never index.html on root
app.use(express.static(frontendDist, {
  index: false,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));

app.get('*', (req, res, next) => {
  if (req.url.startsWith('/api/') || req.url.startsWith('/avail/')) {
    return next();
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  const indexPath = path.join(frontendDist, 'index.html');
  res.sendFile(indexPath, (err) => {
    if (err) {
      res.status(200).send(`
        <!DOCTYPE html>
        <html>
        <head><title>ChurchFlow — Worship Ministry OS</title><meta name="viewport" content="width=device-width, initial-scale=1"></head>
        <body style="font-family: sans-serif; background: #ffffff; color: #0f172a; padding: 40px; text-align: center;">
          <h2>ChurchFlow Worship Management API is running!</h2>
        </body>
        </html>
      `);
    }
  });
});

// Central error handling middleware (never leaks stack traces or PG errors)
app.use((err, req, res, next) => {
  const requestId = req.requestId || uuidv4();
  console.error(`[Error ${requestId}]`, err.message, err.stack);
  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ error: 'Malformed JSON payload', requestId });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload too large (max 100kb)', requestId });
  }
  res.status(err.statusCode || 500).json({ error: 'Internal Server Error', requestId });
});

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`ServeSync API running on http://localhost:${PORT}`);
    console.log(`Musician link preview: http://localhost:${PORT}/avail/<token>`);
    
    // Start background deadline monitoring
    startDeadlineMonitor(15);
  });
}

module.exports = app;
