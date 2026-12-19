'use strict';

const crypto = require('node:crypto');
const express = require('express');
const logger = require('./logger');
const { menuRouter } = require('./routes/menu');
const { ordersRouter } = require('./routes/orders');

/**
 * Builds the Express app. Everything it needs is passed in, so tests can
 * create the app with fake repositories and a fake database.
 */
function createApp({ config, repos, health }) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // we run behind a load balancer / Nginx
  app.use(express.json({ limit: '10kb' }));

  // Request ID + access log (skips health probes, which would flood the logs).
  app.use((req, res, next) => {
    const id = req.get('x-request-id') || crypto.randomUUID();
    res.set('x-request-id', id);
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      if (req.originalUrl.startsWith('/health')) return;
      logger.info('request', {
        requestId: id,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
      });
    });
    next();
  });

  app.get('/', (req, res) => {
    res.json({
      service: config.serviceName,
      version: config.version,
      releaseId: config.releaseId,
      endpoints: [
        'GET  /api/menu',
        'GET  /api/menu/categories',
        'GET  /api/menu/:id',
        'POST /api/orders',
        'GET  /api/orders/:id',
        'GET  /health',
        'GET  /health/live',
        'GET  /health/ready',
        'GET  /health/startup',
      ],
    });
  });

  app.use('/health', health.router);
  app.use('/api/menu', menuRouter({ repos }));
  app.use('/api/orders', ordersRouter({ repos }));

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // Central error handler. Express 5 forwards errors from async handlers here.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body is not valid JSON' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body too large' });
    }
    if (err.status === 503) {
      return res.status(503).json({ error: err.message });
    }
    logger.error('Unhandled error', { error: err.message, stack: err.stack, path: req.originalUrl });
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };
