const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const DUMMY_PASSWORD_HASH = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 12);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,40}$/;
const QUOTE_STATUSES = new Set([
  'new', 'reviewed', 'quoted', 'approved', 'in_production',
  'quality_check', 'ready', 'shipped', 'completed', 'cancelled',
]);
const QUOTE_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);
const STAFF_ROLES = new Set(['admin', 'manager', 'staff']);
const REFERENCE_RE = /^TG-\d{8}-[A-Z0-9]{4,16}$/i;

function clip(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function isEmail(value) {
  const email = clip(value, 180);
  return EMAIL_RE.test(email) ? email : null;
}

function parseId(value) {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function parsePositiveInt(value, { min = 1, max = 100000, fallback = min } = {}) {
  const n = Number.parseInt(value, 10);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function likeTerm(value, max = 80) {
  return `%${clip(value, max).replace(/[%_\\]/g, '\\$&')}%`;
}

function safeJsonArray(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(value) {
  const raw = clip(value, 2000);
  if (!raw) return null;
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch (e) {
    return null;
  }
  return null;
}

function sanitizeProductUrls(product) {
  if (!product) return product;
  if ('image_url' in product) product.image_url = safeHttpUrl(product.image_url);
  if ('branding_guide_url' in product) product.branding_guide_url = safeHttpUrl(product.branding_guide_url);
  if (Array.isArray(product.images)) {
    product.images = product.images.map(safeHttpUrl).filter(Boolean);
  }
  if (Array.isArray(product.variants)) {
    product.variants.forEach(v => { v.image_url = safeHttpUrl(v.image_url); });
  }
  if (Array.isArray(product.related)) {
    product.related.forEach(item => { item.image_url = safeHttpUrl(item.image_url); });
  }
  return product;
}

function passwordProblem(password, username) {
  if (typeof password !== 'string' || password.length < 12) {
    return 'Password must be at least 12 characters.';
  }
  if (password.length > 128) return 'Password is too long.';
  if (username && password.toLowerCase() === String(username).toLowerCase()) {
    return 'Password cannot match the username.';
  }
  return null;
}

function generateQuoteReference() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `TG-${date}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

function csrfTokensMatch(expected, received) {
  if (!expected || !received) return false;
  const a = Buffer.from(String(expected));
  const b = Buffer.from(String(received));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function requestHost(req) {
  return String(req.get('host') || '').toLowerCase();
}

function originAllowed(req) {
  const host = requestHost(req);
  if (!host) return false;

  const check = (value) => {
    if (!value) return null;
    try {
      return new URL(value).host.toLowerCase() === host;
    } catch (e) {
      return false;
    }
  };

  const originOk = check(req.get('origin'));
  if (originOk !== null) return originOk;
  const refererOk = check(req.get('referer'));
  if (refererOk !== null) return refererOk;
  return true;
}

function isProduction() {
  return process.env.NODE_ENV === 'production';
}

function sessionSecret() {
  const secret = String(process.env.SESSION_SECRET || '').trim();
  const weak = !secret || secret.length < 32 || /^(change-me|secret|password)/i.test(secret);
  if (!weak) return secret;
  if (isProduction()) {
    throw new Error('SESSION_SECRET must be set to a random string of at least 32 characters in production.');
  }
  const generated = crypto.randomBytes(48).toString('hex');
  console.warn('[security] SESSION_SECRET is missing or weak. Using a temporary development secret.');
  return generated;
}

module.exports = {
  DUMMY_PASSWORD_HASH,
  QUOTE_STATUSES,
  QUOTE_PRIORITIES,
  STAFF_ROLES,
  REFERENCE_RE,
  USERNAME_RE,
  clip,
  isEmail,
  parseId,
  parsePositiveInt,
  likeTerm,
  safeJsonArray,
  escapeHtml,
  safeHttpUrl,
  sanitizeProductUrls,
  passwordProblem,
  generateQuoteReference,
  csrfTokensMatch,
  originAllowed,
  isProduction,
  sessionSecret,
};
