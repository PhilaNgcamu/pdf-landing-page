// Authentication middleware for admin routes

const SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000;

function destroySession(req, res, redirect) {
  if (!req.session) return redirect();
  req.session.destroy(() => redirect());
}

function loadSessionUser(req, res, next) {
  if (!req.session || !req.session.user) return next();

  const createdAt = req.session.createdAt || 0;
  if (!createdAt || Date.now() - createdAt > SESSION_ABSOLUTE_MS) {
    return destroySession(req, res, next);
  }

  const db = req.app.locals.db;
  const user = db.prepare(`
    SELECT id, username, name, email, role, active, session_epoch
    FROM users WHERE id = ?
  `).get(req.session.user.id);

  if (!user || !user.active || Number(user.session_epoch || 0) !== Number(req.session.user.session_epoch || 0)) {
    return destroySession(req, res, next);
  }

  req.session.user = {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    role: user.role,
    session_epoch: user.session_epoch || 0,
  };
  res.locals.user = req.session.user;
  next();
}

function wantsJson(req) {
  return req.xhr || req.path.startsWith('/api') || (req.get('accept') || '').includes('application/json');
}

function requireAuth(req, res, next) {
  if (req.session && req.session.user) {
    res.locals.user = req.session.user;
    return next();
  }
  if (wantsJson(req)) {
    return res.status(401).json({ error: 'Unauthorised' });
  }
  return res.redirect('/admin/login');
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      if (wantsJson(req)) return res.status(401).json({ error: 'Unauthorised' });
      return res.redirect('/admin/login');
    }
    if (!roles.includes(req.session.user.role)) {
      return res.status(403).render('admin/error', {
        user: req.session.user,
        title: 'Access Denied',
        message: 'You do not have permission to access this page.',
      });
    }
    res.locals.user = req.session.user;
    next();
  };
}

module.exports = { loadSessionUser, requireAuth, requireRole, SESSION_ABSOLUTE_MS };
