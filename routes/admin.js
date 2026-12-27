const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const { requireAuth, requireRole } = require('../middleware/auth');
const amrodSync = require('../services/amrod-sync');
const odoo = require('../services/odoo');
const {
  clip, isEmail, parseId, parsePositiveInt, likeTerm, escapeHtml,
  QUOTE_STATUSES, QUOTE_PRIORITIES, STAFF_ROLES, USERNAME_RE, passwordProblem,
} = require('../lib/security');

let transporter = null;
if (process.env.SMTP_USER && process.env.SMTP_PASS) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    secure: String(process.env.SMTP_PORT) === '465',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

router.use(requireAuth);

function quoteContactSql() {
  return `
    COALESCE(q.submitted_name, c.name) AS customer_name,
    COALESCE(q.submitted_email, c.email) AS customer_email,
    COALESCE(q.submitted_phone, c.phone) AS customer_phone,
    COALESCE(q.submitted_company, c.company) AS customer_company,
    c.address AS customer_address
  `;
}

router.get('/', (req, res) => {
  const db = req.app.locals.db;

  const stats = {
    totalQuotes: db.prepare('SELECT COUNT(*) as c FROM quotes').get().c,
    newQuotes: db.prepare("SELECT COUNT(*) as c FROM quotes WHERE status = 'new'").get().c,
    activeQuotes: db.prepare("SELECT COUNT(*) as c FROM quotes WHERE status NOT IN ('completed','cancelled')").get().c,
    totalCustomers: db.prepare('SELECT COUNT(*) as c FROM customers').get().c,
    totalProducts: db.prepare('SELECT COUNT(*) as c FROM products WHERE active = 1').get().c,
    quotesToday: db.prepare("SELECT COUNT(*) as c FROM quotes WHERE DATE(created_at) = DATE('now')").get().c,
  };

  const recentQuotes = db.prepare(`
    SELECT q.*, ${quoteContactSql()},
           u.name AS assigned_name
    FROM quotes q
    JOIN customers c ON c.id = q.customer_id
    LEFT JOIN users u ON u.id = q.assigned_to
    ORDER BY q.created_at DESC LIMIT 10
  `).all();

  const recentActivity = db.prepare(`
    SELECT a.*, q.reference
    FROM quote_activity a
    JOIN quotes q ON q.id = a.quote_id
    ORDER BY a.created_at DESC LIMIT 15
  `).all();

  res.render('admin/dashboard', {
    user: req.session.user,
    title: 'Dashboard',
    stats,
    recentQuotes,
    recentActivity,
  });
});

router.get('/quotes', (req, res) => {
  const db = req.app.locals.db;
  const status = QUOTE_STATUSES.has(req.query.status) ? req.query.status : '';
  const priority = QUOTE_PRIORITIES.has(req.query.priority) ? req.query.priority : '';
  const assigned = parseId(req.query.assigned);
  const search = clip(req.query.search, 80);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const perPage = 20;
  const offset = (page - 1) * perPage;

  let where = 'WHERE 1=1';
  const params = [];

  if (status) { where += ' AND q.status = ?'; params.push(status); }
  if (priority) { where += ' AND q.priority = ?'; params.push(priority); }
  if (assigned) { where += ' AND q.assigned_to = ?'; params.push(assigned); }
  if (search) {
    where += " AND (q.reference LIKE ? ESCAPE '\\' OR COALESCE(q.submitted_name, c.name) LIKE ? ESCAPE '\\' OR COALESCE(q.submitted_email, c.email) LIKE ? ESCAPE '\\')";
    const term = likeTerm(search);
    params.push(term, term, term);
  }

  const total = db.prepare(`
    SELECT COUNT(*) as c FROM quotes q
    JOIN customers c ON c.id = q.customer_id ${where}
  `).get(...params).c;

  const quotes = db.prepare(`
    SELECT q.*, ${quoteContactSql()},
           u.name AS assigned_name
    FROM quotes q
    JOIN customers c ON c.id = q.customer_id
    LEFT JOIN users u ON u.id = q.assigned_to
    ${where}
    ORDER BY
      CASE q.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      q.created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, perPage, offset);

  const staff = db.prepare("SELECT id, name FROM users WHERE active = 1").all();

  res.render('admin/quotes', {
    user: req.session.user,
    title: 'Quote Requests',
    quotes, staff, total,
    page, perPage,
    filters: { status, priority, assigned: assigned || '', search },
  });
});

router.get('/quotes/:id', (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  if (!id) return res.redirect('/admin/quotes');

  const quote = db.prepare(`
    SELECT q.*, ${quoteContactSql()},
           u.name AS assigned_name
    FROM quotes q
    JOIN customers c ON c.id = q.customer_id
    LEFT JOIN users u ON u.id = q.assigned_to
    WHERE q.id = ?
  `).get(id);

  if (!quote) return res.redirect('/admin/quotes');

  const items = db.prepare('SELECT * FROM quote_items WHERE quote_id = ?').all(quote.id);
  const activity = db.prepare(`
    SELECT * FROM quote_activity WHERE quote_id = ? ORDER BY created_at DESC, id DESC
  `).all(quote.id);
  const staff = db.prepare("SELECT id, name FROM users WHERE active = 1").all();

  res.render('admin/quote-detail', {
    user: req.session.user,
    title: `Quote ${quote.reference}`,
    quote, items, activity, staff,
    odooConfigured: odoo.isConfigured(),
  });
});

router.post('/quotes/:id/odoo', requireRole('admin', 'manager'), async (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  if (!id) return res.redirect('/admin/quotes');
  try {
    await odoo.pushQuote(db, id, { force: req.body.force === '1' });
  } catch (err) {
    // pushQuote records the error on the quote and in its activity history
  }
  res.redirect(`/admin/quotes/${id}`);
});

router.post('/quotes/:id/status', (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  const status = clip(req.body.status, 40);
  if (!id || !QUOTE_STATUSES.has(status)) return res.redirect('/admin/quotes');

  const quote = db.prepare('SELECT * FROM quotes WHERE id = ?').get(id);
  if (!quote) return res.redirect('/admin/quotes');

  const oldStatus = quote.status;
  db.prepare('UPDATE quotes SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(status, quote.id);

  db.prepare(`
    INSERT INTO quote_activity (quote_id, user_id, user_name, action_type, description, old_value, new_value)
    VALUES (?, ?, ?, 'status_change', ?, ?, ?)
  `).run(quote.id, req.session.user.id, req.session.user.name,
    `Status changed from "${oldStatus}" to "${status}"`, oldStatus, status);

  res.redirect(`/admin/quotes/${quote.id}`);
});

router.post('/quotes/:id/assign', (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  if (!id) return res.redirect('/admin/quotes');
  const quote = db.prepare('SELECT * FROM quotes WHERE id = ?').get(id);
  if (!quote) return res.redirect('/admin/quotes');

  const assignedTo = req.body.assigned_to ? parseId(req.body.assigned_to) : null;
  if (req.body.assigned_to && !assignedTo) return res.redirect(`/admin/quotes/${quote.id}`);
  if (assignedTo) {
    const staffUser = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(assignedTo);
    if (!staffUser) return res.redirect(`/admin/quotes/${quote.id}`);
  }

  db.prepare('UPDATE quotes SET assigned_to = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(assignedTo, quote.id);

  const assignedUser = assignedTo
    ? db.prepare('SELECT name FROM users WHERE id = ?').get(assignedTo)
    : null;

  db.prepare(`
    INSERT INTO quote_activity (quote_id, user_id, user_name, action_type, description, new_value)
    VALUES (?, ?, ?, 'assignment', ?, ?)
  `).run(quote.id, req.session.user.id, req.session.user.name,
    `Assigned to ${assignedUser ? assignedUser.name : 'Unassigned'}`,
    assignedUser ? assignedUser.name : 'Unassigned');

  res.redirect(`/admin/quotes/${quote.id}`);
});

router.post('/quotes/:id/priority', (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  const priority = clip(req.body.priority, 20);
  if (!id || !QUOTE_PRIORITIES.has(priority)) return res.redirect('/admin/quotes');
  const quote = db.prepare('SELECT * FROM quotes WHERE id = ?').get(id);
  if (!quote) return res.redirect('/admin/quotes');

  const oldPriority = quote.priority;
  db.prepare('UPDATE quotes SET priority = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(priority, quote.id);

  db.prepare(`
    INSERT INTO quote_activity (quote_id, user_id, user_name, action_type, description, old_value, new_value)
    VALUES (?, ?, ?, 'priority_change', ?, ?, ?)
  `).run(quote.id, req.session.user.id, req.session.user.name,
    `Priority changed from "${oldPriority}" to "${priority}"`, oldPriority, priority);

  res.redirect(`/admin/quotes/${quote.id}`);
});

router.post('/quotes/:id/notes', (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  const note = clip(req.body.note, 2000);
  if (!id) return res.redirect('/admin/quotes');
  if (!note) return res.redirect(`/admin/quotes/${id}`);

  db.prepare(`
    INSERT INTO quote_activity (quote_id, user_id, user_name, action_type, description)
    VALUES (?, ?, ?, 'note', ?)
  `).run(id, req.session.user.id, req.session.user.name, note);

  db.prepare('UPDATE quotes SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
  res.redirect(`/admin/quotes/${id}`);
});

router.post('/quotes/:id/email', async (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  if (!id) return res.redirect('/admin/quotes');

  const subject = clip(req.body.subject, 180);
  const body = clip(req.body.body, 5000);
  const quote = db.prepare(`
    SELECT q.*, COALESCE(q.submitted_email, c.email) AS customer_email,
           COALESCE(q.submitted_name, c.name) AS customer_name
    FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE q.id = ?
  `).get(id);

  if (!quote) return res.redirect('/admin/quotes');
  if (!subject || !body) return res.redirect(`/admin/quotes/${quote.id}`);

  const emailLog = db.prepare(`
    INSERT INTO email_log (quote_id, recipient, subject, body, status) VALUES (?, ?, ?, ?, ?)
  `);

  if (transporter) {
    try {
      await transporter.sendMail({
        from: process.env.EMAIL_FROM || 'noreply@treegrows.co.za',
        to: quote.customer_email,
        subject,
        text: body,
        html: `<p>Dear ${escapeHtml(quote.customer_name)},</p><p>${escapeHtml(body).replace(/\n/g, '<br>')}</p><p>Kind regards,<br>Tree Grows Ltd</p>`,
      });
      emailLog.run(quote.id, quote.customer_email, subject, body, 'sent');
    } catch (err) {
      emailLog.run(quote.id, quote.customer_email, subject, body, 'failed');
    }
  } else {
    emailLog.run(quote.id, quote.customer_email, subject, body, 'pending');
  }

  db.prepare(`
    INSERT INTO quote_activity (quote_id, user_id, user_name, action_type, description)
    VALUES (?, ?, ?, 'email_sent', ?)
  `).run(quote.id, req.session.user.id, req.session.user.name,
    `Email sent to ${quote.customer_email}: "${subject}"`);

  res.redirect(`/admin/quotes/${quote.id}`);
});

router.post('/quotes/:id/price', (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  if (!id) return res.redirect('/admin/quotes');
  const total = Number.parseFloat(req.body.total_estimated);
  const amount = Number.isFinite(total) && total >= 0 ? Math.min(total, 100000000) : 0;

  db.prepare('UPDATE quotes SET total_estimated = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(amount, id);

  db.prepare(`
    INSERT INTO quote_activity (quote_id, user_id, user_name, action_type, description, new_value)
    VALUES (?, ?, ?, 'price_updated', ?, ?)
  `).run(id, req.session.user.id, req.session.user.name,
    `Estimated total updated to R${amount.toFixed(2)}`,
    String(amount));

  res.redirect(`/admin/quotes/${id}`);
});

router.get('/customers', (req, res) => {
  const db = req.app.locals.db;
  const search = clip(req.query.search, 80);

  let sql = `
    SELECT c.*, COUNT(q.id) AS quote_count,
           MAX(q.created_at) AS last_quote_date
    FROM customers c
    LEFT JOIN quotes q ON q.customer_id = c.id
  `;
  const params = [];
  if (search) {
    sql += " WHERE c.name LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\' OR c.company LIKE ? ESCAPE '\\'";
    const term = likeTerm(search);
    params.push(term, term, term, term);
  }
  sql += ' GROUP BY c.id ORDER BY c.created_at DESC';

  const customers = db.prepare(sql).all(...params);

  res.render('admin/customers', {
    user: req.session.user,
    title: 'Customers',
    customers,
    search: search || '',
  });
});

router.post('/customers/:id/anonymise', requireRole('admin', 'manager'), (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  const customer = id ? db.prepare('SELECT id FROM customers WHERE id = ?').get(id) : null;
  if (!customer) return res.redirect('/admin/customers');

  db.transaction(() => {
    db.prepare(`
      UPDATE customers SET
        name = 'Deleted customer',
        email = ?,
        phone = NULL,
        company = NULL,
        address = NULL,
        notes = NULL,
        marketing_consent = 0,
        marketing_consent_at = NULL,
        anonymised_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(`deleted-${customer.id}@invalid.local`, customer.id);

    db.prepare(`
      UPDATE quotes SET
        delivery_address = NULL,
        submitted_name = 'Deleted customer',
        submitted_email = ?,
        submitted_phone = NULL,
        submitted_company = NULL,
        customer_notes = NULL,
        updated_at = CURRENT_TIMESTAMP
      WHERE customer_id = ?
    `).run(`deleted-${customer.id}@invalid.local`, customer.id);

    const quoteIds = db.prepare('SELECT id FROM quotes WHERE customer_id = ?').all(customer.id).map(q => q.id);
    const clearEmail = db.prepare('UPDATE email_log SET recipient = ? WHERE quote_id = ?');
    quoteIds.forEach(qid => clearEmail.run(`deleted-${customer.id}@invalid.local`, qid));
  })();

  res.redirect(`/admin/customers/${customer.id}`);
});

router.get('/customers/:id', (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  const customer = id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(id) : null;
  if (!customer) return res.redirect('/admin/customers');

  const quotes = db.prepare(`
    SELECT q.*, u.name AS assigned_name
    FROM quotes q LEFT JOIN users u ON u.id = q.assigned_to
    WHERE q.customer_id = ? ORDER BY q.created_at DESC
  `).all(customer.id);

  res.render('admin/customer-detail', {
    user: req.session.user,
    title: customer.name,
    customer, quotes,
  });
});

router.get('/products', (req, res) => {
  const db = req.app.locals.db;
  const search = clip(req.query.search, 80);
  const source = ['custom', 'amrod'].includes(req.query.source) ? req.query.source : '';
  const notice = clip(req.query.notice, 200) || null;
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const perPage = 50;

  let where = 'WHERE 1=1';
  const params = [];
  if (source) { where += ' AND p.source = ?'; params.push(source); }
  if (search) {
    where += " AND (p.name LIKE ? ESCAPE '\\' OR p.external_code LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')";
    const term = likeTerm(search);
    params.push(term, term, term);
  }

  const from = 'FROM products p JOIN categories c ON c.id = p.category_id';
  const total = db.prepare(`SELECT COUNT(*) AS c ${from} ${where}`).get(...params).c;
  const products = db.prepare(`
    SELECT p.*, c.name AS category_name,
           (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1) AS variant_count,
           (SELECT SUM(v.stock) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1) AS total_stock
    ${from} ${where}
    ORDER BY CASE p.source WHEN 'custom' THEN 0 ELSE 1 END, c.sort_order, p.name
    LIMIT ? OFFSET ?
  `).all(...params, perPage, (page - 1) * perPage);
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order').all();

  res.render('admin/products', {
    user: req.session.user,
    title: 'Products',
    products, categories, total, page, perPage,
    filters: { search: search || '', source: source || '' },
    notice,
    amrod: amrodSync.status(db),
  });
});

router.post('/integrations/amrod/sync', requireRole('admin', 'manager'), (req, res) => {
  const db = req.app.locals.db;
  const status = amrodSync.status(db);
  if (!status.configured) return res.redirect('/admin/products?notice=' + encodeURIComponent('Amrod is not configured yet — add the AMROD_* settings to .env.'));
  if (status.running) return res.redirect('/admin/products?notice=' + encodeURIComponent(`An Amrod ${status.running} sync is already running.`));

  amrodSync.runFullSync(db).catch(err => console.error(`[amrod] manual sync failed: ${err.message}`));
  res.redirect('/admin/products?notice=' + encodeURIComponent('Amrod sync started. Refresh this page in a minute or two to see the result.'));
});

function productPayload(body) {
  const name = clip(body.name, 180);
  const categoryId = parseId(body.category_id);
  const slugSource = clip(body.slug, 180) || name;
  const slug = slugSource.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  return {
    name,
    categoryId,
    slug,
    short_description: clip(body.short_description, 300),
    description: clip(body.description, 5000),
    min_quantity: parsePositiveInt(body.min_quantity, { min: 1, max: 100000, fallback: 1 }),
    branding_methods: JSON.stringify(clip(body.branding_methods, 500).split(',').map(s => s.trim()).filter(Boolean).slice(0, 30)),
    colours: JSON.stringify(clip(body.colours, 500).split(',').map(s => s.trim()).filter(Boolean).slice(0, 50)),
    sizes: JSON.stringify(clip(body.sizes, 500).split(',').map(s => s.trim()).filter(Boolean).slice(0, 50)),
    price_from: Math.max(Number.parseFloat(body.price_from) || 0, 0),
    featured: body.featured ? 1 : 0,
    active: body.active !== undefined ? (body.active ? 1 : 0) : 1,
  };
}

router.get('/products/new', requireRole('admin', 'manager'), (req, res) => {
  const db = req.app.locals.db;
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order').all();
  res.render('admin/product-form', {
    user: req.session.user,
    title: 'New Product',
    product: null, categories,
  });
});

router.post('/products', requireRole('admin', 'manager'), (req, res) => {
  const db = req.app.locals.db;
  const payload = productPayload(req.body);
  if (!payload.name || !payload.categoryId || !payload.slug) {
    return res.redirect('/admin/products/new');
  }

  db.prepare(`
    INSERT INTO products (category_id, name, slug, short_description, description,
      min_quantity, branding_methods, colours, sizes, price_from, featured)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    payload.categoryId, payload.name, payload.slug, payload.short_description, payload.description,
    payload.min_quantity, payload.branding_methods, payload.colours, payload.sizes,
    payload.price_from, payload.featured
  );

  res.redirect('/admin/products');
});

router.get('/products/:id/edit', requireRole('admin', 'manager'), (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  const product = id ? db.prepare('SELECT * FROM products WHERE id = ?').get(id) : null;
  if (!product) return res.redirect('/admin/products');

  const { safeJsonArray } = require('../lib/security');
  product.branding_methods = safeJsonArray(product.branding_methods);
  product.colours = safeJsonArray(product.colours);
  product.sizes = safeJsonArray(product.sizes);

  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order').all();
  res.render('admin/product-form', {
    user: req.session.user,
    title: `Edit: ${product.name}`,
    product, categories,
  });
});

router.post('/products/:id', requireRole('admin', 'manager'), (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  if (!id) return res.redirect('/admin/products');
  const payload = productPayload(req.body);
  if (!payload.name || !payload.categoryId || !payload.slug) {
    return res.redirect(`/admin/products/${id}/edit`);
  }

  db.prepare(`
    UPDATE products SET category_id=?, name=?, slug=?, short_description=?, description=?,
      min_quantity=?, branding_methods=?, colours=?, sizes=?, price_from=?, featured=?, active=?,
      updated_at=CURRENT_TIMESTAMP
    WHERE id=?
  `).run(
    payload.categoryId, payload.name, payload.slug,
    payload.short_description, payload.description,
    payload.min_quantity, payload.branding_methods, payload.colours, payload.sizes,
    payload.price_from, payload.featured, payload.active, id
  );

  res.redirect('/admin/products');
});

router.get('/staff', requireRole('admin'), (req, res) => {
  const db = req.app.locals.db;
  const staff = db.prepare('SELECT id, username, name, email, role, active, last_login, created_at FROM users ORDER BY role, name').all();
  res.render('admin/staff', {
    user: req.session.user,
    title: 'Staff Management',
    staff,
    error: clip(req.query.error, 160) || null,
  });
});

router.post('/staff', requireRole('admin'), (req, res) => {
  const db = req.app.locals.db;
  const username = clip(req.body.username, 40);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const name = clip(req.body.name, 120);
  const email = req.body.email ? isEmail(req.body.email) : null;
  const role = STAFF_ROLES.has(req.body.role) ? req.body.role : 'staff';

  if (!USERNAME_RE.test(username) || !name) {
    return res.redirect('/admin/staff?error=' + encodeURIComponent('Enter a valid username and name.'));
  }
  const problem = passwordProblem(password, username);
  if (problem) return res.redirect('/admin/staff?error=' + encodeURIComponent(problem));
  if (req.body.email && !email) {
    return res.redirect('/admin/staff?error=' + encodeURIComponent('Enter a valid email address.'));
  }

  const hash = bcrypt.hashSync(password, 12);
  try {
    db.prepare('INSERT INTO users (username, password_hash, name, email, role) VALUES (?, ?, ?, ?, ?)')
      .run(username, hash, name, email, role);
  } catch (e) {
    return res.redirect('/admin/staff?error=' + encodeURIComponent('Username already exists.'));
  }
  res.redirect('/admin/staff');
});

router.post('/staff/:id/toggle', requireRole('admin'), (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  if (!id) return res.redirect('/admin/staff');
  if (id === req.session.user.id) {
    return res.redirect('/admin/staff?error=' + encodeURIComponent('You cannot disable your own account.'));
  }

  const user = db.prepare('SELECT id, role, active FROM users WHERE id = ?').get(id);
  if (!user) return res.redirect('/admin/staff');

  if (user.active && user.role === 'admin') {
    const otherAdmins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND id != ?").get(id).c;
    if (!otherAdmins) {
      return res.redirect('/admin/staff?error=' + encodeURIComponent('Keep at least one active admin account.'));
    }
  }

  db.prepare('UPDATE users SET active = ?, session_epoch = COALESCE(session_epoch, 0) + 1 WHERE id = ?')
    .run(user.active ? 0 : 1, id);
  res.redirect('/admin/staff');
});

router.post('/staff/:id/password', requireRole('admin'), (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = id ? db.prepare('SELECT id, username FROM users WHERE id = ?').get(id) : null;
  if (!user) return res.redirect('/admin/staff');

  const problem = passwordProblem(password, user.username);
  if (problem) return res.redirect('/admin/staff?error=' + encodeURIComponent(problem));

  const hash = bcrypt.hashSync(password, 12);
  db.prepare('UPDATE users SET password_hash = ?, session_epoch = COALESCE(session_epoch, 0) + 1, failed_logins = 0, locked_until = NULL WHERE id = ?')
    .run(hash, id);
  res.redirect('/admin/staff');
});

router.get('/privacy-requests', requireRole('admin', 'manager'), (req, res) => {
  const db = req.app.locals.db;
  const requests = db.prepare(`
    SELECT p.*, u.name AS handled_name
    FROM privacy_requests p
    LEFT JOIN users u ON u.id = p.handled_by
    ORDER BY CASE p.status WHEN 'new' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, p.created_at DESC
  `).all();

  res.render('admin/privacy-requests', {
    user: req.session.user,
    title: 'Privacy Requests',
    requests,
  });
});

router.post('/privacy-requests/:id/status', requireRole('admin', 'manager'), (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  const status = req.body.status;
  if (!id || !['new', 'in_progress', 'completed'].includes(status)) {
    return res.redirect('/admin/privacy-requests');
  }

  const request = db.prepare('SELECT * FROM privacy_requests WHERE id = ?').get(id);
  if (!request) return res.redirect('/admin/privacy-requests');

  db.prepare(`
    UPDATE privacy_requests
    SET status = ?, handled_by = ?, handled_at = CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE handled_at END
    WHERE id = ?
  `).run(status, req.session.user.id, status, request.id);

  if (status === 'completed' && request.request_type === 'marketing') {
    db.prepare(`
      UPDATE customers
      SET marketing_consent = 0, marketing_consent_at = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE email = ?
    `).run(request.email);
  }

  res.redirect('/admin/privacy-requests');
});

module.exports = router;
