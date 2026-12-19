'use strict';

/**
 * Used by the Docker HEALTHCHECK instruction. Calls the LIVENESS endpoint
 * (not readiness), so a database outage never makes Docker mark the
 * container itself as broken. Uses only Node built-ins: no curl needed in the image.
 */
const http = require('node:http');

const port = process.env.PORT || 3000;
const req = http.get({ host: '127.0.0.1', port, path: '/health/live', timeout: 2000 }, (res) => {
  process.exit(res.statusCode === 200 ? 0 : 1);
});
req.on('timeout', () => {
  req.destroy();
  process.exit(1);
});
req.on('error', () => process.exit(1));
