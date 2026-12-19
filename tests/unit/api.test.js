'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../../src/app');
const { createHealth } = require('../../src/health');
const { validateOrder, priceOrder } = require('../../src/routes/orders');
const { testConfig, fakeRepos, fakeDatabase } = require('../helpers');

describe('menu and orders API (fake database)', () => {
  let app, health;

  beforeEach(() => {
    const config = testConfig();
    health = createHealth({
      config,
      database: fakeDatabase(),
      lifecycle: { startupComplete: true, shuttingDown: false },
      missingConfig: () => [],
    });
    app = createApp({ config, repos: fakeRepos(), health });
  });

  afterEach(() => health.stop());

  it('GET / describes the service', async () => {
    const res = await request(app).get('/');
    assert.equal(res.status, 200);
    assert.equal(res.body.service, 'devops-foodapp-api');
  });

  it('GET /api/menu lists only available items', async () => {
    const res = await request(app).get('/api/menu');
    assert.equal(res.status, 200);
    assert.ok(res.body.count > 0);
    assert.ok(res.body.items.every((i) => i.available));
  });

  it('GET /api/menu?category=snacks filters by category', async () => {
    const res = await request(app).get('/api/menu?category=snacks');
    assert.ok(res.body.items.every((i) => i.category === 'snacks'));
  });

  // ✅ DEMO FEATURE test: the new endpoint ships WITH a test, which is why CI stays green.
  it('GET /api/menu/categories lists each category with its number of available items', async () => {
    const res = await request(app).get('/api/menu/categories');
    assert.equal(res.status, 200);
    // Categories must come back in alphabetical order.
    const names = res.body.categories.map((c) => c.category);
    assert.deepEqual(names, [...names].sort());
    // The demo menu has 2 available snacks (Paneer Roll, Samosa).
    const snacks = res.body.categories.find((c) => c.category === 'snacks');
    assert.equal(snacks.items, 2);
    // cold-coffee is unavailable, so "drinks" counts only masala-chai
    assert.equal(res.body.categories.find((c) => c.category === 'drinks').items, 1);
  });

  it('GET /api/menu/:id returns 404 for an unknown item', async () => {
    const res = await request(app).get('/api/menu/does-not-exist');
    assert.equal(res.status, 404);
  });

  it('POST /api/orders creates an order and prices it from the menu', async () => {
    const res = await request(app)
      .post('/api/orders')
      .send({
        customerName: 'Riya',
        items: [
          { menuItemId: 'paneer-roll', quantity: 2 },
          { menuItemId: 'masala-chai', quantity: 1 },
        ],
      });
    assert.equal(res.status, 201);
    assert.equal(res.body.total, 2 * 120 + 30);
    assert.equal(res.body.status, 'placed');

    const fetched = await request(app).get(`/api/orders/${res.body.id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.customerName, 'Riya');
  });

  it('POST /api/orders rejects an invalid body with 400', async () => {
    const res = await request(app).post('/api/orders').send({ customerName: 'R', items: [] });
    assert.equal(res.status, 400);
    assert.ok(res.body.details.length >= 2);
  });

  it('POST /api/orders rejects unavailable items with 422', async () => {
    const res = await request(app)
      .post('/api/orders')
      .send({ customerName: 'Riya', items: [{ menuItemId: 'cold-coffee', quantity: 1 }] });
    assert.equal(res.status, 422);
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(app).post('/api/orders').set('Content-Type', 'application/json').send('{"bad json');
    assert.equal(res.status, 400);
  });

  it('unknown routes return 404', async () => {
    assert.equal((await request(app).get('/nope')).status, 404);
  });
});

describe('order rules (pure functions)', () => {
  it('validateOrder accepts a correct order', () => {
    assert.deepEqual(validateOrder({ customerName: 'Aman', items: [{ menuItemId: 'samosa', quantity: 3 }] }), []);
  });

  it('validateOrder rejects quantities outside 1 to 20', () => {
    assert.equal(validateOrder({ customerName: 'Aman', items: [{ menuItemId: 'samosa', quantity: 0 }] }).length, 1);
    assert.equal(validateOrder({ customerName: 'Aman', items: [{ menuItemId: 'samosa', quantity: 21 }] }).length, 1);
  });

  it('priceOrder never trusts client prices', () => {
    const menu = [{ id: 'samosa', name: 'Samosa', price: 40, available: true }];
    const { total, problems } = priceOrder([{ menuItemId: 'samosa', quantity: 3, price: 1 }], menu);
    assert.equal(total, 120);
    assert.deepEqual(problems, []);
  });
});
