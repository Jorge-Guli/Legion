# Graph Report - Legion  (2026-12-12)

## Corpus Check
- 87 files · ~73,423 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 861 nodes · 1627 edges · 42 communities (38 shown, 4 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 17 edges (avg confidence: 0.74)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `0c855edd`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- codex.ts
- createLegionHttpApp
- useLegionStore.ts
- fetch-qwen.mjs
- discovery.ts
- FreeLlmApiService
- devDependencies
- core/package.json
- src/types.ts
- database.ts
- session-service.ts
- DeepSeek Harness (`@deepseek-ai/dsh`)
- compilerOptions
- compilerOptions
- shared/package.json
- compilerOptions
- LivePermissionRequest (generic live permission)
- compilerOptions
- scripts
- build-freellmapi.mjs
- main/index.ts
- core/tsconfig.json
- shared/tsconfig.json
- env.d.ts
- preload/index.ts
- Preset to FreeLLMAPI platform mapping
- Windows PowerShell 5.1 syntax rules
- Pantalla de Configuración y selector de cuenta con búsqueda
- Review Focus
- accounts.test.ts
- Instalador de Windows
- Panel izquierdo con sesiones, y sesiones sin proyecto ("Chats")
- build-core.mjs
- Grafo del código (graphify)
- Review Focus
- core/src/index.ts
- account-proxy.ts
- freellmapi-service.ts
- .getAgentApiKey
- startLegionCore

## God Nodes (most connected - your core abstractions)
1. `createLegionHttpApp()` - 45 edges
2. `LegionRepository` - 41 edges
3. `FreeLlmApiService` - 31 edges
4. `SessionService` - 28 edges
5. `RunRequest` - 24 edges
6. `RunResult` - 23 edges
7. `AgentAdapter` - 21 edges
8. `startLegionCore()` - 20 edges
9. `useLegionStore` - 19 edges
10. `runAcpTurn()` - 17 edges

## Surprising Connections (you probably didn't know these)
- `Modelos gratis pool (failover)` --semantically_similar_to--> `Free Pool Router (/v1 with failover)`  [INFERRED] [semantically similar]
  docs/modelos-gratis.md → README.md
- `pnpm-workspace.yaml (allowBuilds)` --rationale_for--> `AGENTS.md (engineering rules)`  [INFERRED]
  pnpm-workspace.yaml → AGENTS.md
- `Product model: accounts + sessions` --shares_data_with--> `Data model (workspaces, agents, chat_sessions, cli_sessions, router_providers)`  [INFERRED]
  AGENTS.md → docs/arquitectura.md
- `Monorepo package boundaries (shared <- core, desktop)` --references--> `pnpm-workspace.yaml (allowBuilds)`  [INFERRED]
  AGENTS.md → pnpm-workspace.yaml
- `Legion README` --references--> `Permisos y preguntas en vivo`  [EXTRACTED]
  README.md → docs/permisos-en-vivo.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **CLI live-permission protocols behind adapters** — docs_permisos_claude_stream_json, docs_permisos_acp_protocol, docs_permisos_codex_app_server, docs_arquitectura_adapters [EXTRACTED 0.95]
- **Free-model routing stack (pool, account proxy, FreeLLMAPI)** — docs_modelos_gratis_pool, docs_arquitectura_account_proxy, docs_freellmapi_service, readme_free_pool_router [EXTRACTED 0.90]

## Communities (42 total, 4 thin omitted)

### Community 0 - "codex.ts"
Cohesion: 0.07
Nodes (52): AcpTurnOptions, answerPermission(), formatRpcError(), JsonRpcMessage, KIND_LABELS, lastLine(), PermissionOption, readTextFile() (+44 more)

### Community 1 - "createLegionHttpApp"
Cohesion: 0.07
Nodes (25): LegionRepository, nowIso(), parseApproval(), parseDirs(), rowToAgent(), rowToChatSession(), rowToMessage(), rowToWorkspace() (+17 more)

### Community 2 - "useLegionStore.ts"
Cohesion: 0.06
Nodes (57): App(), AccountInfoBlock(), barColor(), BucketRow(), formatReset(), formatTokens(), AccountPicker(), Section (+49 more)

### Community 3 - "fetch-qwen.mjs"
Cohesion: 0.20
Nodes (8): dependencies, here, pkgDir, QWEN_VERSION, res, root, target, version

### Community 4 - "discovery.ts"
Cohesion: 0.08
Nodes (33): listCodexModels(), CliProvider, CODEX_FALLBACK_MODELS, DEFAULT_QWEN_CLI, detectInstalledClis(), findInPath(), getVersion(), InteractiveProcess (+25 more)

### Community 5 - "FreeLlmApiService"
Cohesion: 0.15
Nodes (3): FreeLlmApiService, freePort(), sleep()

### Community 6 - "devDependencies"
Cohesion: 0.04
Nodes (44): description, devDependencies, electron, electron-builder, electron-vite, @legion/shared, lucide-react, react (+36 more)

### Community 7 - "core/package.json"
Cohesion: 0.06
Nodes (35): hono, @hono/node-server, bin, legion-core, dependencies, hono, @hono/node-server, @legion/shared (+27 more)

### Community 8 - "src/types.ts"
Cohesion: 0.06
Nodes (42): ACCOUNT_GROUP_LABEL, accountGroup, accountKind(), byName(), feedsFreeLlmApi(), filterAccounts(), fold(), GROUP_ORDER (+34 more)

### Community 9 - "database.ts"
Cohesion: 0.10
Nodes (22): addApprovalColumn(), addFavoriteToAgents(), addPoolAgentColumn(), columnsOf(), dropProviderCheck(), LEGACY_TABLES, migrateFromAgentsModel(), migratePermissionModes() (+14 more)

### Community 10 - "session-service.ts"
Cohesion: 0.17
Nodes (15): describe(), frontmatter(), isDir(), listCliCommands(), listDir(), safeRead(), scanCommands(), scanSkills() (+7 more)

### Community 11 - "DeepSeek Harness (`@deepseek-ai/dsh`)"
Cohesion: 0.07
Nodes (31): AGENTS.md (engineering rules), Monorepo package boundaries (shared <- core, desktop), Use node:sqlite, never better-sqlite3, ToS-safe policy and auth isolation, Arquitectura de Legion, Account proxy (/v1/accounts/:id), CLI candidatos para las cuentas de API, Comparación (+23 more)

### Community 12 - "compilerOptions"
Cohesion: 0.10
Nodes (20): compilerOptions, declaration, declarationMap, jsx, lib, module, moduleResolution, noEmit (+12 more)

### Community 13 - "compilerOptions"
Cohesion: 0.11
Nodes (17): compilerOptions, composite, declaration, declarationMap, jsx, lib, module, moduleResolution (+9 more)

### Community 14 - "shared/package.json"
Cohesion: 0.12
Nodes (16): dependencies, zod, devDependencies, typescript, exports, typescript, zod, main (+8 more)

### Community 15 - "compilerOptions"
Cohesion: 0.12
Nodes (15): compilerOptions, composite, declaration, declarationMap, module, moduleResolution, sourceMap, types (+7 more)

### Community 16 - "LivePermissionRequest (generic live permission)"
Cohesion: 0.13
Nodes (15): Product model: accounts + sessions, Renderer index.html (Mission Control), CLI adapters (claude, antigravity, codex, opencode, mock), Legion core daemon (127.0.0.1:4780), Data model (workspaces, agents, chat_sessions, cli_sessions, router_providers), Electron main (spawns daemon), SessionService (per-session queue), Turn flow (message to CLI and back) (+7 more)

### Community 17 - "compilerOptions"
Cohesion: 0.13
Nodes (14): compilerOptions, declaration, declarationMap, esModuleInterop, forceConsistentCasingInFileNames, lib, module, moduleResolution (+6 more)

### Community 18 - "scripts"
Cohesion: 0.11
Nodes (18): esbuild, description, devDependencies, esbuild, engines, node, pnpm, name (+10 more)

### Community 19 - "build-freellmapi.mjs"
Cohesion: 0.18
Nodes (10): { build }, commit, DB_INDEX, here, nodeSqliteEverywhere, outDir, outfile, require (+2 more)

### Community 20 - "main/index.ts"
Cohesion: 0.27
Nodes (7): createMainWindow(), currentDir, ensureCoreDaemon(), isCoreHealthy(), resolveCoreCliPath(), resolvePreloadPath(), singleInstance

### Community 21 - "core/tsconfig.json"
Cohesion: 0.25
Nodes (7): compilerOptions, outDir, rootDir, extends, include, src/**/*.ts, ../../tsconfig.base.json

### Community 22 - "shared/tsconfig.json"
Cohesion: 0.25
Nodes (7): compilerOptions, outDir, rootDir, extends, include, src/**/*.ts, ../../tsconfig.base.json

### Community 29 - "Pantalla de Configuración y selector de cuenta con búsqueda"
Cohesion: 0.10
Nodes (19): "Alimenta a Gratis", Anti-objetivos, Configuración → Cuentas, Configuración → FreeLLMAPI, Configuración → Skills, Diseño, Enfoques considerados, Favoritas (+11 more)

### Community 30 - "Review Focus"
Cohesion: 0.18
Nodes (10): Global Constraints, Pantalla de Configuración y selector de cuenta — Implementation Plan, Review Focus, Task 1: Lógica de cuentas en `@legion/shared`, Task 2: Favoritas en la base (migración v11) y en la API, Task 3: Estado de navegación en el store y `Esc` de los modales, Task 4: Selector de cuenta con búsqueda en el chat, Task 5: Pantalla de Configuración (marco, FreeLLMAPI y Skills) y panel izquierdo de trabajo (+2 more)

### Community 31 - "accounts.test.ts"
Cohesion: 0.29
Nodes (5): claude, codex, gratis, groq, openrouter

### Community 32 - "Instalador de Windows"
Cohesion: 0.29
Nodes (6): Armarlo, Instalador de Windows, Lo que el instalador no resuelve, Probado, Probar sin tocar el Legion de todos los días, Qué hay adentro

### Community 33 - "Panel izquierdo con sesiones, y sesiones sin proyecto ("Chats")"
Cohesion: 0.14
Nodes (13): Anti-objetivos, Casos a cuidar, Chat (`SessionChat.tsx`), Datos y daemon (`@legion/core`, `@legion/shared`), Diseño, Enfoques considerados, No objetivos, Objetivos (+5 more)

### Community 34 - "build-core.mjs"
Cohesion: 0.33
Nodes (5): entry, here, outDir, outfile, root

### Community 35 - "Grafo del código (graphify)"
Cohesion: 0.40
Nodes (4): Actualizar, Consultar, Grafo del código (graphify), Qué entra

### Community 36 - "Review Focus"
Cohesion: 0.25
Nodes (7): Global Constraints, Panel izquierdo con sesiones y Chats — Implementation Plan, Review Focus, Task 1: Workspace Chats y sesiones globales en el daemon, Task 2: Store con todas las sesiones, Task 3: Panel izquierdo con Chats y sesiones; chat sin pestañas, Task 4: Docs y mapa

### Community 37 - "core/src/index.ts"
Cohesion: 0.15
Nodes (5): AdapterRegistry, StartLegionCoreOptions, decryptSecret(), SecretBox, tempDirs

### Community 38 - "account-proxy.ts"
Cohesion: 0.22
Nodes (10): AccountProxy, AgentEndpointResolver, ATTEMPT_REASON, describeAttemptTrail(), finalError(), freeLlmApiPause(), passThrough(), upstreamMessage() (+2 more)

### Community 39 - "freellmapi-service.ts"
Cohesion: 0.20
Nodes (8): DeclarativeConfig, DEFAULT_SERVER_PATH, FallbackRow, FREELLMAPI_ACCOUNT_ID, here, keyedProvidersFirst(), Secrets, tempDirs

### Community 40 - ".getAgentApiKey"
Cohesion: 0.24
Nodes (3): isSealed(), encryptSecret(), CUSTOM_PRESETS

### Community 41 - "startLegionCore"
Cohesion: 0.25
Nodes (5): dataDir, dbPath, port, resolveDefaultDbPath(), startLegionCore()

## Knowledge Gaps
- **320 isolated node(s):** `name`, `version`, `private`, `type`, `main` (+315 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createLegionHttpApp()` connect `createLegionHttpApp` to `discovery.ts`, `core/src/index.ts`, `account-proxy.ts`, `core/package.json`, `.getAgentApiKey`, `startLegionCore`, `database.ts`?**
  _High betweenness centrality (0.091) - this node is a cross-community bridge._
- **Why does `FreeLlmApiService` connect `FreeLlmApiService` to `discovery.ts`, `core/src/index.ts`, `freellmapi-service.ts`, `.getAgentApiKey`, `startLegionCore`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._
- **Why does `hono` connect `core/package.json` to `createLegionHttpApp`?**
  _High betweenness centrality (0.040) - this node is a cross-community bridge._
- **What connects `name`, `version`, `private` to the rest of the system?**
  _320 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `codex.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07195455501788345 - nodes in this community are weakly interconnected._
- **Should `createLegionHttpApp` be split into smaller, more focused modules?**
  _Cohesion score 0.06826506826506827 - nodes in this community are weakly interconnected._
- **Should `useLegionStore.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05693693693693694 - nodes in this community are weakly interconnected._