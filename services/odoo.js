// Sends website quote requests into Odoo as draft quotations (sale.order).
// ODOO_API=json2 (default) uses the JSON-2 API from Odoo 19+; ODOO_API=jsonrpc supports older versions.
// External API access needs an Odoo "Custom" plan on Odoo Online (or Odoo.sh / self-hosted).

class OdooError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OdooError';
  }
}

const apiMode = () => (process.env.ODOO_API || 'json2').toLowerCase();
const baseUrl = () => String(process.env.ODOO_URL || '').replace(/\/$/, '');

function isConfigured() {
  if (!process.env.ODOO_URL || !process.env.ODOO_API_KEY) return false;
  return apiMode() !== 'jsonrpc' || Boolean(process.env.ODOO_DB && process.env.ODOO_LOGIN);
}

// ── Transports ──

async function json2(model, method, params) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    Authorization: `bearer ${process.env.ODOO_API_KEY}`,
    'User-Agent': 'TreeGrowsWebsite/1.0',
  };
  if (process.env.ODOO_DB) headers['X-Odoo-Database'] = process.env.ODOO_DB;

  const res = await fetch(`${baseUrl()}/json/2/${model}/${method}`, {
    method: 'POST', headers, body: JSON.stringify(params), signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!res.ok) {
    const reason = (data && (data.message || (data.error && data.error.message))) || text.slice(0, 200) || `HTTP ${res.status}`;
    throw new OdooError(`Odoo ${model}.${method} failed (HTTP ${res.status}): ${reason}`);
  }
  return data;
}

let legacyUid = null;

async function jsonrpc(service, method, args) {
  const res = await fetch(`${baseUrl()}/jsonrpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service, method, args }, id: Date.now() }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json();
  if (data.error) {
    const reason = (data.error.data && data.error.data.message) || data.error.message;
    throw new OdooError(`Odoo ${service}.${method} failed: ${reason}`);
  }
  return data.result;
}

async function executeKw(model, method, args, kwargs = {}) {
  const { ODOO_DB: db, ODOO_LOGIN: login, ODOO_API_KEY: key } = process.env;
  if (!legacyUid) {
    legacyUid = await jsonrpc('common', 'authenticate', [db, login, key, {}]);
    if (!legacyUid) throw new OdooError('Odoo login failed. Check ODOO_DB, ODOO_LOGIN and ODOO_API_KEY.');
  }
  return jsonrpc('object', 'execute_kw', [db, legacyUid, key, model, method, args, kwargs]);
}

function searchRead(model, domain, fields, limit = 1) {
  return apiMode() === 'jsonrpc'
    ? executeKw(model, 'search_read', [domain], { fields, limit })
    : json2(model, 'search_read', { domain, fields, limit });
}

async function create(model, vals) {
  const result = apiMode() === 'jsonrpc'
    ? await executeKw(model, 'create', [[vals]])
    : await json2(model, 'create', { vals_list: [vals] });
  return Array.isArray(result) ? result[0] : result;
}

// ── Quote → sale.order ──

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function describeItem(item) {
  const details = [
    item.variant_code && `Code: ${item.variant_code}`,
    item.colour && `Colour: ${item.colour}`,
    item.size && `Size: ${item.size}`,
    item.branding_method && `Branding: ${item.branding_method}`,
    item.notes && `Notes: ${item.notes}`,
  ].filter(Boolean);
  return [item.product_name, ...details].join('\n');
}

async function findOrCreatePartner(quote) {
  const found = await searchRead('res.partner', [['email', '=ilike', quote.customer_email]], ['id'], 1);
  if (found.length) return found[0].id;
  const vals = { name: quote.customer_name, email: quote.customer_email };
  if (quote.customer_phone) vals.phone = quote.customer_phone;
  if (quote.customer_address) vals.street = quote.customer_address;
  if (quote.customer_company) vals.company_name = quote.customer_company;
  return create('res.partner', vals);
}

async function findOrCreateProduct(item, cache) {
  if (item.variant_code) {
    if (cache.has(item.variant_code)) return cache.get(item.variant_code);
    const found = await searchRead('product.product', [['default_code', '=', item.variant_code]], ['id'], 1);
    let id = found.length ? found[0].id : null;

    if (!id && process.env.ODOO_CREATE_PRODUCTS === 'true') {
      const options = [item.colour, item.size].filter(Boolean).join(', ');
      const vals = {
        name: options ? `${item.product_name} (${options})` : item.product_name,
        default_code: item.variant_code,
        type: 'consu',
        sale_ok: true,
        purchase_ok: true,
      };
      if (item.variant_price) vals.list_price = item.variant_price;
      if (item.variant_cost) vals.standard_price = item.variant_cost;
      const vendorId = parseInt(process.env.ODOO_AMROD_VENDOR_ID, 10);
      if (vendorId) {
        vals.seller_ids = [[0, 0, { partner_id: vendorId, product_code: item.variant_code, ...(item.variant_cost ? { price: item.variant_cost } : {}) }]];
      }
      id = await create('product.product', vals);
    }

    cache.set(item.variant_code, id);
    if (id) return id;
  }
  return parseInt(process.env.ODOO_FALLBACK_PRODUCT_ID, 10) || null;
}

function logActivity(db, quoteId, description) {
  db.prepare("INSERT INTO quote_activity (quote_id, user_name, action_type, description) VALUES (?, 'Odoo', 'note', ?)")
    .run(quoteId, description);
}

async function pushQuote(db, quoteId, { force = false } = {}) {
  const quote = db.prepare(`
    SELECT q.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone,
           c.company AS customer_company, c.address AS customer_address
    FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE q.id = ?
  `).get(quoteId);
  if (!quote) throw new OdooError(`Quote ${quoteId} not found`);
  if (quote.odoo_order_id && !force) return { skipped: true, orderId: quote.odoo_order_id, orderName: quote.odoo_order_name };
  if (!isConfigured()) throw new OdooError('Odoo is not configured. Set ODOO_URL and ODOO_API_KEY.');

  const items = db.prepare(`
    SELECT qi.*, v.price AS variant_price, v.cost_price AS variant_cost
    FROM quote_items qi LEFT JOIN product_variants v ON v.full_code = qi.variant_code
    WHERE qi.quote_id = ? ORDER BY qi.id
  `).all(quoteId);

  const logId = db.prepare("INSERT INTO sync_log (integration, job, status) VALUES ('odoo', ?, 'running')")
    .run(`quote ${quote.reference}`).lastInsertRowid;

  try {
    const partnerId = await findOrCreatePartner(quote);
    const productCache = new Map();
    const orderLines = [];
    for (const item of items) {
      const productId = await findOrCreateProduct(item, productCache);
      const name = describeItem(item);
      const price = item.unit_price || item.variant_price;
      orderLines.push(productId
        ? [0, 0, { product_id: productId, name, product_uom_qty: item.quantity, ...(price ? { price_unit: price } : {}) }]
        // Odoo requires a product on normal lines, so unmatched items are kept as note lines for staff to complete
        : [0, 0, { display_type: 'line_note', name: `${name}\nQuantity: ${item.quantity}` }]);
    }

    const notes = [
      `Website quote request ${quote.reference}`,
      quote.customer_notes,
      quote.delivery_address && `Delivery address: ${quote.delivery_address}`,
      quote.required_date && `Required by: ${quote.required_date}`,
    ].filter(Boolean);

    const order = {
      partner_id: partnerId,
      client_order_ref: quote.reference,
      origin: `Website ${quote.reference}`,
      note: notes.map(n => `<p>${escapeHtml(n).replace(/\n/g, '<br>')}</p>`).join(''),
      order_line: orderLines,
    };
    if (/^\d{4}-\d{2}-\d{2}$/.test(quote.required_date || '')) order.commitment_date = `${quote.required_date} 06:00:00`;

    const orderId = await create('sale.order', order);
    const [saved] = await searchRead('sale.order', [['id', '=', orderId]], ['name'], 1);
    const orderName = (saved && saved.name) || `#${orderId}`;

    db.prepare(`UPDATE quotes SET odoo_order_id = ?, odoo_order_name = ?, odoo_synced_at = CURRENT_TIMESTAMP,
      odoo_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(orderId, orderName, quoteId);
    logActivity(db, quoteId, `Sent to Odoo as quotation ${orderName}`);
    db.prepare("UPDATE sync_log SET status = 'success', stats = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(JSON.stringify({ orderId, orderName, lines: orderLines.length }), logId);
    return { orderId, orderName };
  } catch (err) {
    db.prepare('UPDATE quotes SET odoo_error = ? WHERE id = ?').run(err.message, quoteId);
    logActivity(db, quoteId, `Could not send to Odoo: ${err.message}`);
    db.prepare("UPDATE sync_log SET status = 'failed', message = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(err.message, logId);
    throw err;
  }
}

async function checkConnection() {
  const partners = await searchRead('res.partner', [], ['id', 'name'], 1);
  return { ok: true, mode: apiMode(), samplePartner: partners[0] || null };
}

module.exports = { OdooError, isConfigured, pushQuote, checkConnection };
