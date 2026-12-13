export * from './db/database.js';
export * from './db/repositories.js';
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
export * from './services/mcp-tokens.js';
export * from './services/child-sessions.js';
export * from './services/account-models.js';
export * from './services/account-proxy.js';
export * from './services/freellmapi-service.js';
export * from './server/http-server.js';
export * from './server/mcp-server.js';

import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { QwenAdapter } from './adapters/qwen.js';
import { AdapterRegistry } from './adapters/registry.js';
import { openDatabase, resolveDefaultDbPath } from './db/database.js';
import { LegionRepository } from './db/repositories.js';
import { SecretBox } from './security/crypto.js';
import { createLegionHttpApp } from './server/http-server.js';
import { AccountProxy, type AgentEndpointResolver } from './services/account-proxy.js';
import { FreeLlmApiService, isFreeLlmApiAccount } from './services/freellmapi-service.js';
import { ChildSessionService } from './services/child-sessions.js';
import { McpTokens } from './services/mcp-tokens.js';
import { SessionService, type SessionServiceOptions } from './services/session-service.js';

export interface StartLegionCoreOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  dataDir?: string;
  adapters?: AdapterRegistry;
  seedDefaultAgents?: boolean;
  /** Correr el FreeLLMAPI integrado. Por defecto sí, salvo `LEGION_FREELLMAPI=0`. */
  freellmapi?: boolean;
  /** Otro bundle de FreeLLMAPI (tests). */
  freellmapiServerPath?: string;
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
  const useFreeLlmApi = options.freellmapi ?? process.env.LEGION_FREELLMAPI !== '0';
  const freellmapi = new FreeLlmApiService(repo, secretBox, { dataDir, serverPath: options.freellmapiServerPath });
  /**
   * URL y clave actuales de una cuenta con endpoint. La de FreeLLMAPI depende del puerto en que arrancó;
   * las demás son las guardadas. Lo usan el proxy de cuentas y la lista de modelos.
   */
  const resolveEndpoint: AgentEndpointResolver = (agentId) => {
    const agent = repo.getAgent(agentId);
    if (!agent?.baseUrl) return null;
    if (isFreeLlmApiAccount(agent)) {
      const endpoint = freellmapi.endpoint();
      return endpoint ? { ...endpoint, freeLlmApi: true } : null;
    }
    return { baseUrl: agent.baseUrl, apiKey: repo.getAgentApiKey(agentId) };
  };
  const accountProxy = new AccountProxy(resolveEndpoint);
  // Qwen Code guarda sus sesiones y ajustes en una carpeta propia de Legion, nunca en ~/.qwen.
  const adapters = options.adapters ?? new AdapterRegistry({ qwen: new QwenAdapter({ home: join(dataDir, 'qwen') }) });
  // Clave efímera para el proxy de cuentas: solo la conocen este daemon y los CLIs que lanza.
  const proxyToken = randomBytes(24).toString('hex');
  const mcpTokens = new McpTokens();
  const serviceOpts: SessionServiceOptions = {
    proxyToken,
    mcp: { tokens: mcpTokens, url: () => (serviceOpts.apiBaseUrl ? `${serviceOpts.apiBaseUrl}/mcp` : null) },
    takeEndpointError: (key, since) => accountProxy.takeError(key, since),
  };
  const sessions = new SessionService(repo, adapters, serviceOpts);
  sessions.ensureChatsWorkspace(dataDir);
  // Una sola instancia: escucha el fin de los turnos. Las hijas que quedaron activas de la corrida anterior se marcan
  // `interrumpida` antes de aceptar turnos.
  const children = new ChildSessionService(repo, sessions);
  children.recoverOnBoot();

  const httpApp = createLegionHttpApp(repo, sessions, accountProxy, {
    proxyToken,
    resolveEndpoint,
    freellmapi: useFreeLlmApi ? freellmapi : undefined,
    children,
    mcpTokens,
  });
  const serverHandle = await httpApp.start(port, host);
  serviceOpts.apiBaseUrl = `http://${host}:${serverHandle.port}`;

  if (options.seedDefaultAgents !== false) {
    sessions.seedDefaultAccountsIfEmpty();
  }
  // FreeLLMAPI arranca en segundo plano: el daemon ya responde mientras tanto.
  if (useFreeLlmApi) void freellmapi.start().catch(() => {});

  return {
    db,
    secretBox,
    repo,
    accountProxy,
    adapters,
    sessions,
    children,
    mcpTokens,
    app: httpApp.app,
    port: serverHandle.port,
    host: serverHandle.host,
    freellmapi,
    close: async () => {
      await freellmapi.stop();
      await serverHandle.close();
      db.close();
    },
  };
}
