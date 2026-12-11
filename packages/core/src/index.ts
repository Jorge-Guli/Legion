export * from './db/database.js';
export * from './db/repositories.js';
export * from './db/router-repository.js';
export * from './security/crypto.js';
export * from './adapters/types.js';
export * from './adapters/discovery.js';
export * from './adapters/antigravity.js';
export * from './adapters/claude.js';
export * from './adapters/opencode.js';
export * from './adapters/mock.js';
export * from './adapters/registry.js';
export * from './services/prompt-builder.js';
export * from './services/cli-commands.js';
export * from './services/session-service.js';
export * from './services/free-router-service.js';
export * from './server/http-server.js';

import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import { AdapterRegistry } from './adapters/registry.js';
import { openDatabase, resolveDefaultDbPath } from './db/database.js';
import { LegionRepository } from './db/repositories.js';
import { RouterRepository } from './db/router-repository.js';
import { SecretBox } from './security/crypto.js';
import { createLegionHttpApp } from './server/http-server.js';
import { FreeRouterService } from './services/free-router-service.js';
import { SessionService, type SessionServiceOptions } from './services/session-service.js';

export interface StartLegionCoreOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  dataDir?: string;
  adapters?: AdapterRegistry;
  seedDefaultAgents?: boolean;
}

export async function startLegionCore(options: StartLegionCoreOptions = {}) {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4780;
  const dbPath = options.dbPath ?? resolveDefaultDbPath();
  const dataDir =
    options.dataDir ??
    process.env.LEGION_DATA_DIR ??
    (dbPath === ':memory:' ? process.cwd() : dirname(dbPath));

  const db = openDatabase(dbPath);
  const secretBox = SecretBox.fromDataDir(dataDir, dbPath === ':memory:');
  const repo = new LegionRepository(db, secretBox);
  repo.encryptPlainApiKeys();
  const routerRepo = new RouterRepository(db, secretBox);
  // Los modelos del pool que salen de una conexión usan su URL y su clave actuales.
  const freeRouter = new FreeRouterService(routerRepo, (agentId) => {
    const agent = repo.getAgent(agentId);
    if (!agent?.baseUrl) return null;
    return { baseUrl: agent.baseUrl, apiKey: repo.getAgentApiKey(agentId) };
  });
  const adapters = options.adapters ?? new AdapterRegistry();
  // Clave efímera para el proxy de cuentas: solo la conocen este daemon y los CLIs que lanza.
  const proxyToken = randomBytes(24).toString('hex');
  const serviceOpts: SessionServiceOptions = {
    proxyToken,
    takeEndpointError: (key, since) => freeRouter.takeError(key, since),
  };
  const sessions = new SessionService(repo, adapters, serviceOpts);

  const httpApp = createLegionHttpApp(repo, sessions, freeRouter, routerRepo, proxyToken);
  const serverHandle = await httpApp.start(port, host);
  serviceOpts.apiBaseUrl = `http://${host}:${serverHandle.port}`;

  if (options.seedDefaultAgents !== false) {
    sessions.seedDefaultAccountsIfEmpty();
  }

  return {
    db,
    secretBox,
    repo,
    routerRepo,
    freeRouter,
    adapters,
    sessions,
    app: httpApp.app,
    port: serverHandle.port,
    host: serverHandle.host,
    close: async () => {
      await serverHandle.close();
      db.close();
    },
  };
}
