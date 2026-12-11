# Graph Report - C:\Desarrollo\Legion  (2026-12-11)

## Corpus Check
- 73 files · ~58,959 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 733 nodes · 1465 edges · 29 communities (25 shown, 4 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 15 edges (avg confidence: 0.73)
- Token cost: 95,967 input · 0 output

## Community Hubs (Navigation)
- Adaptadores CLI y ACP
- Repositorio y API HTTP
- Interfaz React
- Arranque del daemon y tests
- Descubrimiento de CLIs y modelos
- Pool y cifrado
- Dependencias desktop
- Dependencias core
- Presets y tipos compartidos
- FreeLLMAPI integrado
- Comandos y contexto de sesión
- Reglas y docs de agregadores
- tsconfig desktop
- tsconfig web
- Paquete shared
- tsconfig node
- Modelo de producto y turnos
- tsconfig base
- package.json raíz
- Script build FreeLLMAPI
- Electron main
- tsconfig core
- tsconfig shared
- Tipos del puente
- Preload
- Mapeo presets FreeLLMAPI
- Reglas PowerShell

## God Nodes (most connected - your core abstractions)
1. `createLegionHttpApp()` - 49 edges
2. `LegionRepository` - 39 edges
3. `SessionService` - 25 edges
4. `FreeLlmApiService` - 24 edges
5. `RunRequest` - 21 edges
6. `RunResult` - 20 edges
7. `startLegionCore()` - 20 edges
8. `AgentAdapter` - 19 edges
9. `RouterRepository` - 18 edges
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

## Communities (29 total, 4 thin omitted)

### Community 0 - "Adaptadores CLI y ACP"
Cohesion: 0.08
Nodes (47): AcpTurnOptions, answerPermission(), formatRpcError(), JsonRpcMessage, KIND_LABELS, lastLine(), PermissionOption, readTextFile() (+39 more)

### Community 1 - "Repositorio y API HTTP"
Cohesion: 0.06
Nodes (31): isSealed(), LegionRepository, nowIso(), parseApproval(), parseDirs(), rowToAgent(), rowToChatSession(), rowToMessage() (+23 more)

### Community 2 - "Interfaz React"
Cohesion: 0.06
Nodes (54): App(), AccountInfoBlock(), barColor(), BucketRow(), formatReset(), formatTokens(), AddAgentModal(), AddAgentModalProps (+46 more)

### Community 3 - "Arranque del daemon y tests"
Cohesion: 0.08
Nodes (27): MockAdapter, MockHandler, AdapterRegistry, dataDir, dbPath, port, addApprovalColumn(), addPoolAgentColumn() (+19 more)

### Community 4 - "Descubrimiento de CLIs y modelos"
Cohesion: 0.07
Nodes (33): listCodexModels(), CliProvider, CODEX_FALLBACK_MODELS, detectInstalledClis(), findInPath(), getVersion(), listAllCliModels(), listCliModels() (+25 more)

### Community 5 - "Pool y cifrado"
Cohesion: 0.09
Nodes (14): nowIso(), RouterRepository, rowToProvider(), decryptSecret(), encryptSecret(), SecretBox, AgentEndpointResolver, finalError() (+6 more)

### Community 6 - "Dependencias desktop"
Cohesion: 0.05
Nodes (41): dependencies, @legion/shared, lucide-react, react, react-dom, zustand, devDependencies, electron (+33 more)

### Community 7 - "Dependencias core"
Cohesion: 0.06
Nodes (35): hono, @hono/node-server, bin, legion-core, dependencies, hono, @hono/node-server, @legion/shared (+27 more)

### Community 8 - "Presets y tipos compartidos"
Cohesion: 0.07
Nodes (32): AgentPreset, ANTIGRAVITY_FALLBACK_MODELS, CLAUDE_DEFAULT_MODELS, DEFAULT_AGENT_PRESETS, ENDPOINT_PRESETS, EndpointPresetConfig, AccountIdentity, AccountInfo (+24 more)

### Community 9 - "FreeLLMAPI integrado"
Cohesion: 0.10
Nodes (9): CUSTOM_PRESETS, DeclarativeConfig, DEFAULT_SERVER_PATH, FreeLlmApiService, freePort(), here, PLATFORM_BY_PRESET, Secrets (+1 more)

### Community 10 - "Comandos y contexto de sesión"
Cohesion: 0.16
Nodes (16): describe(), frontmatter(), isDir(), listCliCommands(), listDir(), safeRead(), scanCommands(), scanSkills() (+8 more)

### Community 11 - "Reglas y docs de agregadores"
Cohesion: 0.12
Nodes (21): AGENTS.md (engineering rules), Monorepo package boundaries (shared <- core, desktop), Use node:sqlite, never better-sqlite3, ToS-safe policy and auth isolation, Arquitectura de Legion, Account proxy (/v1/accounts/:id), FreeLLMAPI dentro de Legion, Decision: package FreeLLMAPI unmodified, swap to node:sqlite (+13 more)

### Community 12 - "tsconfig desktop"
Cohesion: 0.10
Nodes (20): compilerOptions, declaration, declarationMap, jsx, lib, module, moduleResolution, noEmit (+12 more)

### Community 13 - "tsconfig web"
Cohesion: 0.11
Nodes (17): compilerOptions, composite, declaration, declarationMap, jsx, lib, module, moduleResolution (+9 more)

### Community 14 - "Paquete shared"
Cohesion: 0.12
Nodes (16): dependencies, zod, devDependencies, typescript, exports, typescript, zod, main (+8 more)

### Community 15 - "tsconfig node"
Cohesion: 0.12
Nodes (15): compilerOptions, composite, declaration, declarationMap, module, moduleResolution, sourceMap, types (+7 more)

### Community 16 - "Modelo de producto y turnos"
Cohesion: 0.13
Nodes (15): Product model: accounts + sessions, Renderer index.html (Mission Control), CLI adapters (claude, antigravity, codex, opencode, mock), Legion core daemon (127.0.0.1:4780), Data model (workspaces, agents, chat_sessions, cli_sessions, router_providers), Electron main (spawns daemon), SessionService (per-session queue), Turn flow (message to CLI and back) (+7 more)

### Community 17 - "tsconfig base"
Cohesion: 0.13
Nodes (14): compilerOptions, declaration, declarationMap, esModuleInterop, forceConsistentCasingInFileNames, lib, module, moduleResolution (+6 more)

### Community 18 - "package.json raíz"
Cohesion: 0.14
Nodes (13): description, engines, node, pnpm, name, private, scripts, build (+5 more)

### Community 19 - "Script build FreeLLMAPI"
Cohesion: 0.18
Nodes (10): { build }, commit, DB_INDEX, here, nodeSqliteEverywhere, outDir, outfile, require (+2 more)

### Community 20 - "Electron main"
Cohesion: 0.31
Nodes (6): createMainWindow(), currentDir, ensureCoreDaemon(), isCoreHealthy(), resolveCoreCliPath(), resolvePreloadPath()

### Community 21 - "tsconfig core"
Cohesion: 0.25
Nodes (7): compilerOptions, outDir, rootDir, extends, include, src/**/*.ts, ../../tsconfig.base.json

### Community 22 - "tsconfig shared"
Cohesion: 0.25
Nodes (7): compilerOptions, outDir, rootDir, extends, include, src/**/*.ts, ../../tsconfig.base.json

## Knowledge Gaps
- **240 isolated node(s):** `name`, `version`, `private`, `type`, `main` (+235 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createLegionHttpApp()` connect `Repositorio y API HTTP` to `Arranque del daemon y tests`, `Descubrimiento de CLIs y modelos`, `Pool y cifrado`, `Dependencias core`, `FreeLLMAPI integrado`?**
  _High betweenness centrality (0.146) - this node is a cross-community bridge._
- **Why does `hono` connect `Dependencias core` to `Repositorio y API HTTP`?**
  _High betweenness centrality (0.053) - this node is a cross-community bridge._
- **What connects `name`, `version`, `private` to the rest of the system?**
  _240 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Adaptadores CLI y ACP` be split into smaller, more focused modules?**
  _Cohesion score 0.08179271708683473 - nodes in this community are weakly interconnected._
- **Should `Repositorio y API HTTP` be split into smaller, more focused modules?**
  _Cohesion score 0.061416397296503084 - nodes in this community are weakly interconnected._
- **Should `Interfaz React` be split into smaller, more focused modules?**
  _Cohesion score 0.05924920850293985 - nodes in this community are weakly interconnected._
- **Should `Arranque del daemon y tests` be split into smaller, more focused modules?**
  _Cohesion score 0.07619738751814223 - nodes in this community are weakly interconnected._