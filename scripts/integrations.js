// Manual Amrod / Odoo tasks:
//   node scripts/integrations.js amrod-check        test the Amrod login
//   node scripts/integrations.js amrod-sync         full catalogue + prices + stock import
//   node scripts/integrations.js amrod-stock        full stock refresh
//   node scripts/integrations.js odoo-check         test the Odoo connection
//   node scripts/integrations.js odoo-push TG-...   send one quote to Odoo
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { createDatabase } = require('../database/setup');
const amrod = require('../services/amrod');
const amrodSync = require('../services/amrod-sync');
const odoo = require('../services/odoo');

const [task, arg] = process.argv.slice(2);

const tasks = {
  'amrod-check': async () => {
    await amrod.getToken(true);
    const categories = await amrod.getCategories();
    return { ok: true, topLevelCategories: categories.length };
  },
  'amrod-sync': db => amrodSync.runFullSync(db),
  'amrod-stock': db => amrodSync.runStockSync(db, { full: true }),
  'odoo-check': () => odoo.checkConnection(),
  'odoo-push': async db => {
    const quote = db.prepare('SELECT id FROM quotes WHERE reference = ?').get(arg);
    if (!quote) throw new Error(`Quote ${arg || '(no reference given)'} not found`);
    return odoo.pushQuote(db, quote.id, { force: true });
  },
};

(async () => {
  if (!tasks[task]) {
    console.log(`Usage: node scripts/integrations.js <${Object.keys(tasks).join(' | ')}>`);
    process.exitCode = 1;
    return;
  }
  const db = createDatabase();
  try {
    console.log(JSON.stringify(await tasks[task](db), null, 2));
  } catch (err) {
    console.error(`✖ ${err.message}`);
    process.exitCode = 1;
  } finally {
    db.close();
  }
})();
