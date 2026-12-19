'use strict';

/** One-off: create indexes and load the demo menu. Usage: npm run seed */
const { config } = require('../src/config');
const { createDatabase } = require('../src/db');
const { ensureSeedData } = require('../src/seed');

(async () => {
  const database = createDatabase(config.mongo);
  try {
    const db = await database.connect();
    await ensureSeedData(db);
    console.log('Seed complete');
  } catch (err) {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    await database.close();
  }
})();
