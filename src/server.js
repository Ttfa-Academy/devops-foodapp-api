'use strict';

const { config, missingRequiredConfig } = require('./config');
const logger = require('./logger');
const { createDatabase } = require('./db');
const { createRepositories } = require('./repositories');
const { ensureSeedData } = require('./seed');
const { createHealth } = require('./health');
const { createApp } = require('./app');

/**
 * Process lifecycle:
 *   1. Start the HTTP server immediately (so /health/live and /health/startup answer)
 *   2. Connect to MongoDB and seed demo data → startup complete → ready for traffic
 *   3. On SIGTERM / SIGINT, shut down gracefully (see shutdown() below)
 */
async function main() {
  const missing = missingRequiredConfig();
  if (missing.length) {
    logger.error('Missing required configuration. Copy .env.example to .env and fill it in.', { missing });
    process.exit(1);
  }

  const lifecycle = { startupComplete: false, shuttingDown: false };
  const database = createDatabase(config.mongo);

  // Repositories are created lazily: the DB handle only exists after connect().
  let repos = null;
  const lazyRepos = new Proxy(
    {},
    {
      get: (_, key) => {
        if (!repos) throw Object.assign(new Error('Service is still starting'), { status: 503 });
        return repos[key];
      },
    },
  );

  const health = createHealth({ config, database, lifecycle, missingConfig: missingRequiredConfig });
  const app = createApp({ config, repos: lazyRepos, health });

  const server = app.listen(config.port, () => {
    logger.info('HTTP server listening', { port: config.port, env: config.env, releaseId: config.releaseId });
  });
  // Keep-alive must outlive the load balancer's idle timeout (AWS ALB default: 60 s).
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  try {
    const db = await database.connect();
    await ensureSeedData(db);
    repos = createRepositories(db);
    lifecycle.startupComplete = true;
    logger.info('Startup complete: ready for traffic');
  } catch (err) {
    logger.error('Startup failed: could not connect to MongoDB', { error: err.message });
    process.exit(1);
  }

  /**
   * Graceful shutdown, in this order:
   *   1. Readiness starts returning 503, so the load balancer stops sending new requests
   *   2. Wait SHUTDOWN_DELAY_MS for the load balancer to notice
   *   3. Stop accepting connections and let in-flight requests finish (server.close)
   *   4. Close the database connection
   *   5. Exit. A hard timeout makes sure we never hang forever.
   */
  async function shutdown(signal) {
    if (lifecycle.shuttingDown) return;
    lifecycle.shuttingDown = true;
    logger.info('Shutdown started', { signal, delayMs: config.shutdown.delayMs });

    const force = setTimeout(() => {
      logger.error('Shutdown timed out, forcing exit');
      process.exit(1);
    }, config.shutdown.timeoutMs);
    force.unref();

    await new Promise((resolve) => setTimeout(resolve, config.shutdown.delayMs));

    server.close(async () => {
      try {
        await database.close();
      } finally {
        health.stop();
        logger.info('Shutdown complete');
        process.exit(0);
      }
    });
    server.closeIdleConnections();
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error('Fatal error', { error: err.message, stack: err.stack });
  process.exit(1);
});
