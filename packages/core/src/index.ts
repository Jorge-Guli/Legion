export * from './db/database.js';
export * from './db/repositories.js';
export * from './db/router-repository.js';
export * from './db/specialist-repository.js';
export * from './db/swarm-repository.js';
export * from './security/crypto.js';
export * from './adapters/types.js';
export * from './adapters/discovery.js';
export * from './adapters/antigravity.js';
export * from './adapters/claude.js';
export * from './adapters/opencode.js';
export * from './adapters/mock.js';
export * from './adapters/registry.js';
export * from './services/file-lock-service.js';
export * from './services/workspace-manager.js';
export * from './services/mcp-config-gen.js';
export * from './services/handoff-engine.js';
export * from './services/prompt-builder.js';
export * from './services/team-orchestrator.js';
export * from './services/swarm-engine.js';
export * from './services/free-router-service.js';
export * from './mcp/mcp-server.js';
export * from './server/http-server.js';

import { dirname } from 'node:path';
import { AdapterRegistry } from './adapters/registry.js';
import { openDatabase, resolveDefaultDbPath } from './db/database.js';
import { LegionRepository } from './db/repositories.js';
import { RouterRepository } from './db/router-repository.js';
import { SpecialistRepository } from './db/specialist-repository.js';
import { SwarmRepository } from './db/swarm-repository.js';
import { SecretBox } from './security/crypto.js';
import { createLegionHttpApp } from './server/http-server.js';
import { FileLockService } from './services/file-lock-service.js';
import { FreeRouterService } from './services/free-router-service.js';
import { HandoffEngine } from './services/handoff-engine.js';
import { SwarmEngine } from './services/swarm-engine.js';
import { TeamOrchestrator } from './services/team-orchestrator.js';
import { WorkspaceManager } from './services/workspace-manager.js';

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
  const repo = new LegionRepository(db);
  const swarmRepo = new SwarmRepository(db);
  const routerRepo = new RouterRepository(db, secretBox);
  const specialistRepo = new SpecialistRepository(db);
  const freeRouter = new FreeRouterService(routerRepo);
  const adapters = options.adapters ?? new AdapterRegistry();
  const workspaceManager = new WorkspaceManager();
  const fileLocks = new FileLockService(repo);
  const handoffEngine = new HandoffEngine(repo, workspaceManager);
  const orchestratorOpts = {
    dataDir,
    mcpUrl: `http://${host}:${port}/mcp`,
    apiBaseUrl: `http://${host}:${port}`,
  };
  const orchestrator = new TeamOrchestrator(
    repo,
    adapters,
    workspaceManager,
    fileLocks,
    handoffEngine,
    orchestratorOpts,
    specialistRepo
  );
  const swarmEngine = new SwarmEngine(repo, swarmRepo, adapters, workspaceManager, orchestratorOpts);

  const httpApp = createLegionHttpApp(repo, orchestrator, swarmEngine, freeRouter, routerRepo);
  const serverHandle = await httpApp.start(port, host);
  orchestratorOpts.mcpUrl = `http://${host}:${serverHandle.port}/mcp`;
  orchestratorOpts.apiBaseUrl = `http://${host}:${serverHandle.port}`;

  if (options.seedDefaultAgents !== false) {
    orchestrator.seedDefaultAgentsIfEmpty();
    orchestrator.seedDefaultSpecialistsIfEmpty();
  }

  return {
    db,
    secretBox,
    repo,
    swarmRepo,
    routerRepo,
    specialistRepo,
    freeRouter,
    adapters,
    workspaceManager,
    fileLocks,
    handoffEngine,
    orchestrator,
    swarmEngine,
    app: httpApp.app,
    port: serverHandle.port,
    host: serverHandle.host,
    close: async () => {
      await serverHandle.close();
      db.close();
    },
  };
}
