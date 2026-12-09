const express = require('express');
const router = express.Router();
const odoo = require('../services/odoo');

function parseProductJson(p) {
  p.branding_methods = JSON.parse(p.branding_methods || '[]');
  p.colours = JSON.parse(p.colours || '[]');
  p.sizes = JSON.parse(p.sizes || '[]');
  if ('images' in p) p.images = JSON.parse(p.images || '[]');
  return p;
}

// ── Helper: generate quote reference  TG-YYYYMMDD-XXXX ──
function generateReference() {
  const d = new Date();
  const date = d.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `TG-${date}-${rand}`;
}

// ════════════════════════════════════════
//  CATEGORIES
// ════════════════════════════════════════

router.get('/categories', (req, res) => {
  const db = req.app.locals.db;
  const categories = db.prepare(`
    SELECT c.id, c.name, c.slug, c.description, c.icon
    FROM categories c
    WHERE c.active = 1 AND EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.active = 1)
    ORDER BY c.sort_order
  `).all();
  res.json(categories);
});

// ════════════════════════════════════════
//  PRODUCTS
// ════════════════════════════════════════

// Paginated: the Amrod range runs to thousands of products. Total count is in X-Total-Count.
router.get('/products', (req, res) => {
  const db = req.app.locals.db;
  const { category, search, featured, source } = req.query;
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 48, 1), 100);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

  let where = 'WHERE p.active = 1';
  const params = [];

  if (category) {
    where += ' AND c.slug = ?';
    params.push(category);
  }
  if (search) {
    where += ' AND (p.name LIKE ? OR p.short_description LIKE ? OR c.name LIKE ? OR p.external_code LIKE ?)';
    const term = `%${search}%`;
    params.push(term, term, term, term);
  }
  if (featured === '1') {
    where += ' AND p.featured = 1';
  }
  if (source) {
    where += ' AND p.source = ?';
    params.push(source);
  }

  const from = 'FROM products p JOIN categories c ON c.id = p.category_id';
  const total = db.prepare(`SELECT COUNT(*) AS c ${from} ${where}`).get(...params).c;

  const products = db.prepare(`
    SELECT p.id, p.name, p.slug, p.short_description, p.image_url, p.min_quantity, p.branding_methods,
           p.colours, p.sizes, p.price_from, p.featured, p.source, p.external_code, p.brand,
           c.name AS category_name, c.slug AS category_slug,
           (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1) AS variant_count
    ${from}
    ${where}
    ORDER BY p.featured DESC, CASE p.source WHEN 'custom' THEN 0 ELSE 1 END, c.sort_order, p.name
    LIMIT ? OFFSET ?
  `).all(...params, limit, (page - 1) * limit);

  products.forEach(parseProductJson);
  res.set('X-Total-Count', String(total));
  res.json(products);
});

router.get('/products/:slug', (req, res) => {
  const db = req.app.locals.db;
  const product = db.prepare(`
    SELECT p.*, c.name AS category_name, c.slug AS category_slug
    FROM products p
    JOIN categories c ON c.id = p.category_id
    WHERE p.slug = ? AND p.active = 1
  `).get(req.params.slug);

  if (!product) return res.status(404).json({ error: 'Product not found' });

  parseProductJson(product);
  product.variants = db.prepare(`
    SELECT full_code, colour, colour_code, size, image_url, price, stock
    FROM product_variants WHERE product_id = ? AND active = 1 ORDER BY colour, id
  `).all(product.id);

  // Related products in same category
  const related = db.prepare(`
    SELECT id, name, slug, short_description, price_from, image_url
    FROM products
    WHERE category_id = ? AND id != ? AND active = 1
    ORDER BY RANDOM() LIMIT 3
  `).all(product.category_id, product.id);

  res.json({ ...product, related });
});

// ════════════════════════════════════════
//  QUOTE SUBMISSION (public)
// ════════════════════════════════════════

router.post('/quotes', (req, res) => {
  const db = req.app.locals.db;
  const { customer, items, delivery_address, required_date, notes } = req.body;

  if (!customer || !customer.name || !customer.email) {
    return res.status(400).json({ error: 'Customer name and email are required.' });
  }
  if (!items || !items.length) {
    return res.status(400).json({ error: 'At least one item is required.' });
  }

  const result = db.transaction(() => {
    // Upsert customer
    let cust = db.prepare('SELECT id FROM customers WHERE email = ?').get(customer.email);
    if (!cust) {
      const ins = db.prepare(
        'INSERT INTO customers (name, email, phone, company, address) VALUES (?, ?, ?, ?, ?)'
      ).run(customer.name, customer.email, customer.phone || null, customer.company || null, customer.address || null);
      cust = { id: ins.lastInsertRowid };
    } else {
      db.prepare('UPDATE customers SET name=?, phone=?, company=?, updated_at=CURRENT_TIMESTAMP WHERE id=?')
        .run(customer.name, customer.phone || null, customer.company || null, cust.id);
    }

    // Create quote
    const reference = generateReference();
    const quote = db.prepare(`
      INSERT INTO quotes (reference, customer_id, delivery_address, required_date, customer_notes)
      VALUES (?, ?, ?, ?, ?)
    `).run(reference, cust.id, delivery_address || null, required_date || null, notes || null);

    const quoteId = quote.lastInsertRowid;

    // Insert items
    const insertItem = db.prepare(`
      INSERT INTO quote_items (quote_id, product_id, product_name, variant_code, quantity, colour, size, branding_method, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of items) {
      insertItem.run(
        quoteId,
        item.product_id || null,
        item.product_name || 'Custom Item',
        item.variant_code ? String(item.variant_code).trim().toUpperCase().slice(0, 64) : null,
        item.quantity || 1,
        item.colour || null,
        item.size || null,
        item.branding_method || null,
        item.notes || null
      );
    }

    // Activity log
    db.prepare(`
      INSERT INTO quote_activity (quote_id, action_type, description)
      VALUES (?, 'created', ?)
    `).run(quoteId, `Quote ${reference} submitted by ${customer.name} (${customer.email})`);

    return { quoteId, reference };
  })();

  if (odoo.isConfigured() && process.env.ODOO_PUSH_ON_SUBMIT !== 'false') {
    // Failures are recorded on the quote; staff can retry from the admin panel
    odoo.pushQuote(db, result.quoteId).catch(err => console.error(`[odoo] ${result.reference}: ${err.message}`));
  }

  res.status(201).json({
    success: true,
    reference: result.reference,
    message: `Thank you! Your quote reference is ${result.reference}. We'll be in touch within 24 hours.`,
  });
});

// Track a quote by reference (public)
router.get('/quotes/track/:reference', (req, res) => {
  const db = req.app.locals.db;
  const quote = db.prepare(`
    SELECT q.reference, q.status, q.created_at, q.updated_at,
           c.name AS customer_name
    FROM quotes q
    JOIN customers c ON c.id = q.customer_id
    WHERE q.reference = ?
  `).get(req.params.reference);

  if (!quote) return res.status(404).json({ error: 'Quote not found' });

  const statusLabels = {
    new: 'Received — Awaiting Review',
    reviewed: 'Under Review',
    quoted: 'Quotation Sent',
    approved: 'Approved — Preparing',
    in_production: 'In Production',
    quality_check: 'Quality Check',
    ready: 'Ready for Collection / Shipping',
    shipped: 'Shipped',
    completed: 'Completed',
    cancelled: 'Cancelled',
  };

  res.json({
    reference: quote.reference,
    status: quote.status,
    status_label: statusLabels[quote.status] || quote.status,
    submitted: quote.created_at,
    last_updated: quote.updated_at,
  });
});

// ════════════════════════════════════════
//  GEMINI AI CHAT PROXY (keeps API key server-side)
// ════════════════════════════════════════

router.post('/chat', async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Gemini API key not configured.' });
  }

  const { messages, systemPrompt } = req.body;
  if (!messages || !messages.length) {
    return res.status(400).json({ error: 'Messages are required.' });
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
          contents: messages,
          generationConfig: { maxOutputTokens: 256, temperature: 0.7 },
        }),
      }
    );

    const data = await response.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Failed to reach Gemini API.' });
  }
});

module.exports = router;
