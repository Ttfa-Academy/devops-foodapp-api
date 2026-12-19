'use strict';

const { monitorEventLoopDelay } = require('node:perf_hooks');
const v8 = require('node:v8');

/**
 * Individual health checks. Each one returns an object in the shape used by
 * the IETF "Health Check Response Format for HTTP APIs" draft
 * (draft-inadarei-api-health-check):
 *
 *   { status: 'pass' | 'warn' | 'fail', componentType, observedValue,
 *     observedUnit, time, output? }
 *
 *   pass = healthy
 *   warn = healthy, but with a concern worth looking at
 *   fail = unhealthy
 */

const now = () => new Date().toISOString();

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * MongoDB: can we actually run a command against the database, and how fast?
 * A ping that hangs is as bad as a ping that errors, so it always has a timeout.
 */
async function checkMongo(database, { timeoutMs, slowMs }) {
  const started = process.hrtime.bigint();
  try {
    await withTimeout(database.ping(), timeoutMs, 'MongoDB ping');
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const slow = ms > slowMs;
    return {
      componentType: 'datastore',
      observedValue: Math.round(ms),
      observedUnit: 'ms',
      status: slow ? 'warn' : 'pass',
      time: now(),
      ...(slow && { output: `Ping took ${Math.round(ms)} ms (warn above ${slowMs} ms)` }),
    };
  } catch (err) {
    return {
      componentType: 'datastore',
      status: 'fail',
      time: now(),
      output: err.message,
    };
  }
}

/**
 * Event loop delay: Node runs JavaScript on one thread. If something blocks
 * it (a heavy loop, sync file I/O), every request waits. This measures that delay.
 */
function createEventLoopMonitor() {
  const histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();
  return {
    check({ warnMs, failMs }) {
      // p99 over the last measurement window, then start a fresh window.
      const p99 = histogram.percentile(99) / 1e6;
      histogram.reset();
      const value = Number.isFinite(p99) ? Math.round(p99) : 0;
      let status = 'pass';
      if (value > failMs) status = 'fail';
      else if (value > warnMs) status = 'warn';
      return {
        componentType: 'system',
        observedValue: value,
        observedUnit: 'ms',
        status,
        time: now(),
        ...(status !== 'pass' && { output: `Event loop p99 delay ${value} ms` }),
      };
    },
    stop() {
      histogram.disable();
    },
  };
}

/** Heap memory used, as a share of the maximum heap V8 will allow this process. */
function checkMemory({ warnRatio, failRatio }) {
  const { used_heap_size: used, heap_size_limit: limit } = v8.getHeapStatistics();
  const ratio = used / limit;
  let status = 'pass';
  if (ratio > failRatio) status = 'fail';
  else if (ratio > warnRatio) status = 'warn';
  return {
    componentType: 'system',
    observedValue: Math.round(ratio * 1000) / 10,
    observedUnit: 'percent',
    status,
    time: now(),
    ...(status !== 'pass' && { output: `Heap at ${Math.round(ratio * 100)}% of limit` }),
  };
}

/** Required configuration: an instance with missing settings must never receive traffic. */
function checkConfig(missing) {
  return {
    componentType: 'system',
    status: missing.length ? 'fail' : 'pass',
    time: now(),
    ...(missing.length && { output: `Missing required settings: ${missing.join(', ')}` }),
  };
}

/** Worst status wins: any fail → fail, else any warn → warn, else pass. */
function overallStatus(checks) {
  const statuses = Object.values(checks)
    .flat()
    .map((c) => c.status);
  if (statuses.includes('fail')) return 'fail';
  if (statuses.includes('warn')) return 'warn';
  return 'pass';
}

module.exports = {
  checkMongo,
  createEventLoopMonitor,
  checkMemory,
  checkConfig,
  overallStatus,
  withTimeout,
};
