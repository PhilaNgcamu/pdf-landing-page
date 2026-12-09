// Runs the Amrod syncs on Amrod's recommended timetable (all times SAST, UTC+2, no daylight saving):
//   01:30           full catalogue + prices + stock (after the 00:00–01:00 maintenance window)
//   06:45/12:45/18:45 full stock (Amrod refreshes stock at 06:30, 12:30 and 18:30)
//   every 15 min    rolling stock changes
const amrod = require('./amrod');
const amrodSync = require('./amrod-sync');

const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;
const CATALOGUE_AT = '01:30';
const FULL_STOCK_AT = ['06:45', '12:45', '18:45'];
const ROLLING_EVERY_MINUTES = 15;
const RETRY_AFTER_FAILURE_HOURS = 1;

function start(db, logger = console) {
  if (!amrod.isConfigured() || process.env.AMROD_SYNC_ENABLED === 'false') return null;

  db.prepare(`UPDATE sync_log SET status = 'failed', message = 'Interrupted by a server restart', finished_at = CURRENT_TIMESTAMP
    WHERE status = 'running'`).run();

  const ran = new Set();
  let ranDate = null;
  const onceIn = (key) => (ran.has(key) ? false : (ran.add(key), true));

  const run = (label, job) => job()
    .then(stats => { if (!stats.skipped) logger.log(`[amrod] ${label} sync complete`, JSON.stringify(stats)); })
    .catch(err => logger.error(`[amrod] ${label} sync failed: ${err.message}`));

  const catalogueOverdue = () => {
    const lastSuccess = amrodSync.lastRun(db, 'catalogue', 'success');
    const lastAttempt = amrodSync.lastRun(db, 'catalogue');
    return amrodSync.hoursSince(lastSuccess && lastSuccess.finished_at) > 26 &&
      amrodSync.hoursSince(lastAttempt && (lastAttempt.finished_at || lastAttempt.started_at)) > RETRY_AFTER_FAILURE_HOURS;
  };

  const tick = () => {
    if (amrodSync.isRunning()) return;
    const now = new Date(Date.now() + SAST_OFFSET_MS);
    const date = now.toISOString().slice(0, 10);
    if (date !== ranDate) { ran.clear(); ranDate = date; }
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    if (minutes < 60) return;

    const due = (hhmm) => {
      const [h, m] = hhmm.split(':').map(Number);
      return minutes >= h * 60 + m && minutes < h * 60 + m + 10 && onceIn(`${date} ${hhmm}`);
    };

    if (due(CATALOGUE_AT) || catalogueOverdue()) return run('catalogue', () => amrodSync.runFullSync(db));
    if (FULL_STOCK_AT.some(due)) return run('stock', () => amrodSync.runStockSync(db, { full: true }));

    const lastCatalogue = amrodSync.lastRun(db, 'catalogue', 'success');
    const slot = `${date} rolling ${Math.floor(minutes / ROLLING_EVERY_MINUTES)}`;
    if (amrodSync.hoursSince(lastCatalogue && lastCatalogue.finished_at) < 24 && onceIn(slot)) {
      run('rolling stock', () => amrodSync.runStockSync(db));
    }
  };

  const timer = setInterval(tick, 60 * 1000);
  timer.unref();
  setTimeout(tick, 15 * 1000).unref();
  logger.log('   Amrod sync: scheduled (catalogue daily 01:30 SAST, stock every 15 min)');
  return timer;
}

module.exports = { start };
