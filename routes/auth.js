const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { DUMMY_PASSWORD_HASH, clip } = require('../lib/security');

const LOCK_AFTER = 8;
const LOCK_MINUTES = 15;

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many login attempts. Please wait 15 minutes.',
});

function renderLogin(res, error) {
  return res.render('admin/login', { error, title: 'Admin Login' });
}

router.get('/login', (req, res) => {
  if (req.session && req.session.user) return res.redirect('/admin');
  res.render('admin/login', { error: null, title: 'Admin Login' });
});

router.post('/login', authLimiter, async (req, res) => {
  const db = req.app.locals.db;
  const username = clip(req.body.username, 40);
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!username || !password) {
    return renderLogin(res, 'Please enter username and password.');
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  const hash = user && user.password_hash ? user.password_hash : DUMMY_PASSWORD_HASH;
  const passwordOk = await bcrypt.compare(password, hash);

  if (user && user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    return renderLogin(res, 'Too many failed attempts. Please try again later.');
  }

  if (!user || !user.active || !passwordOk) {
    if (user) {
      const failed = (user.failed_logins || 0) + 1;
      const lockedUntil = failed >= LOCK_AFTER
        ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString()
        : null;
      db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?')
        .run(failed, lockedUntil, user.id);
    }
    return renderLogin(res, 'Invalid username or password.');
  }

  db.prepare('UPDATE users SET last_login = CURRENT_TIMESTAMP, failed_logins = 0, locked_until = NULL WHERE id = ?')
    .run(user.id);

  const csrfToken = req.session.csrfToken;
  req.session.regenerate((err) => {
    if (err) return renderLogin(res, 'Unable to start a session. Please try again.');
    req.session.csrfToken = csrfToken;
    req.session.createdAt = Date.now();
    req.session.user = {
      id: user.id,
      username: user.username,
      name: user.name,
      email: user.email,
      role: user.role,
      session_epoch: user.session_epoch || 0,
    };
    req.session.save(() => res.redirect('/admin'));
  });
});

function logout(req, res) {
  if (!req.session) return res.redirect('/admin/login');
  req.session.destroy(() => {
    res.clearCookie('tg_session');
    res.redirect('/admin/login');
  });
}

router.post('/logout', logout);
router.get('/logout', (req, res) => res.redirect('/admin'));

module.exports = router;
