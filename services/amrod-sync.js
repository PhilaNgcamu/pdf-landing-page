// Mirrors the Amrod catalogue into the local database so the website never calls Amrod per page view.
const amrod = require('./amrod');

const FALLBACK_CATEGORY = 'Other Promotional Products';
let activeJob = null;

// ════════════════════════════════════════
//  Field mapping (Amrod JSON → our shape)
// ════════════════════════════════════════

function first(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

const codeKey = code => String(code || '').trim().toUpperCase();
const round2 = n => Math.round(n * 100) / 100;

function slugify(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 90);
}

function stripHtml(html) {
  return String(html)
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

function summary(text) {
  const line = text.split('\n')[0];
  return line.length > 140 ? line.slice(0, 137).replace(/\s+\S*$/, '') + '…' : line;
}

function imageUrl(image) {
  if (!image) return null;
  if (typeof image === 'string') return image;
  if (image.url) return image.url;
  if (Array.isArray(image.urls) && image.urls.length) {
    const entry = image.urls.find(u => u && (typeof u === 'string' || u.url)) || image.urls[0];
    return typeof entry === 'string' ? entry : (entry && entry.url) || null;
  }
  return null;
}

function imageList(images) {
  if (!Array.isArray(images)) return [];
  const ordered = [...images].sort((a, b) => Number(Boolean(b && b.isDefault)) - Number(Boolean(a && a.isDefault)));
  return [...new Set(ordered.map(imageUrl).filter(Boolean))];
}

function topCategory(product) {
  const categories = Array.isArray(product.categories) ? product.categories : [];
  for (const category of categories) {
    const path = first(category, ['path', 'Path', 'categoryPath']);
    const top = path && String(path).split(/\s*[/>|\\]\s*/).find(Boolean);
    if (top) return top.trim();
    const name = first(category, ['name', 'Name', 'categoryName']);
    if (name) return String(name).trim();
  }
  return FALLBACK_CATEGORY;
}

function brandingMethods(product) {
  const positions = first(product, ['brandings', 'branding', 'brandingPositions']);
  const names = new Set();
  for (const position of Array.isArray(positions) ? positions : []) {
    const methods = first(position, ['method', 'methods', 'brandingMethods']);
    for (const method of Array.isArray(methods) ? methods : []) {
      const name = first(method, ['brandingName', 'name', 'methodName']);
      if (name) names.add(String(name).trim());
    }
  }
  return [...names];
}

function mapProduct(raw) {
  const simpleCode = first(raw, ['simpleCode', 'SimpleCode']);
  const name = first(raw, ['productName', 'ProductName', 'name']);
  if (!simpleCode || !name) return null;

  const colourImages = new Map();
  for (const group of Array.isArray(raw.colourImages) ? raw.colourImages : []) {
    const url = imageList(group.images)[0];
    if (!url) continue;
    for (const key of [first(group, ['colourCode', 'code']), first(group, ['colour', 'colourName', 'name'])]) {
      if (key) colourImages.set(String(key).toLowerCase(), url);
    }
  }

  const variants = (Array.isArray(raw.variants) ? raw.variants : []).map(v => {
    const colourCode = first(v, ['codeColour', 'colourCode']);
    const colour = first(v, ['codeColourName', 'colourName', 'colour']);
    return {
      fullCode: codeKey(first(v, ['fullCode', 'FullCode'])),
      colour: colour ? String(colour) : null,
      colourCode: colourCode ? String(colourCode) : null,
      size: first(v, ['codeSizeName', 'sizeName', 'codeSize', 'size']) || null,
      imageUrl: colourImages.get(String(colourCode || '').toLowerCase()) ||
        colourImages.get(String(colour || '').toLowerCase()) || null,
    };
  }).filter(v => v.fullCode);

  const baseImages = imageList(raw.images);
  const description = stripHtml(first(raw, ['description', 'Description', 'longDescription']) || '');
  const brand = raw.brand && typeof raw.brand === 'object' ? first(raw.brand, ['name', 'Name']) : raw.brand;
  const guide = first(raw, ['brandingGuide', 'BrandingGuide', 'brandingGuideUrl']);
  const behaviour = Number(first(raw, ['behaviour', 'Behaviour']));

  return {
    simpleCode: codeKey(simpleCode),
    name: String(name).trim(),
    description,
    shortDescription: summary(description),
    brand: brand ? String(brand) : null,
    category: topCategory(raw),
    images: baseImages.length ? baseImages : [...new Set(colourImages.values())],
    brandingMethods: brandingMethods(raw),
    brandingGuideUrl: (guide && typeof guide === 'object' ? imageUrl(guide) : guide) || null,
    minimum: parseInt(first(raw, ['minimum', 'Minimum']), 10) || 1,
    hidden: behaviour === 2,
    featured: behaviour === 1,
    variants,
  };
}

// Amrod prices are the account's cost price excluding VAT. Without a markup we never publish them.
function sellPrice(cost) {
  const markup = parseFloat(process.env.AMROD_MARKUP_PERCENT);
  if (!(cost > 0) || !Number.isFinite(markup)) return null;
  const exVat = round2(cost * (1 + markup / 100));
  return process.env.AMROD_PRICES_INCLUDE_VAT === 'true' ? round2(exVat * 1.15) : exVat;
}

function priceMap(records) {
  const map = new Map();
  for (const record of records) {
    const code = codeKey(first(record, ['fullCode', 'FullCode']));
    const price = parseFloat(first(record, ['price', 'Price']));
    if (code && price > 0) map.set(code, price);
  }
  return map;
}

// Only per-variant stock (type 2) is meant for availability; types 0/1 are display totals.
function stockMap(records) {
  const map = new Map();
  for (const record of records) {
    const type = first(record, ['stockType', 'StockType', 'type', 'Type']);
    if (type !== undefined && Number.isFinite(Number(type)) && Number(type) !== 2) continue;
    const code = codeKey(first(record, ['fullCode', 'FullCode']));
    const qty = Number(first(record, ['stock', 'Stock', 'currentStock']));
    if (code && Number.isFinite(qty)) map.set(code, Math.max(0, Math.round(qty)));
  }
  return map;
}

// ════════════════════════════════════════
//  Persistence
// ════════════════════════════════════════

function saveCatalogue(db, rawProducts, prices, stock) {
  const runAt = new Date().toISOString();
  const stats = { received: rawProducts.length, created: 0, updated: 0, hidden: 0, skipped: 0, variants: 0, priced: 0, categoriesCreated: 0 };

  const q = {
    findCategory: db.prepare('SELECT id FROM categories WHERE slug = ?'),
    nextSort: db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM categories'),
    insertCategory: db.prepare(`INSERT INTO categories (name, slug, description, icon, sort_order, source)
      VALUES (?, ?, ?, '🎁', ?, 'amrod')`),
    findProduct: db.prepare("SELECT id FROM products WHERE source = 'amrod' AND external_code = ?"),
    slugTaken: db.prepare('SELECT 1 FROM products WHERE slug = ?'),
    insertProduct: db.prepare(`INSERT INTO products
      (category_id, name, slug, short_description, description, image_url, min_quantity, branding_methods,
       colours, sizes, price_from, active, featured, source, external_code, brand, images, branding_guide_url, synced_at)
      VALUES (@category_id, @name, @slug, @short_description, @description, @image_url, @min_quantity, @branding_methods,
       @colours, @sizes, @price_from, @active, @featured, 'amrod', @external_code, @brand, @images, @branding_guide_url, @synced_at)`),
    updateProduct: db.prepare(`UPDATE products SET
      category_id = @category_id, name = @name, short_description = @short_description, description = @description,
      image_url = @image_url, min_quantity = @min_quantity, branding_methods = @branding_methods, colours = @colours,
      sizes = @sizes, price_from = @price_from, active = @active, brand = @brand, images = @images,
      branding_guide_url = @branding_guide_url, synced_at = @synced_at, updated_at = CURRENT_TIMESTAMP
      WHERE id = @id`),
    upsertVariant: db.prepare(`INSERT INTO product_variants
      (product_id, full_code, colour, colour_code, size, image_url, cost_price, price, stock, active, synced_at)
      VALUES (@product_id, @full_code, @colour, @colour_code, @size, @image_url, @cost_price, @price, @stock, 1, @synced_at)
      ON CONFLICT(full_code) DO UPDATE SET
        product_id = excluded.product_id, colour = excluded.colour, colour_code = excluded.colour_code,
        size = excluded.size, image_url = excluded.image_url, cost_price = excluded.cost_price,
        price = excluded.price, stock = excluded.stock, active = 1, synced_at = excluded.synced_at`),
    retireVariants: db.prepare(`UPDATE product_variants SET active = 0
      WHERE (synced_at IS NULL OR synced_at <> ?) AND product_id IN (SELECT id FROM products WHERE source = 'amrod')`),
    retireProducts: db.prepare("UPDATE products SET active = 0 WHERE source = 'amrod' AND (synced_at IS NULL OR synced_at <> ?)"),
  };

  const categoryIds = new Map();
  const categoryId = (name) => {
    const slug = slugify(name) || 'promotional-products';
    if (categoryIds.has(slug)) return categoryIds.get(slug);
    let row = q.findCategory.get(slug);
    if (!row) {
      const info = q.insertCategory.run(name, slug, `${name} — branded with your logo.`, q.nextSort.get().n);
      row = { id: info.lastInsertRowid };
      stats.categoriesCreated++;
    }
    categoryIds.set(slug, row.id);
    return row.id;
  };

  db.transaction(() => {
    for (const raw of rawProducts) {
      const product = mapProduct(raw);
      if (!product || !product.variants.length) { stats.skipped++; continue; }

      const variants = product.variants.map(v => {
        const cost = prices.get(v.fullCode) || null;
        return { ...v, cost, price: sellPrice(cost), stock: stock.has(v.fullCode) ? stock.get(v.fullCode) : null };
      });
      const sellPrices = variants.map(v => v.price).filter(p => p != null);
      const uniq = list => [...new Set(list.filter(Boolean))];

      const row = {
        category_id: categoryId(product.category),
        name: product.name,
        short_description: product.shortDescription,
        description: product.description,
        image_url: product.images[0] || variants.find(v => v.imageUrl)?.imageUrl || null,
        min_quantity: product.minimum,
        branding_methods: JSON.stringify(product.brandingMethods),
        colours: JSON.stringify(uniq(variants.map(v => v.colour))),
        sizes: JSON.stringify(uniq(variants.map(v => v.size))),
        price_from: sellPrices.length ? Math.min(...sellPrices) : null,
        active: product.hidden ? 0 : 1,
        brand: product.brand,
        images: JSON.stringify(product.images),
        branding_guide_url: product.brandingGuideUrl,
        synced_at: runAt,
      };

      const existing = q.findProduct.get(product.simpleCode);
      let productId;
      if (existing) {
        q.updateProduct.run({ ...row, id: existing.id });
        productId = existing.id;
        stats.updated++;
      } else {
        let slug = slugify(`${product.name}-${product.simpleCode}`);
        for (let n = 2; q.slugTaken.get(slug); n++) slug = slugify(`${product.name}-${product.simpleCode}-${n}`);
        productId = q.insertProduct.run({ ...row, slug, featured: product.featured ? 1 : 0, external_code: product.simpleCode }).lastInsertRowid;
        stats.created++;
      }
      if (product.hidden) stats.hidden++;

      for (const v of variants) {
        q.upsertVariant.run({
          product_id: productId, full_code: v.fullCode, colour: v.colour, colour_code: v.colourCode,
          size: v.size, image_url: v.imageUrl, cost_price: v.cost, price: v.price, stock: v.stock, synced_at: runAt,
        });
        stats.variants++;
        if (v.price != null) stats.priced++;
      }
    }

    // A full feed is authoritative: anything Amrod no longer lists is withdrawn from the site
    stats.retiredVariants = q.retireVariants.run(runAt).changes;
    stats.retiredProducts = q.retireProducts.run(runAt).changes;
  })();

  return stats;
}

function saveStock(db, stock) {
  const update = db.prepare('UPDATE product_variants SET stock = ? WHERE full_code = ?');
  let updated = 0;
  db.transaction(() => {
    for (const [code, qty] of stock) updated += update.run(qty, code).changes;
  })();
  return updated;
}

// ════════════════════════════════════════
//  Jobs
// ════════════════════════════════════════

async function withLog(db, job, fn) {
  if (activeJob) return { skipped: true, reason: `Amrod ${activeJob} sync is already running` };
  activeJob = job;
  const logId = db.prepare("INSERT INTO sync_log (integration, job, status) VALUES ('amrod', ?, 'running')").run(job).lastInsertRowid;
  try {
    const stats = await fn();
    db.prepare("UPDATE sync_log SET status = 'success', stats = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(JSON.stringify(stats), logId);
    return stats;
  } catch (err) {
    db.prepare("UPDATE sync_log SET status = 'failed', message = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(err.message, logId);
    throw err;
  } finally {
    activeJob = null;
  }
}

function runFullSync(db) {
  return withLog(db, 'catalogue', async () => {
    const products = await amrod.getProductsWithBranding();
    const prices = priceMap(await amrod.getPrices());
    const stock = stockMap(await amrod.getStock());
    if (!products.length) throw new amrod.AmrodError('Amrod returned an empty product list; nothing was changed.', 'EMPTY');
    return saveCatalogue(db, products, prices, stock);
  });
}

// Rolling updates only contain changes since Amrod's first stock refresh of the day (00:30 SAST)
function runStockSync(db, { full = false } = {}) {
  return withLog(db, full ? 'stock' : 'stock-rolling', async () => {
    const records = full ? await amrod.getStock() : await amrod.getUpdatedStock();
    const stock = stockMap(records);
    return { received: records.length, updated: saveStock(db, stock) };
  });
}

function lastRun(db, job, status) {
  let sql = "SELECT * FROM sync_log WHERE integration = 'amrod' AND job = ?";
  const params = [job];
  if (status) { sql += ' AND status = ?'; params.push(status); }
  const row = db.prepare(sql + ' ORDER BY id DESC LIMIT 1').get(...params);
  if (row && row.stats) row.stats = JSON.parse(row.stats);
  return row || null;
}

function hoursSince(sqliteTimestamp) {
  if (!sqliteTimestamp) return Infinity;
  return (Date.now() - Date.parse(sqliteTimestamp.replace(' ', 'T') + 'Z')) / 36e5;
}

function status(db) {
  return {
    configured: amrod.isConfigured(),
    running: activeJob,
    lastCatalogue: lastRun(db, 'catalogue'),
    lastCatalogueSuccess: lastRun(db, 'catalogue', 'success'),
    lastStock: lastRun(db, 'stock-rolling') || lastRun(db, 'stock'),
    productCount: db.prepare("SELECT COUNT(*) AS c FROM products WHERE source = 'amrod' AND active = 1").get().c,
  };
}

module.exports = {
  mapProduct,
  saveCatalogue,
  priceMap,
  stockMap,
  runFullSync,
  runStockSync,
  lastRun,
  hoursSince,
  status,
  isRunning: () => Boolean(activeJob),
};
