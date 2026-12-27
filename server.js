require('dotenv').config();
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { createDatabase } = require('./database/setup');
const scheduler = require('./services/scheduler');
const { SqliteSessionStore } = require('./lib/session-store');
const { attachCsrfToken, requireSafeOrigin, requireCsrf } = require('./middleware/csrf');
const { loadSessionUser } = require('./middleware/auth');
const { isProduction, sessionSecret } = require('./lib/security');

const app = express();
const PORT = process.env.PORT || 3000;
const SECRET = sessionSecret();

if (process.env.TRUST_PROXY === '1' || isProduction()) {
  app.set('trust proxy', 1);
}

['uploads', 'logs'].forEach(dir => {
  const p = path.join(__dirname, dir);
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
});

const db = createDatabase();
app.locals.db = db;

const logStream = fs.createWriteStream(path.join(__dirname, 'logs', 'access.log'), { flags: 'a' });
app.use(morgan('combined', { stream: logStream }));
if (!isProduction()) app.use(morgan('dev'));

app.disable('x-powered-by');

if (isProduction() && process.env.FORCE_HTTPS !== 'false') {
  app.use((req, res, next) => {
    if (req.secure) return next();
    return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
  });
}

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      frameSrc: ["https://maps.google.com", "https://www.google.com", "https://maps.google.co.za"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: isProduction() ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  hsts: isProduction() ? { maxAge: 15552000, includeSubDomains: true } : false,
}));

app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.use(compression());

app.use((req, res, next) => {
  if (/^\/(\.env|database|logs|uploads|node_modules|routes|middleware|lib|services|views|scripts)(\/|$)/i.test(req.path)) {
    return res.status(404).end();
  }
  next();
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});
app.use('/api/', apiLimiter);

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

app.use(session({
  store: new SqliteSessionStore(db),
  secret: SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  name: 'tg_session',
  cookie: {
    secure: isProduction() || process.env.COOKIE_SECURE === 'true',
    httpOnly: true,
    maxAge: 30 * 60 * 1000,
    sameSite: 'lax',
  },
}));

app.use(loadSessionUser);
app.use(requireSafeOrigin);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use('/admin', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/admin', attachCsrfToken);
app.use('/admin', requireCsrf);

app.use(express.static(path.join(__dirname, 'public'), {
  dotfiles: 'deny',
  index: 'index.html',
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  },
}));
app.use('/assets', express.static(path.join(__dirname, 'assets'), {
  maxAge: '7d',
  dotfiles: 'deny',
}));

const apiRoutes = require('./routes/api');
const adminRoutes = require('./routes/admin');
const authRoutes = require('./routes/auth');

app.use('/api', apiRoutes);
app.use('/admin', authRoutes);
app.use('/admin', adminRoutes);

app.use((err, req, res, next) => {
  const timestamp = new Date().toISOString();
  const errorLog = `[${timestamp}] ${err.stack || err.message}\n`;
  fs.appendFileSync(path.join(__dirname, 'logs', 'error.log'), errorLog);
  if (!isProduction()) console.error(err.stack);

  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    if (req.path.startsWith('/api/')) return res.status(400).json({ error: 'Invalid JSON.' });
    return res.status(400).send('Invalid request.');
  }
  if (err.type === 'entity.too.large') {
    if (req.path.startsWith('/api/')) return res.status(413).json({ error: 'Request is too large.' });
    return res.status(413).send('Request is too large.');
  }

  if (req.path.startsWith('/api/')) {
    return res.status(500).json({ error: 'Internal server error' });
  }
  res.status(500).send('Internal server error');
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Endpoint not found' });
  }
  res.status(404).sendFile(path.join(__dirname, 'public', 'index.html'));
});

function warnWeakSeedPasswords() {
  const defaults = [
    ['admin', 'TreeGrows2026!'],
    ['staff1', 'Staff2026!'],
    ['manager1', 'Staff2026!'],
  ];
  for (const [username, password] of defaults) {
    const user = db.prepare('SELECT password_hash FROM users WHERE username = ?').get(username);
    if (user && bcrypt.compareSync(password, user.password_hash)) {
      console.warn(`[security] The ${username} account still uses a default seed password. Change it immediately.`);
    }
  }
}

app.listen(PORT, () => {
  console.log(`\nTree Grows Ltd server running at http://localhost:${PORT}`);
  console.log(`   Admin panel: http://localhost:${PORT}/admin`);
  console.log(`   API: http://localhost:${PORT}/api\n`);
  warnWeakSeedPasswords();
  scheduler.start(db);
});

process.on('SIGINT', () => { db.close(); process.exit(0); });
process.on('SIGTERM', () => { db.close(); process.exit(0); });
