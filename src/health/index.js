'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { checkMongo, createEventLoopMonitor, checkMemory, checkConfig, overallStatus } = require('./checks');

/**
 * Health endpoints. Three different questions, three different endpoints:
 *
 *   GET /health/live     LIVENESS  "Is this process stuck? Should it be restarted?"
 *                        Checks ONLY the process itself. It must never check the
 *                        database: if MongoDB goes down, restarting every
 *                        container cannot fix it and only causes a restart storm.
 *
 *   GET /health/ready    READINESS "Should this instance receive traffic right now?"
 *                        Checks dependencies (MongoDB with a timeout), required
 *                        config, event loop delay, memory, and whether we are
 *                        shutting down. Load balancers route traffic based on this.
 *
 *   GET /health/startup  STARTUP   "Has the app finished booting?"
 *                        Fails until the DB connection and seeding are complete.
 *
 *   GET /health          Short public summary (status + version only).
 *   GET /health/details  Full check results. Internal only: needs the
 *                        x-health-token header in production.
 *
 * Status codes: pass/warn → 200, fail → 503 (Service Unavailable).
 */

const CONTENT_TYPE = 'application/health+json';

function httpStatusFor(status) {
  return status === 'fail' ? 503 : 200;
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/**
 * @param {object}   deps
 * @param {object}   deps.config         app config
 * @param {object}   deps.database       object with an async ping()
 * @param {object}   deps.lifecycle      { startupComplete: boolean, shuttingDown: boolean }
 * @param {Function} deps.missingConfig  returns a list of missing required settings
 */
function createHealth({ config, database, lifecycle, missingConfig }) {
  const h = config.health;
  const loop = createEventLoopMonitor();
  const startedAt = Date.now();

  let cached = null;
  let cachedAt = 0;
  let inFlight = null;

  const base = () => ({
    serviceId: config.serviceName,
    version: config.version,
    releaseId: config.releaseId,
  });

  async function runReadinessChecks() {
    const checks = {
      'mongodb:responseTime': [await checkMongo(database, { timeoutMs: h.dbPingTimeoutMs, slowMs: h.dbSlowMs })],
      'eventloop:delay': [loop.check({ warnMs: h.eventLoopWarnMs, failMs: h.eventLoopFailMs })],
      'memory:heapUsed': [checkMemory({ warnRatio: h.memoryWarnRatio, failRatio: h.memoryFailRatio })],
      'config:required': [checkConfig(missingConfig())],
    };
    return checks;
  }

  /** Readiness result, cached for a short time and de-duplicated across concurrent probes. */
  async function readiness() {
    if (lifecycle.shuttingDown) {
      return {
        status: 'fail',
        ...base(),
        output: 'Shutting down: draining connections',
        checks: {},
      };
    }
    if (!lifecycle.startupComplete) {
      return { status: 'fail', ...base(), output: 'Starting up', checks: {} };
    }

    const fresh = cached && Date.now() - cachedAt < h.readyCacheMs;
    if (!fresh) {
      inFlight ??= runReadinessChecks().finally(() => {
        inFlight = null;
      });
      cached = await inFlight;
      cachedAt = Date.now();
    }
    return { status: overallStatus(cached), ...base(), checks: cached };
  }

  function send(res, body) {
    res
      .status(httpStatusFor(body.status))
      .set('Content-Type', CONTENT_TYPE)
      .set('Cache-Control', 'no-store')
      .send(JSON.stringify(body));
  }

  const router = express.Router();

  router.get('/live', (req, res) => {
    // If this handler runs at all, the event loop is turning and the process
    // can serve requests. Deliberately no dependency checks here.
    send(res, {
      status: 'pass',
      ...base(),
      checks: {
        uptime: [
          {
            componentType: 'system',
            observedValue: Math.round((Date.now() - startedAt) / 1000),
            observedUnit: 's',
            status: 'pass',
            time: new Date().toISOString(),
          },
        ],
      },
    });
  });

  router.get('/startup', (req, res) => {
    send(res, {
      status: lifecycle.startupComplete ? 'pass' : 'fail',
      ...base(),
      ...(!lifecycle.startupComplete && { output: 'Starting up' }),
    });
  });

  router.get('/ready', async (req, res) => {
    const result = await readiness();
    // Public readiness response: status per check, but no raw error text.
    const summary = Object.fromEntries(
      Object.entries(result.checks).map(([name, list]) => [name, list.map(({ status }) => ({ status }))]),
    );
    send(res, { status: result.status, ...base(), ...(result.output && { output: result.output }), checks: summary });
  });

  router.get('/details', async (req, res) => {
    const token = req.get('x-health-token');
    const allowed = h.detailsToken ? token && safeEqual(token, h.detailsToken) : !config.isProduction;
    if (!allowed) return res.status(404).json({ error: 'Not found' });
    send(res, await readiness());
  });

  router.get('/', async (req, res) => {
    const result = await readiness();
    send(res, { status: result.status, ...base() });
  });

  return {
    router,
    readiness,
    stop: () => loop.stop(),
  };
}

module.exports = { createHealth, httpStatusFor };
