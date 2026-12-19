'use strict';

const menuItems = require('./seed-data');
const logger = require('./logger');

/** Creates indexes and inserts the demo menu if the collection is empty. Safe to run repeatedly. */
async function ensureSeedData(db) {
  const menu = db.collection('menu');
  await menu.createIndex({ id: 1 }, { unique: true });
  await db.collection('orders').createIndex({ createdAt: -1 });

  const count = await menu.countDocuments();
  if (count === 0) {
    await menu.insertMany(menuItems.map((item) => ({ ...item })));
    logger.info('Seeded menu collection', { items: menuItems.length });
  }
}

module.exports = { ensureSeedData };
