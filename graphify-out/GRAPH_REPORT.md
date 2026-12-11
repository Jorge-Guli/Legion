# Graph Report - Legion  (2026-12-11)

## Corpus Check
- 73 files · ~59,456 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 751 nodes · 1468 edges · 32 communities (28 shown, 4 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 15 edges (avg confidence: 0.73)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `b9294a98`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- codex.ts
- createLegionHttpApp
- useLegionStore.ts
- fetch-qwen.mjs
- discovery.ts
- devDependencies
- core/package.json
- src/types.ts
- core/src/index.ts
- session-service.ts
- Arquitectura de Legion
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
- database.ts
- Instalador de Windows
- build-core.mjs
- Grafo del código (graphify)

## God Nodes (most connected - your core abstractions)
1. `createLegionHttpApp()` - 45 edges
2. `LegionRepository` - 39 edges
3. `FreeLlmApiService` - 30 edges
4. `SessionService` - 25 edges
5. `RunRequest` - 24 edges
6. `RunResult` - 23 edges
7. `AgentAdapter` - 21 edges
8. `startLegionCore()` - 20 edges
9. `runAcpTurn()` - 17 edges
10. `resolveExecutable()` - 16 edges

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

## Communities (32 total, 4 thin omitted)

### Community 0 - "codex.ts"
Cohesion: 0.07
Nodes (53): AcpTurnOptions, answerPermission(), formatRpcError(), JsonRpcMessage, KIND_LABELS, lastLine(), PermissionOption, readTextFile() (+45 more)

### Community 1 - "createLegionHttpApp"
Cohesion: 0.07
Nodes (26): isSealed(), LegionRepository, nowIso(), parseApproval(), parseDirs(), rowToAgent(), rowToChatSession(), rowToMessage() (+18 more)

### Community 2 - "useLegionStore.ts"
Cohesion: 0.06
Nodes (51): App(), AccountInfoBlock(), barColor(), BucketRow(), formatReset(), formatTokens(), AddAgentModal(), AddAgentModalProps (+43 more)

### Community 3 - "fetch-qwen.mjs"
Cohesion: 0.20
Nodes (8): dependencies, here, pkgDir, QWEN_VERSION, res, root, target, version

### Community 4 - "discovery.ts"
Cohesion: 0.07
Nodes (38): listCodexModels(), CliProvider, CODEX_FALLBACK_MODELS, DEFAULT_QWEN_CLI, detectInstalledClis(), findInPath(), getVersion(), listAllCliModels() (+30 more)

### Community 6 - "devDependencies"
Cohesion: 0.04
Nodes (44): description, devDependencies, electron, electron-builder, electron-vite, @legion/shared, lucide-react, react (+36 more)

### Community 7 - "core/package.json"
Cohesion: 0.06
Nodes (35): hono, @hono/node-server, bin, legion-core, dependencies, hono, @hono/node-server, @legion/shared (+27 more)

### Community 8 - "src/types.ts"
Cohesion: 0.07
Nodes (29): AgentPreset, ANTIGRAVITY_FALLBACK_MODELS, CLAUDE_DEFAULT_MODELS, DEFAULT_AGENT_PRESETS, ENDPOINT_PRESETS, EndpointPresetConfig, AccountIdentity, AccountInfo (+21 more)

### Community 9 - "core/src/index.ts"
Cohesion: 0.05
Nodes (23): AdapterRegistry, dataDir, dbPath, port, resolveDefaultDbPath(), startLegionCore(), StartLegionCoreOptions, decryptSecret() (+15 more)

### Community 10 - "session-service.ts"
Cohesion: 0.17
Nodes (15): describe(), frontmatter(), isDir(), listCliCommands(), listDir(), safeRead(), scanCommands(), scanSkills() (+7 more)

### Community 11 - "Arquitectura de Legion"
Cohesion: 0.12
Nodes (21): AGENTS.md (engineering rules), Monorepo package boundaries (shared <- core, desktop), Use node:sqlite, never better-sqlite3, ToS-safe policy and auth isolation, Arquitectura de Legion, Account proxy (/v1/accounts/:id), FreeLLMAPI dentro de Legion, Decision: package FreeLLMAPI unmodified, swap to node:sqlite (+13 more)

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

### Community 29 - "database.ts"
Cohesion: 0.10
Nodes (21): addApprovalColumn(), addPoolAgentColumn(), cleanRawCliReplies(), columnsOf(), dropProviderCheck(), LEGACY_TABLES, migrateFromAgentsModel(), migratePermissionModes() (+13 more)

### Community 32 - "Instalador de Windows"
Cohesion: 0.29
Nodes (6): Armarlo, Instalador de Windows, Lo que el instalador no resuelve, Probado, Probar sin tocar el Legion de todos los días, Qué hay adentro

### Community 34 - "build-core.mjs"
Cohesion: 0.33
Nodes (5): entry, here, outDir, outfile, root

### Community 35 - "Grafo del código (graphify)"
Cohesion: 0.40
Nodes (4): Actualizar, Consultar, Grafo del código (graphify), Qué entra

## Knowledge Gaps
- **264 isolated node(s):** `name`, `version`, `private`, `type`, `main` (+259 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createLegionHttpApp()` connect `createLegionHttpApp` to `core/src/index.ts`, `discovery.ts`, `database.ts`, `core/package.json`?**
  _High betweenness centrality (0.125) - this node is a cross-community bridge._
- **Why does `hono` connect `core/package.json` to `createLegionHttpApp`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._
- **What connects `name`, `version`, `private` to the rest of the system?**
  _264 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `codex.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.0683362453892448 - nodes in this community are weakly interconnected._
- **Should `createLegionHttpApp` be split into smaller, more focused modules?**
  _Cohesion score 0.06726606726606726 - nodes in this community are weakly interconnected._
- **Should `useLegionStore.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06246799795186892 - nodes in this community are weakly interconnected._
- **Should `discovery.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06531204644412192 - nodes in this community are weakly interconnected._