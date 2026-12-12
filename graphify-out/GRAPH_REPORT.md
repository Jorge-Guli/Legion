# Graph Report - .  (2026-12-12)

## Corpus Check
- 65 files · ~74,812 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 800 nodes · 1569 edges · 46 communities (41 shown, 5 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 23 edges (avg confidence: 0.79)
- Token cost: 215,271 input · 0 output

## Community Hubs (Navigation)
- ACP Live Permissions
- SQLite Repository
- Desktop Renderer UI
- Shared Accounts Model
- CLI Discovery & Adapters
- Docs: Rules & Release
- FreeLLMAPI Service
- Desktop Dependencies
- Mock Adapter & Registry
- Root Package Config
- Daemon Startup
- Shared Package Config
- Account Proxy
- Base TS Config
- Specs & Plans (UI)
- DB Migrations
- Dev Type Deps
- Secret Encryption
- Desktop Package Scripts
- Core Runtime Deps
- Desktop TS Config
- Session Service & Prompts
- FreeLLMAPI Bundle Build
- Electron Main Process
- Web TS Options
- CLI Slash Commands
- Qwen Fetch Script
- Node TS Options
- Core Package Manifest
- Renderer TS Options
- TS Lib Targets
- Row Mappers
- Accounts Tests
- Core TS Config
- Shared TS Config
- Qwen Adapter
- FreeLLMAPI Types
- Core Bundle Build
- Web TS Include
- Root Scripts
- Preload Bridge Types
- Tailwind
- Preload API
- Renderer HTML

## God Nodes (most connected - your core abstractions)
1. `createLegionHttpApp()` - 42 edges
2. `LegionRepository` - 41 edges
3. `FreeLlmApiService` - 32 edges
4. `SessionService` - 29 edges
5. `useLegionStore` - 19 edges
6. `startLegionCore()` - 19 edges
7. `RunRequest` - 18 edges
8. `RunResult` - 18 edges
9. `runAcpTurn()` - 16 edges
10. `AgentAdapter` - 16 edges

## Surprising Connections (you probably didn't know these)
- `ensureChatsWorkspace` --conceptually_related_to--> `SessionService`  [EXTRACTED]
  docs/superpowers/plans/2026-12-12-sidebar-sesiones-y-chats.md → packages/core/src/services/session-service.ts
- `shared accounts.ts (filterAccounts, orderPickerAccounts, feedsFreeLlmApi)` --shares_data_with--> `FreeLlmApiService`  [EXTRACTED]
  docs/superpowers/plans/2026-12-12-pantalla-configuracion.md → packages/core/src/services/freellmapi-service.ts
- `Security and terms of use (official CLIs only)` --semantically_similar_to--> `ToS-safe policy and auth isolation`  [INFERRED] [semantically similar]
  README.md → AGENTS.md
- `Windows installer rules (NSIS, Electron Node)` --semantically_similar_to--> `Electron's Node runs daemon, FreeLLMAPI and Qwen (ELECTRON_RUN_AS_NODE)`  [INFERRED] [semantically similar]
  AGENTS.md → docs/instalador.md
- `Bundled Qwen Code rules` --semantically_similar_to--> `Qwen Code (bundled CLI for endpoint accounts)`  [INFERRED] [semantically similar]
  AGENTS.md → docs/modelos-gratis.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Signed Windows release pipeline** — _github_workflows_release, docs_firma_de_codigo_signpath, apps_desktop_electron_builder, docs_firma_de_codigo [EXTRACTED 0.95]
- **CLI adapters with live permission protocols** — docs_permisos_en_vivo_acp, docs_permisos_en_vivo_claude_stream_json, docs_permisos_en_vivo_codex_app_server, docs_arquitectura_adapters [EXTRACTED 0.90]
- **Endpoint account turn flow via proxy** — docs_modelos_gratis_qwen_code, docs_arquitectura_account_proxy, docs_freellmapi_service, docs_modelos_gratis_cut_not_hang [EXTRACTED 0.90]

## Communities (46 total, 5 thin omitted)

### Community 0 - "ACP Live Permissions"
Cohesion: 0.07
Nodes (49): AcpTurnOptions, answerPermission(), formatRpcError(), JsonRpcMessage, KIND_LABELS, lastLine(), PermissionOption, readTextFile() (+41 more)

### Community 1 - "SQLite Repository"
Cohesion: 0.07
Nodes (21): LegionRepository, nowIso(), rowToAgent(), rowToWorkspace(), createLegionHttpApp(), detectGit(), SessionService, AgentProviderSchema (+13 more)

### Community 2 - "Desktop Renderer UI"
Cohesion: 0.06
Nodes (57): App(), AccountInfoBlock(), barColor(), BucketRow(), formatReset(), formatTokens(), AccountPicker(), Section (+49 more)

### Community 3 - "Shared Accounts Model"
Cohesion: 0.05
Nodes (43): ACCOUNT_GROUP_LABEL, AccountGroup, accountKind(), byName(), CUSTOM_PRESETS, feedsFreeLlmApi(), filterAccounts(), fold() (+35 more)

### Community 4 - "CLI Discovery & Adapters"
Cohesion: 0.07
Nodes (36): listCodexModels(), CliProvider, CODEX_FALLBACK_MODELS, DEFAULT_QWEN_CLI, detectInstalledClis(), findInPath(), getVersion(), listAllCliModels() (+28 more)

### Community 5 - "Docs: Rules & Release"
Cohesion: 0.07
Nodes (48): release.yml (Release workflow), Two-step SignPath signing (Legion.exe then installer), Draft GitHub release with SHA-256, AGENTS.md engineering rules, pnpm allowBuilds restriction, Bundled Qwen Code rules, Embedded FreeLLMAPI rules, Code map (graphify) (+40 more)

### Community 6 - "FreeLLMAPI Service"
Cohesion: 0.12
Nodes (4): FreeLlmApiService, freePort(), keyedProvidersFirst(), sleep()

### Community 7 - "Desktop Dependencies"
Cohesion: 0.08
Nodes (25): devDependencies, electron, electron-builder, electron-vite, lucide-react, react, react-dom, @tailwindcss/vite (+17 more)

### Community 8 - "Mock Adapter & Registry"
Cohesion: 0.16
Nodes (7): MockAdapter, MockHandler, AdapterRegistry, StartLegionCoreOptions, FREELLMAPI_ACCOUNT_ID, tempDirs, tempDirs

### Community 9 - "Root Package Config"
Cohesion: 0.11
Nodes (18): esbuild, description, devDependencies, esbuild, engines, node, pnpm, name (+10 more)

### Community 10 - "Daemon Startup"
Cohesion: 0.17
Nodes (10): dataDir, dbPath, port, openDatabase(), resolveDefaultDbPath(), startLegionCore(), boot(), createTempDir() (+2 more)

### Community 11 - "Shared Package Config"
Cohesion: 0.12
Nodes (15): dependencies, zod, devDependencies, typescript, exports, zod, main, name (+7 more)

### Community 12 - "Account Proxy"
Cohesion: 0.22
Nodes (10): AccountProxy, AgentEndpointResolver, ATTEMPT_REASON, describeAttemptTrail(), finalError(), freeLlmApiPause(), passThrough(), upstreamMessage() (+2 more)

### Community 13 - "Base TS Config"
Cohesion: 0.13
Nodes (14): compilerOptions, declaration, declarationMap, esModuleInterop, forceConsistentCasingInFileNames, lib, module, moduleResolution (+6 more)

### Community 14 - "Specs & Plans (UI)"
Cohesion: 0.15
Nodes (14): Plan: Pantalla de Configuración y selector de cuenta, shared accounts.ts (filterAccounts, orderPickerAccounts, feedsFreeLlmApi), Plan: Panel izquierdo con sesiones y Chats, ensureChatsWorkspace, Spec: Pantalla de Configuración y selector de cuenta, AccountPicker searchable dropdown, Settings Accounts table, Alimenta a Gratis (feeds FreeLLMAPI) rule (+6 more)

### Community 15 - "DB Migrations"
Cohesion: 0.29
Nodes (13): addApprovalColumn(), addFavoriteToAgents(), addPoolAgentColumn(), cleanRawCliReplies(), columnsOf(), dropProviderCheck(), LEGACY_TABLES, migrateFromAgentsModel() (+5 more)

### Community 16 - "Dev Type Deps"
Cohesion: 0.15
Nodes (13): @types/node, typescript, @types/node, typescript, devDependencies, tsx, @types/node, @types/ws (+5 more)

### Community 17 - "Secret Encryption"
Cohesion: 0.19
Nodes (4): decryptSecret(), encryptSecret(), SecretBox, tempDirs

### Community 18 - "Desktop Package Scripts"
Cohesion: 0.17
Nodes (11): description, main, name, private, scripts, build, dev, dist (+3 more)

### Community 19 - "Core Runtime Deps"
Cohesion: 0.17
Nodes (12): @legion/shared, @legion/shared, hono, @hono/node-server, dependencies, hono, @hono/node-server, @legion/shared (+4 more)

### Community 20 - "Desktop TS Config"
Cohesion: 0.18
Nodes (10): extends, include, electron.vite.config.ts, src/**/*.ts, ../../tsconfig.base.json, extends, include, src/main/**/*.ts (+2 more)

### Community 21 - "Session Service & Prompts"
Cohesion: 0.29
Nodes (6): buildPrompt(), buildSessionContext(), clip(), isSlashCommand(), PERMISSION_LABELS, SessionServiceOptions

### Community 22 - "FreeLLMAPI Bundle Build"
Cohesion: 0.18
Nodes (10): { build }, commit, DB_INDEX, here, nodeSqliteEverywhere, outDir, outfile, require (+2 more)

### Community 23 - "Electron Main Process"
Cohesion: 0.27
Nodes (7): createMainWindow(), currentDir, ensureCoreDaemon(), isCoreHealthy(), resolveCoreCliPath(), resolvePreloadPath(), singleInstance

### Community 24 - "Web TS Options"
Cohesion: 0.20
Nodes (10): compilerOptions, declaration, declarationMap, jsx, module, moduleResolution, noEmit, sourceMap (+2 more)

### Community 25 - "CLI Slash Commands"
Cohesion: 0.49
Nodes (9): describe(), frontmatter(), isDir(), listCliCommands(), listDir(), safeRead(), scanCommands(), scanSkills() (+1 more)

### Community 26 - "Qwen Fetch Script"
Cohesion: 0.20
Nodes (8): dependencies, here, pkgDir, QWEN_VERSION, res, root, target, version

### Community 27 - "Node TS Options"
Cohesion: 0.22
Nodes (9): compilerOptions, composite, declaration, declarationMap, module, moduleResolution, sourceMap, types (+1 more)

### Community 28 - "Core Package Manifest"
Cohesion: 0.22
Nodes (8): bin, legion-core, main, name, private, type, types, version

### Community 29 - "Renderer TS Options"
Cohesion: 0.25
Nodes (8): compilerOptions, composite, declaration, declarationMap, jsx, module, moduleResolution, sourceMap

### Community 30 - "TS Lib Targets"
Cohesion: 0.29
Nodes (7): lib, DOM, DOM.Iterable, ES2023, lib, DOM, ES2023

### Community 31 - "Row Mappers"
Cohesion: 0.33
Nodes (5): isSealed(), parseApproval(), parseDirs(), rowToChatSession(), rowToMessage()

### Community 32 - "Accounts Tests"
Cohesion: 0.29
Nodes (5): claude, codex, gratis, groq, openrouter

### Community 33 - "Core TS Config"
Cohesion: 0.29
Nodes (6): compilerOptions, outDir, rootDir, extends, include, src/**/*.ts

### Community 34 - "Shared TS Config"
Cohesion: 0.29
Nodes (6): compilerOptions, outDir, rootDir, extends, include, src/**/*.ts

### Community 36 - "FreeLLMAPI Types"
Cohesion: 0.33
Nodes (5): DeclarativeConfig, DEFAULT_SERVER_PATH, FallbackRow, here, Secrets

### Community 37 - "Core Bundle Build"
Cohesion: 0.33
Nodes (5): entry, here, outDir, outfile, root

### Community 38 - "Web TS Include"
Cohesion: 0.40
Nodes (4): extends, include, src/renderer/src/**/*.ts, src/renderer/src/**/*.tsx

### Community 39 - "Root Scripts"
Cohesion: 0.40
Nodes (5): scripts, build, dev, test, typecheck

## Knowledge Gaps
- **245 isolated node(s):** `LegionBridge`, `Window`, `extends`, `module`, `moduleResolution` (+240 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createLegionHttpApp()` connect `SQLite Repository` to `CLI Discovery & Adapters`, `Mock Adapter & Registry`, `Daemon Startup`, `Account Proxy`, `Core Runtime Deps`?**
  _High betweenness centrality (0.184) - this node is a cross-community bridge._
- **Why does `dependencies` connect `Core Runtime Deps` to `Core Package Manifest`?**
  _High betweenness centrality (0.126) - this node is a cross-community bridge._
- **Why does `hono` connect `Core Runtime Deps` to `SQLite Repository`?**
  _High betweenness centrality (0.126) - this node is a cross-community bridge._
- **What connects `LegionBridge`, `Window`, `extends` to the rest of the system?**
  _245 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `ACP Live Permissions` be split into smaller, more focused modules?**
  _Cohesion score 0.07106227106227106 - nodes in this community are weakly interconnected._
- **Should `SQLite Repository` be split into smaller, more focused modules?**
  _Cohesion score 0.06982456140350878 - nodes in this community are weakly interconnected._
- **Should `Desktop Renderer UI` be split into smaller, more focused modules?**
  _Cohesion score 0.05693693693693694 - nodes in this community are weakly interconnected._