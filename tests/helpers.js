'use strict';

// Keep test output clean: no request logs.
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';

const menuItems = require('../src/seed-data');

/** A config object for tests, independent of any .env file. */
function testConfig(overrides = {}) {
  return {
    env: 'test',
    isProduction: false,
    isTest: true,
    serviceName: 'devops-foodapp-api',
    version: '1.0.0-test',
    releaseId: 'test-sha',
    port: 0,
    mongo: { uri: 'mongodb://unused', dbName: 'foodapp_test' },
    health: {
      detailsToken: '',
      dbPingTimeoutMs: 200,
      dbSlowMs: 100,
      eventLoopWarnMs: 200,
      eventLoopFailMs: 1000,
      memoryWarnRatio: 0.85,
      memoryFailRatio: 0.95,
      readyCacheMs: 0,
    },
    shutdown: { delayMs: 0, timeoutMs: 1000 },
    ...overrides,
  };
}

/** In-memory stand-in for the MongoDB repositories. */
function fakeRepos() {
  const orders = new Map();
  let next = 1;
  return {
    menu: {
      async list({ category } = {}) {
        return menuItems.filter((m) => m.available && (!category || m.category === category));
      },
      async findByIds(ids) {
        return menuItems.filter((m) => ids.includes(m.id));
      },
      async findById(id) {
        return menuItems.find((m) => m.id === id) || null;
      },
    },
    orders: {
      async create(order) {
        const id = String(next++).padStart(24, '0');
        const doc = { id, ...order, status: 'placed', createdAt: new Date().toISOString() };
        orders.set(id, doc);
        return doc;
      },
      async findById(id) {
        return orders.get(id) || null;
      },
    },
  };
}

/** A fake database whose ping() can be made to succeed, fail, or be slow. */
function fakeDatabase({ mode = 'up', delayMs = 0 } = {}) {
  const state = { mode, delayMs };
  return {
    state,
    async ping() {
      if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
      if (state.mode === 'down') throw new Error('connect ECONNREFUSED 127.0.0.1:27017');
    },
  };
}

module.exports = { testConfig, fakeRepos, fakeDatabase };
