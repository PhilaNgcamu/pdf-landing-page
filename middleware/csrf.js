const crypto = require('crypto');
const { csrfTokensMatch, originAllowed } = require('../lib/security');

function ensureCsrfToken(req) {
  if (!req.session) return null;
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  return req.session.csrfToken;
}

function attachCsrfToken(req, res, next) {
  res.locals.csrfToken = ensureCsrfToken(req);
  next();
}

function requireSafeOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (originAllowed(req)) return next();
  if (req.path.startsWith('/api') || req.xhr || req.get('accept') === 'application/json') {
    return res.status(403).json({ error: 'Request origin is not allowed.' });
  }
  return res.status(403).send('Request origin is not allowed.');
}

function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const expected = req.session && req.session.csrfToken;
  const received = (req.body && req.body._csrf) || req.get('x-csrf-token');
  if (csrfTokensMatch(expected, received)) return next();
  if (req.xhr || (req.get('accept') || '').includes('application/json')) {
    return res.status(403).json({ error: 'Invalid or missing security token.' });
  }
  if (!(req.session && req.session.user)) {
    return res.status(403).render('admin/login', {
      error: 'This sign-in form expired. Please try again.',
      title: 'Admin Login',
    });
  }
  return res.status(403).render('admin/error', {
    user: req.session.user,
    title: 'Request blocked',
    message: 'This form expired or could not be verified. Please go back, refresh the page, and try again.',
  });
}

module.exports = { attachCsrfToken, requireSafeOrigin, requireCsrf, ensureCsrfToken };
