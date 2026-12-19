'use strict';

/**
 * All configuration comes from environment variables (12-factor style).
 * Locally these are loaded from a `.env` file; in CI / production they are
 * injected by the platform. Never hard-code secrets here.
 */
require('dotenv').config({ quiet: true });

const pkg = require('../package.json');

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value)) {
    throw new Error(`Environment variable ${name} must be an integer, got "${raw}"`);
  }
  return value;
}

const env = process.env.NODE_ENV || 'development';

const config = {
  env,
  isProduction: env === 'production',
  isTest: env === 'test',

  serviceName: 'devops-foodapp-api',
  version: pkg.version,
  // Set by the build/CI system so /health tells you exactly which commit is running.
  releaseId: process.env.GIT_SHA || 'local',

  port: int('PORT', 3000),

  mongo: {
    uri: process.env.MONGODB_URI || '',
    dbName: process.env.MONGODB_DB || 'foodapp',
    serverSelectionTimeoutMS: int('MONGODB_SERVER_SELECTION_TIMEOUT_MS', 5000),
  },

  health: {
    // Optional token that unlocks /health/details. If unset, details are only
    // served outside production.
    detailsToken: process.env.HEALTH_DETAILS_TOKEN || '',
    dbPingTimeoutMs: int('HEALTH_DB_PING_TIMEOUT_MS', 1000),
    dbSlowMs: int('HEALTH_DB_SLOW_MS', 300),
    eventLoopWarnMs: int('HEALTH_EVENT_LOOP_WARN_MS', 200),
    eventLoopFailMs: int('HEALTH_EVENT_LOOP_FAIL_MS', 1000),
    memoryWarnRatio: Number(process.env.HEALTH_MEMORY_WARN_RATIO || 0.85),
    memoryFailRatio: Number(process.env.HEALTH_MEMORY_FAIL_RATIO || 0.95),
    // Readiness results are cached briefly so frequent load-balancer probes
    // don't hammer the database.
    readyCacheMs: int('HEALTH_READY_CACHE_MS', 1000),
  },

  shutdown: {
    // How long to keep running after readiness flips to "fail", so the load
    // balancer notices and stops sending new traffic before we close.
    delayMs: int('SHUTDOWN_DELAY_MS', env === 'production' ? 5000 : 0),
    // Hard limit: exit even if connections have not drained by then.
    timeoutMs: int('SHUTDOWN_TIMEOUT_MS', 20000),
  },
};

/** Settings the service cannot run without. Checked at startup and by readiness. */
function missingRequiredConfig(cfg = config) {
  const missing = [];
  if (!cfg.mongo.uri) missing.push('MONGODB_URI');
  return missing;
}

module.exports = { config, missingRequiredConfig };
