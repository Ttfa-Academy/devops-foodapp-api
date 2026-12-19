'use strict';

const { MongoClient } = require('mongodb');
const logger = require('./logger');

/**
 * Owns the single MongoClient for the process. The driver keeps a connection
 * pool internally, so one client is shared by every request.
 */
function createDatabase({ uri, dbName, serverSelectionTimeoutMS = 5000 }) {
  let client = null;
  let db = null;

  return {
    async connect() {
      if (!uri) throw new Error('MONGODB_URI is not set');
      client = new MongoClient(uri, {
        serverSelectionTimeoutMS,
        appName: 'devops-foodapp-api',
      });
      await client.connect();
      db = client.db(dbName);
      // Fail fast at startup if the database is not actually reachable.
      await db.command({ ping: 1 });
      logger.info('Connected to MongoDB', { dbName });
      return db;
    },

    /** Used by the readiness check. Resolves with nothing, throws if MongoDB is unreachable. */
    async ping() {
      if (!db) throw new Error('Database not connected');
      await db.command({ ping: 1 });
    },

    get db() {
      if (!db) throw new Error('Database not connected');
      return db;
    },

    get isConnected() {
      return db !== null;
    },

    async close() {
      if (client) {
        await client.close();
        logger.info('MongoDB connection closed');
      }
      client = null;
      db = null;
    },
  };
}

module.exports = { createDatabase };
