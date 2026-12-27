const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const odoo = require('../services/odoo');
const {
  clip, isEmail, parseId, parsePositiveInt, likeTerm, safeJsonArray,
  sanitizeProductUrls, generateQuoteReference, REFERENCE_RE, safeHttpUrl,
} = require('../lib/security');

const PRIVACY_NOTICE_VERSION = '2026-12-27';
const PRIVACY_REQUEST_TYPES = new Set(['access', 'correction', 'deletion', 'objection', 'marketing']);
const CHAT_SYSTEM_PROMPT = [
  'You are a friendly, helpful customer assistant for Tree Grows Ltd, a South African company offering printing, branding, promotional products, and graduation gowns (purchase & rental).',
  'Products & categories: Printing (business cards, flyers, posters, brochures, banners); Branded Apparel; Promotional Gifts; Graduation Gowns (purchase and rental); Signage; Packaging.',
  'Keep answers short (2-3 sentences max). Be warm and professional. Use Rands (R) for prices. If asked about specific pricing, give the "from" price and explain final price depends on quantity, branding method, and customisation.',
  'Always encourage them to request a free quote. If asked something unrelated to Tree Grows, politely redirect.',
  'Contact: WhatsApp 067 162 5266, email treegrowsltd@gmail.com.',
  'Do not ask for passwords, payment card numbers, or identity document numbers.',
].join(' ');

const quoteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many quote requests. Please try again later.' },
});
const privacyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many privacy requests. Please try again later.' },
});
const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many chat messages. Please try again later.' },
});
const trackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tracking requests. Please try again later.' },
});

function parseProductJson(p) {
  p.branding_methods = safeJsonArray(p.branding_methods);
  p.colours = safeJsonArray(p.colours);
  p.sizes = safeJsonArray(p.sizes);
  if ('images' in p) p.images = safeJsonArray(p.images);
  return sanitizeProductUrls(p);
}

function sanitizeChatMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) return null;
  const cleaned = [];
  for (const message of messages.slice(-16)) {
    const role = message && message.role === 'model' ? 'model' : 'user';
    const text = message && Array.isArray(message.parts) && message.parts[0] && typeof message.parts[0].text === 'string'
      ? message.parts[0].text.trim().slice(0, 1000)
      : '';
    if (!text) continue;
    cleaned.push({ role, parts: [{ text }] });
  }
  return cleaned.length ? cleaned : null;
}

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

router.get('/products', (req, res) => {
  const db = req.app.locals.db;
  const category = clip(req.query.category, 80);
  const search = clip(req.query.search, 80);
  const featured = req.query.featured === '1';
  const source = clip(req.query.source, 20);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 48, 1), 100);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

  let where = 'WHERE p.active = 1';
  const params = [];

  if (category) {
    where += ' AND c.slug = ?';
    params.push(category);
  }
  if (search) {
    where += " AND (p.name LIKE ? ESCAPE '\\' OR p.short_description LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR p.external_code LIKE ? ESCAPE '\\')";
    const term = likeTerm(search);
    params.push(term, term, term, term);
  }
  if (featured) where += ' AND p.featured = 1';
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

router.get('/products/id/:id', (req, res) => {
  const db = req.app.locals.db;
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Product not found' });

  const product = db.prepare(`
    SELECT p.id, p.name, p.slug, p.image_url, p.images, p.min_quantity, p.price_from, p.external_code
    FROM products p
    WHERE p.id = ? AND p.active = 1
  `).get(id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  parseProductJson(product);
  if (!product.image_url && product.images && product.images.length) product.image_url = product.images[0];
  product.variants = db.prepare(`
    SELECT full_code, colour, size, image_url, price
    FROM product_variants WHERE product_id = ? AND active = 1
  `).all(product.id);
  sanitizeProductUrls(product);
  res.json(product);
});

router.get('/products/:slug', (req, res) => {
  const db = req.app.locals.db;
  const slug = clip(req.params.slug, 160);
  const product = db.prepare(`
    SELECT p.id, p.name, p.slug, p.short_description, p.description, p.image_url, p.images,
           p.min_quantity, p.branding_methods, p.colours, p.sizes, p.price_from, p.featured,
           p.source, p.external_code, p.brand, p.branding_guide_url, p.category_id,
           c.name AS category_name, c.slug AS category_slug
    FROM products p
    JOIN categories c ON c.id = p.category_id
    WHERE p.slug = ? AND p.active = 1
  `).get(slug);

  if (!product) return res.status(404).json({ error: 'Product not found' });

  parseProductJson(product);
  product.variants = db.prepare(`
    SELECT full_code, colour, colour_code, size, image_url, price, stock
    FROM product_variants WHERE product_id = ? AND active = 1 ORDER BY colour, id
  `).all(product.id);

  const related = db.prepare(`
    SELECT id, name, slug, short_description, price_from, image_url
    FROM products
    WHERE category_id = ? AND id != ? AND active = 1
    ORDER BY RANDOM() LIMIT 3
  `).all(product.category_id, product.id);
  related.forEach(item => { item.image_url = safeHttpUrl(item.image_url); });

  sanitizeProductUrls(product);
  res.json({ ...product, related });
});

router.post('/quotes', quoteLimiter, (req, res) => {
  const db = req.app.locals.db;
  const body = req.body || {};
  const customerIn = body.customer && typeof body.customer === 'object' ? body.customer : {};
  const name = clip(customerIn.name, 120);
  const email = isEmail(customerIn.email);
  const phone = clip(customerIn.phone, 40) || null;
  const company = clip(customerIn.company, 120) || null;
  const address = clip(customerIn.address, 300) || null;
  const deliveryAddress = clip(body.delivery_address, 300) || address;
  const requiredDate = clip(body.required_date, 20) || null;
  const notes = clip(body.notes, 2000) || null;
  const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];

  if (!name || !email) {
    return res.status(400).json({ error: 'Customer name and email are required.' });
  }
  if (!items.length) {
    return res.status(400).json({ error: 'At least one item is required.' });
  }
  if (body.privacy_accepted !== true) {
    return res.status(400).json({ error: 'Please confirm you have read the privacy notice.' });
  }
  if (requiredDate && !/^\d{4}-\d{2}-\d{2}$/.test(requiredDate)) {
    return res.status(400).json({ error: 'Please enter a valid required date.' });
  }

  const marketingConsent = body.marketing_consent === true ? 1 : 0;

  const result = db.transaction(() => {
    let cust = db.prepare('SELECT id, marketing_consent FROM customers WHERE email = ?').get(email);
    if (!cust) {
      const ins = db.prepare(`
        INSERT INTO customers (
          name, email, phone, company, address,
          marketing_consent, marketing_consent_at, privacy_notice_version, privacy_accepted_at
        ) VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP END, ?, CURRENT_TIMESTAMP)
      `).run(
        name, email, phone, company, address,
        marketingConsent, marketingConsent, PRIVACY_NOTICE_VERSION
      );
      cust = { id: ins.lastInsertRowid };
    } else {
      db.prepare(`
        UPDATE customers SET
          marketing_consent=CASE WHEN ? = 1 THEN 1 ELSE marketing_consent END,
          marketing_consent_at=CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE marketing_consent_at END,
          privacy_notice_version=?, privacy_accepted_at=CURRENT_TIMESTAMP,
          updated_at=CURRENT_TIMESTAMP
        WHERE id=?
      `).run(marketingConsent, marketingConsent, PRIVACY_NOTICE_VERSION, cust.id);
    }

    let reference = generateQuoteReference();
    for (let i = 0; i < 5; i++) {
      const exists = db.prepare('SELECT 1 FROM quotes WHERE reference = ?').get(reference);
      if (!exists) break;
      reference = generateQuoteReference();
    }

    const quote = db.prepare(`
      INSERT INTO quotes (
        reference, customer_id, delivery_address, required_date, customer_notes,
        privacy_notice_version, privacy_accepted_at, marketing_consent,
        submitted_name, submitted_email, submitted_phone, submitted_company
      ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?)
    `).run(
      reference, cust.id, deliveryAddress, requiredDate, notes, PRIVACY_NOTICE_VERSION, marketingConsent,
      name, email, phone, company
    );

    const quoteId = quote.lastInsertRowid;
    const insertItem = db.prepare(`
      INSERT INTO quote_items (quote_id, product_id, product_name, variant_code, quantity, colour, size, branding_method, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const productId = parseId(item.product_id);
      insertItem.run(
        quoteId,
        productId,
        clip(item.product_name, 180) || 'Custom Item',
        item.variant_code ? clip(item.variant_code, 64).toUpperCase() : null,
        parsePositiveInt(item.quantity, { min: 1, max: 100000, fallback: 1 }),
        clip(item.colour, 80) || null,
        clip(item.size, 80) || null,
        clip(item.branding_method, 80) || null,
        clip(item.notes, 500) || null
      );
    }

    db.prepare(`
      INSERT INTO quote_activity (quote_id, action_type, description)
      VALUES (?, 'created', ?)
    `).run(quoteId, `Quote ${reference} submitted by ${name} (${email})`);

    return { quoteId, reference };
  })();

  if (odoo.isConfigured() && process.env.ODOO_PUSH_ON_SUBMIT !== 'false') {
    odoo.pushQuote(db, result.quoteId).catch(err => console.error(`[odoo] ${result.reference}: ${err.message}`));
  }

  res.status(201).json({
    success: true,
    reference: result.reference,
    message: `Thank you! Your quote reference is ${result.reference}. We'll be in touch within 24 hours.`,
  });
});

router.get('/quotes/track/:reference', trackLimiter, (req, res) => {
  const db = req.app.locals.db;
  const reference = clip(req.params.reference, 32).toUpperCase();
  if (!REFERENCE_RE.test(reference)) {
    return res.status(404).json({ error: 'Quote not found' });
  }

  const quote = db.prepare(`
    SELECT q.reference, q.status, q.created_at, q.updated_at
    FROM quotes q
    WHERE q.reference = ?
  `).get(reference);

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

router.post('/chat', chatLimiter, async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'Chat is not available right now.' });
  }

  const messages = sanitizeChatMessages(req.body && req.body.messages);
  if (!messages) {
    return res.status(400).json({ error: 'Messages are required.' });
  }

  try {
    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: CHAT_SYSTEM_PROMPT }] },
          contents: messages,
          generationConfig: { maxOutputTokens: 256, temperature: 0.7 },
        }),
        signal: AbortSignal.timeout(15000),
      }
    );

    const data = await response.json();
    const reply = data && data.candidates && data.candidates[0] && data.candidates[0].content
      && data.candidates[0].content.parts && data.candidates[0].content.parts[0]
      && data.candidates[0].content.parts[0].text;

    if (!reply) return res.status(502).json({ error: 'Failed to reach Gemini API.' });
    res.json({ reply: String(reply).slice(0, 2000) });
  } catch (err) {
    res.status(502).json({ error: 'Failed to reach Gemini API.' });
  }
});

router.post('/privacy-requests', privacyLimiter, (req, res) => {
  const db = req.app.locals.db;
  const name = clip(req.body && req.body.name, 120);
  const email = isEmail(req.body && req.body.email);
  const requestType = clip(req.body && req.body.request_type, 40);
  const details = clip(req.body && req.body.details, 2000);

  if (!name || !email) {
    return res.status(400).json({ error: 'Name and email are required.' });
  }
  if (!PRIVACY_REQUEST_TYPES.has(requestType)) {
    return res.status(400).json({ error: 'Please choose a valid privacy request.' });
  }

  db.prepare(`
    INSERT INTO privacy_requests (name, email, request_type, details)
    VALUES (?, ?, ?, ?)
  `).run(name, email, requestType, details || null);

  res.status(201).json({ success: true });
});

module.exports = router;
