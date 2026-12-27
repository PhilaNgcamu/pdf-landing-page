const Database = require('better-sqlite3');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'treegrows.db');

function createDatabase() {
  const db = new Database(DB_PATH);

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    -- Product categories
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT,
      icon TEXT,
      sort_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      source TEXT DEFAULT 'custom',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Products
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      short_description TEXT,
      description TEXT,
      image_url TEXT,
      min_quantity INTEGER DEFAULT 1,
      branding_methods TEXT DEFAULT '[]',
      colours TEXT DEFAULT '[]',
      sizes TEXT DEFAULT '[]',
      price_from REAL,
      active INTEGER DEFAULT 1,
      featured INTEGER DEFAULT 0,
      source TEXT DEFAULT 'custom',     -- 'custom' (Tree Grows' own) or 'amrod' (supplier feed)
      external_code TEXT,               -- Amrod simple (base) code
      brand TEXT,
      images TEXT DEFAULT '[]',
      branding_guide_url TEXT,
      synced_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );

    -- Sellable variants (colour/size) of supplier products. Amrod prices and stock match on full_code.
    CREATE TABLE IF NOT EXISTS product_variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      full_code TEXT NOT NULL UNIQUE,
      colour TEXT,
      colour_code TEXT,
      size TEXT,
      image_url TEXT,
      cost_price REAL,
      price REAL,
      stock INTEGER,
      active INTEGER DEFAULT 1,
      synced_at DATETIME,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    -- Staff users
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT,
      role TEXT DEFAULT 'staff' CHECK(role IN ('admin','manager','staff')),
      active INTEGER DEFAULT 1,
      last_login DATETIME,
      failed_logins INTEGER DEFAULT 0,
      locked_until DATETIME,
      session_epoch INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Customers
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT,
      company TEXT,
      address TEXT,
      notes TEXT,
      marketing_consent INTEGER DEFAULT 0,
      marketing_consent_at DATETIME,
      privacy_notice_version TEXT,
      privacy_accepted_at DATETIME,
      anonymised_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Quotes
    CREATE TABLE IF NOT EXISTS quotes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL,
      status TEXT DEFAULT 'new' CHECK(status IN (
        'new','reviewed','quoted','approved',
        'in_production','quality_check','ready',
        'shipped','completed','cancelled'
      )),
      priority TEXT DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
      assigned_to INTEGER,
      delivery_address TEXT,
      required_date TEXT,
      customer_notes TEXT,
      privacy_notice_version TEXT,
      privacy_accepted_at DATETIME,
      marketing_consent INTEGER DEFAULT 0,
      submitted_name TEXT,
      submitted_email TEXT,
      submitted_phone TEXT,
      submitted_company TEXT,
      internal_notes TEXT,
      total_estimated REAL,
      odoo_order_id INTEGER,
      odoo_order_name TEXT,
      odoo_synced_at DATETIME,
      odoo_error TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (assigned_to) REFERENCES users(id)
    );

    -- Quote line items
    CREATE TABLE IF NOT EXISTS quote_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      variant_code TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      colour TEXT,
      size TEXT,
      branding_method TEXT,
      notes TEXT,
      unit_price REAL,
      line_total REAL,
      FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    -- Activity log / notes on quotes
    CREATE TABLE IF NOT EXISTS quote_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_id INTEGER NOT NULL,
      user_id INTEGER,
      user_name TEXT,
      action_type TEXT NOT NULL CHECK(action_type IN (
        'created','status_change','assignment','priority_change',
        'note','email_sent','price_updated','item_added','item_removed'
      )),
      description TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    -- Email log
    CREATE TABLE IF NOT EXISTS email_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_id INTEGER,
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
      error TEXT,
      sent_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (quote_id) REFERENCES quotes(id)
    );

    -- POPIA requests from customers
    CREATE TABLE IF NOT EXISTS privacy_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      request_type TEXT NOT NULL CHECK(request_type IN (
        'access','correction','deletion','objection','marketing'
      )),
      details TEXT,
      status TEXT DEFAULT 'new' CHECK(status IN ('new','in_progress','completed')),
      handled_by INTEGER,
      handled_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (handled_by) REFERENCES users(id)
    );

    -- Integration runs (Amrod catalogue syncs, Odoo pushes)
    CREATE TABLE IF NOT EXISTS sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      integration TEXT NOT NULL,
      job TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('running','success','failed')),
      message TEXT,
      stats TEXT,
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      finished_at DATETIME
    );

    -- Indexes for performance
    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_active ON products(active);
    CREATE INDEX IF NOT EXISTS idx_products_slug ON products(slug);
    CREATE INDEX IF NOT EXISTS idx_quotes_reference ON quotes(reference);
    CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status);
    CREATE INDEX IF NOT EXISTS idx_quotes_customer ON quotes(customer_id);
    CREATE INDEX IF NOT EXISTS idx_quotes_assigned ON quotes(assigned_to);
    CREATE INDEX IF NOT EXISTS idx_quote_items_quote ON quote_items(quote_id);
    CREATE INDEX IF NOT EXISTS idx_quote_activity_quote ON quote_activity(quote_id);
    CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email);
    CREATE INDEX IF NOT EXISTS idx_privacy_requests_status ON privacy_requests(status);
  `);

  // Databases created before the supplier integrations need the new columns added in place
  addMissingColumns(db, 'categories', { source: "TEXT DEFAULT 'custom'" });
  addMissingColumns(db, 'products', {
    source: "TEXT DEFAULT 'custom'",
    external_code: 'TEXT',
    brand: 'TEXT',
    images: "TEXT DEFAULT '[]'",
    branding_guide_url: 'TEXT',
    synced_at: 'DATETIME',
  });
  addMissingColumns(db, 'quote_items', { variant_code: 'TEXT' });
  addMissingColumns(db, 'quotes', {
    odoo_order_id: 'INTEGER',
    odoo_order_name: 'TEXT',
    odoo_synced_at: 'DATETIME',
    odoo_error: 'TEXT',
    privacy_notice_version: 'TEXT',
    privacy_accepted_at: 'DATETIME',
    marketing_consent: 'INTEGER DEFAULT 0',
  });
  addMissingColumns(db, 'customers', {
    marketing_consent: 'INTEGER DEFAULT 0',
    marketing_consent_at: 'DATETIME',
    privacy_notice_version: 'TEXT',
    privacy_accepted_at: 'DATETIME',
    anonymised_at: 'DATETIME',
  });
  addMissingColumns(db, 'users', {
    failed_logins: 'INTEGER DEFAULT 0',
    locked_until: 'DATETIME',
    session_epoch: 'INTEGER DEFAULT 0',
  });
  addMissingColumns(db, 'quotes', {
    submitted_name: 'TEXT',
    submitted_email: 'TEXT',
    submitted_phone: 'TEXT',
    submitted_company: 'TEXT',
  });

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_external ON products(source, external_code) WHERE external_code IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_products_source ON products(source);
    CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants(product_id);
    CREATE INDEX IF NOT EXISTS idx_sync_log_integration ON sync_log(integration, started_at);
  `);

  return db;
}

function addMissingColumns(db, table, columns) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
  for (const [name, definition] of Object.entries(columns)) {
    if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

module.exports = { createDatabase, DB_PATH };
