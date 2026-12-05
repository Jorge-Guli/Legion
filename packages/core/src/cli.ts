#!/usr/bin/env node
import { dirname } from 'node:path';
import { resolveDefaultDbPath } from './db/database.js';
import { startLegionCore } from './index.js';

const port = Number(process.env.LEGION_PORT || 4780);
const host = process.env.LEGION_HOST || '127.0.0.1';
const dbPath = resolveDefaultDbPath();
const dataDir = dirname(dbPath);

const instance = await startLegionCore({ port, host, dbPath, dataDir });
console.log(`[legion-core] listening on http://${instance.host}:${instance.port} (db: ${dbPath})`);

const shutdown = async () => {
  await instance.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
