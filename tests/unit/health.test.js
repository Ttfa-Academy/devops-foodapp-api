'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../../src/app');
const { createHealth } = require('../../src/health');
const { testConfig, fakeRepos, fakeDatabase } = require('../helpers');

describe('health endpoints', () => {
  let config, database, lifecycle, missing, health, app;

  beforeEach(() => {
    config = testConfig();
    database = fakeDatabase();
    lifecycle = { startupComplete: true, shuttingDown: false };
    missing = [];
    health = createHealth({ config, database, lifecycle, missingConfig: () => missing });
    app = createApp({ config, repos: fakeRepos(), health });
  });

  afterEach(() => health.stop());

  it('liveness passes when everything is fine', async () => {
    const res = await request(app).get('/health/live');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'pass');
    assert.match(res.headers['content-type'], /application\/health\+json/);
  });

  it('liveness still passes when the database is DOWN (no restart storms)', async () => {
    database.state.mode = 'down';
    const res = await request(app).get('/health/live');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'pass');
  });

  it('readiness passes when MongoDB answers quickly', async () => {
    const res = await request(app).get('/health/ready');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'pass');
    assert.equal(res.body.checks['mongodb:responseTime'][0].status, 'pass');
  });

  it('readiness fails with 503 when MongoDB is down', async () => {
    database.state.mode = 'down';
    const res = await request(app).get('/health/ready');
    assert.equal(res.status, 503);
    assert.equal(res.body.status, 'fail');
    assert.equal(res.body.checks['mongodb:responseTime'][0].status, 'fail');
  });

  it('readiness hides raw error text from the public response', async () => {
    database.state.mode = 'down';
    const res = await request(app).get('/health/ready');
    assert.equal(JSON.stringify(res.body).includes('ECONNREFUSED'), false);
  });

  it('readiness warns (but stays 200) when MongoDB is slow', async () => {
    database.state.delayMs = 150; // slow threshold is 100 ms in testConfig
    const res = await request(app).get('/health/ready');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'warn');
  });

  it('readiness fails when a MongoDB ping hangs past the timeout', async () => {
    database.state.delayMs = 400; // timeout is 200 ms in testConfig
    const res = await request(app).get('/health/ready');
    assert.equal(res.status, 503);
    assert.equal(res.body.status, 'fail');
  });

  it('readiness fails while the service is shutting down', async () => {
    lifecycle.shuttingDown = true;
    const res = await request(app).get('/health/ready');
    assert.equal(res.status, 503);
    assert.equal(res.body.status, 'fail');
  });

  it('readiness fails when required configuration is missing', async () => {
    missing = ['MONGODB_URI'];
    const res = await request(app).get('/health/ready');
    assert.equal(res.status, 503);
    assert.equal(res.body.checks['config:required'][0].status, 'fail');
  });

  it('startup fails until startup is complete', async () => {
    lifecycle.startupComplete = false;
    assert.equal((await request(app).get('/health/startup')).status, 503);
    assert.equal((await request(app).get('/health/ready')).status, 503);
    lifecycle.startupComplete = true;
    assert.equal((await request(app).get('/health/startup')).status, 200);
  });

  it('public /health shows only status and version', async () => {
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ['releaseId', 'serviceId', 'status', 'version']);
  });

  it('/health/details is hidden in production without the token', async () => {
    const prod = testConfig({ isProduction: true });
    const h = createHealth({ config: prod, database, lifecycle, missingConfig: () => [] });
    const prodApp = createApp({ config: prod, repos: fakeRepos(), health: h });
    assert.equal((await request(prodApp).get('/health/details')).status, 404);
    h.stop();
  });

  it('/health/details works with the correct token', async () => {
    const cfg = testConfig({ isProduction: true });
    cfg.health.detailsToken = 's3cret-token';
    const h = createHealth({ config: cfg, database, lifecycle, missingConfig: () => [] });
    const tokenApp = createApp({ config: cfg, repos: fakeRepos(), health: h });
    assert.equal((await request(tokenApp).get('/health/details').set('x-health-token', 'wrong')).status, 404);
    const ok = await request(tokenApp).get('/health/details').set('x-health-token', 's3cret-token');
    assert.equal(ok.status, 200);
    assert.ok(ok.body.checks['mongodb:responseTime'][0].observedValue >= 0);
    h.stop();
  });
});
