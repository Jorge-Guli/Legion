# Graph Report - Legion  (2026-12-11)

## Corpus Check
- 71 files · ~56,579 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 725 nodes · 1408 edges · 36 communities (31 shown, 5 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 15 edges (avg confidence: 0.73)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `e31a50de`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- codex.ts
- createLegionHttpApp
- useLegionStore.ts
- core/src/index.ts
- discovery.ts
- repositories.ts
- devDependencies
- core/package.json
- src/types.ts
- FreeLlmApiService
- session-service.ts
- Arquitectura de Legion
- compilerOptions
- compilerOptions
- shared/package.json
- compilerOptions
- LivePermissionRequest (generic live permission)
- compilerOptions
- package.json
- build-freellmapi.mjs
- main/index.ts
- core/tsconfig.json
- shared/tsconfig.json
- env.d.ts
- preload/index.ts
- Preset to FreeLLMAPI platform mapping
- Windows PowerShell 5.1 syntax rules
- database.ts
- freellmapi-service.ts
- skills-service.ts
- Instalador de Windows
- sessions.test.ts
- build-core.mjs
- Grafo del código (graphify)

## God Nodes (most connected - your core abstractions)
1. `createLegionHttpApp()` - 44 edges
2. `LegionRepository` - 39 edges
3. `FreeLlmApiService` - 30 edges
4. `SessionService` - 25 edges
5. `RunRequest` - 21 edges
6. `RunResult` - 20 edges
7. `startLegionCore()` - 20 edges
8. `AgentAdapter` - 19 edges
9. `resolveExecutable()` - 16 edges
10. `runAcpTurn()` - 15 edges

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

## Communities (36 total, 5 thin omitted)

### Community 0 - "codex.ts"
Cohesion: 0.08
Nodes (47): AcpTurnOptions, answerPermission(), formatRpcError(), JsonRpcMessage, KIND_LABELS, lastLine(), PermissionOption, readTextFile() (+39 more)

### Community 1 - "createLegionHttpApp"
Cohesion: 0.07
Nodes (21): LegionRepository, nowIso(), rowToAgent(), rowToWorkspace(), createLegionHttpApp(), detectGit(), SessionService, AgentProviderSchema (+13 more)

### Community 2 - "useLegionStore.ts"
Cohesion: 0.06
Nodes (51): App(), AccountInfoBlock(), barColor(), BucketRow(), formatReset(), formatTokens(), AddAgentModal(), AddAgentModalProps (+43 more)

### Community 3 - "core/src/index.ts"
Cohesion: 0.13
Nodes (10): AdapterRegistry, dataDir, dbPath, port, resolveDefaultDbPath(), startLegionCore(), StartLegionCoreOptions, isFreeLlmApiAccount() (+2 more)

### Community 4 - "discovery.ts"
Cohesion: 0.06
Nodes (37): listCodexModels(), CliProvider, CODEX_FALLBACK_MODELS, detectInstalledClis(), findInPath(), getVersion(), InteractiveProcess, listAllCliModels() (+29 more)

### Community 5 - "repositories.ts"
Cohesion: 0.13
Nodes (8): isSealed(), parseApproval(), parseDirs(), rowToChatSession(), rowToMessage(), decryptSecret(), encryptSecret(), SecretBox

### Community 6 - "devDependencies"
Cohesion: 0.04
Nodes (44): description, devDependencies, electron, electron-builder, electron-vite, @legion/shared, lucide-react, react (+36 more)

### Community 7 - "core/package.json"
Cohesion: 0.06
Nodes (35): hono, @hono/node-server, bin, legion-core, dependencies, hono, @hono/node-server, @legion/shared (+27 more)

### Community 8 - "src/types.ts"
Cohesion: 0.07
Nodes (29): AgentPreset, ANTIGRAVITY_FALLBACK_MODELS, CLAUDE_DEFAULT_MODELS, DEFAULT_AGENT_PRESETS, ENDPOINT_PRESETS, EndpointPresetConfig, AccountIdentity, AccountInfo (+21 more)

### Community 10 - "session-service.ts"
Cohesion: 0.19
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

### Community 18 - "package.json"
Cohesion: 0.11
Nodes (17): esbuild, description, devDependencies, esbuild, engines, node, pnpm, name (+9 more)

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
Cohesion: 0.31
Nodes (11): addApprovalColumn(), addPoolAgentColumn(), columnsOf(), dropProviderCheck(), LEGACY_TABLES, migrateFromAgentsModel(), migratePermissionModes(), migrateSchema() (+3 more)

### Community 30 - "freellmapi-service.ts"
Cohesion: 0.17
Nodes (9): DeclarativeConfig, DEFAULT_SERVER_PATH, FREELLMAPI_ACCOUNT_ID, freePort(), here, PLATFORM_BY_PRESET, Secrets, sleep() (+1 more)

### Community 31 - "skills-service.ts"
Cohesion: 0.36
Nodes (4): listSkillsIn(), readDescription(), SkillInfo, SkillsService

### Community 32 - "Instalador de Windows"
Cohesion: 0.29
Nodes (6): Armarlo, Instalador de Windows, Lo que el instalador no resuelve, Probado, Probar sin tocar el Legion de todos los días, Qué hay adentro

### Community 33 - "sessions.test.ts"
Cohesion: 0.40
Nodes (3): boot(), createTempDir(), tempDirs

### Community 34 - "build-core.mjs"
Cohesion: 0.33
Nodes (5): entry, here, outDir, outfile, root

### Community 35 - "Grafo del código (graphify)"
Cohesion: 0.40
Nodes (4): Actualizar, Consultar, Grafo del código (graphify), Qué entra

## Knowledge Gaps
- **253 isolated node(s):** `name`, `version`, `private`, `type`, `main` (+248 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createLegionHttpApp()` connect `createLegionHttpApp` to `core/src/index.ts`, `discovery.ts`, `skills-service.ts`, `core/package.json`?**
  _High betweenness centrality (0.128) - this node is a cross-community bridge._
- **Why does `hono` connect `core/package.json` to `createLegionHttpApp`?**
  _High betweenness centrality (0.050) - this node is a cross-community bridge._
- **What connects `name`, `version`, `private` to the rest of the system?**
  _253 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `codex.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07941777323799795 - nodes in this community are weakly interconnected._
- **Should `createLegionHttpApp` be split into smaller, more focused modules?**
  _Cohesion score 0.0744466800804829 - nodes in this community are weakly interconnected._
- **Should `useLegionStore.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06246799795186892 - nodes in this community are weakly interconnected._
- **Should `core/src/index.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.12987012987012986 - nodes in this community are weakly interconnected._