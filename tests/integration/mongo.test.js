'use strict';

/**
 * Integration tests against a REAL MongoDB.
 * They need MONGODB_URI_TEST, which should point at a throwaway database
 * (for example a MongoDB container started by CI). Never point this at
 * production data: the tests drop their database when they finish.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createDatabase } = require('../../src/db');
const { createRepositories } = require('../../src/repositories');
const { ensureSeedData } = require('../../src/seed');
const { createHealth } = require('../../src/health');
const { createApp } = require('../../src/app');
const { testConfig } = require('../helpers');

const uri = process.env.MONGODB_URI_TEST;

describe('API against a real MongoDB', { skip: !uri && 'MONGODB_URI_TEST is not set' }, () => {
  const dbName = `foodapp_it_${Date.now()}`;
  let database, health, app;

  before(async () => {
    database = createDatabase({ uri, dbName, serverSelectionTimeoutMS: 5000 });
    const db = await database.connect();
    await ensureSeedData(db);
    const config = testConfig({ mongo: { uri, dbName } });
    health = createHealth({
      config,
      database,
      lifecycle: { startupComplete: true, shuttingDown: false },
      missingConfig: () => [],
    });
    app = createApp({ config, repos: createRepositories(db), health });
  });

  after(async () => {
    health?.stop();
    if (database?.isConnected) {
      await database.db.dropDatabase();
      await database.close();
    }
  });

  it('readiness passes with a real database', async () => {
    const res = await request(app).get('/health/ready');
    assert.equal(res.status, 200);
    assert.notEqual(res.body.status, 'fail');
  });

  it('seeding is idempotent', async () => {
    await ensureSeedData(database.db);
    const count = await database.db.collection('menu').countDocuments();
    assert.equal(count, require('../../src/seed-data').length);
  });

  it('places and reads back an order', async () => {
    const created = await request(app)
      .post('/api/orders')
      .send({ customerName: 'Integration Test', items: [{ menuItemId: 'masala-dosa', quantity: 2 }] });
    assert.equal(created.status, 201);
    assert.equal(created.body.total, 300);

    const fetched = await request(app).get(`/api/orders/${created.body.id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.items[0].name, 'Masala Dosa');
  });

  it('returns 404 for a well-formed but unknown order id', async () => {
    const res = await request(app).get('/api/orders/000000000000000000000000');
    assert.equal(res.status, 404);
  });

  it('readiness fails once the database connection is closed', async () => {
    const tmp = createDatabase({ uri, dbName, serverSelectionTimeoutMS: 2000 });
    await tmp.connect();
    const lifecycle = { startupComplete: true, shuttingDown: false };
    const h = createHealth({ config: testConfig(), database: tmp, lifecycle, missingConfig: () => [] });
    await tmp.close();
    const result = await h.readiness();
    assert.equal(result.status, 'fail');
    h.stop();
  });
});
