# Legion Architecture

Legion is structured as a **3-layer local-first monorepo** (`@legion/shared`, `@legion/core`, `@legion/desktop`) designed to orchestrate multiple AI CLI subscriptions safely under provider Terms of Service. It supports **Hermes 2-Layer Specialists (`Accounts` ≠ `Specialists` + `@principal` + `delegate_task`)** (v0.4), **Architect Chat + 1-click Handoff** (v0.1), a **Cross-Vendor Swarm Board Engine** (v0.2), and an **Embedded OpenCode Harness + Built-in Free Pool Router (`/v1`)** (v0.3) while preserving Dev/Specialist `--resume` sessions, worktrees, and prompt caches.

```mermaid
flowchart TD
  subgraph L3["Layer 3: Electron Desktop Mission Control (apps/desktop)"]
    UI["Dual-View Renderer UI (Architect Chat + Swarm Board)"]
    Store["Zustand Store (useLegionStore + REST + WS)"]
    Preload["Preload Bridge (window.legion)"]
    Main["Electron Main Process (BrowserWindow + IPC + Daemon Launcher)"]
    UI --> Store
    UI --> Preload
    Preload --> Main
  end

  subgraph L2["Layer 2: Local Core Daemon (packages/core)"]
    HTTP["Hono HTTP + WebSocket Server (127.0.0.1:4780)"]
    MCP["Integrated MCP Server (/mcp Streamable HTTP, 17 tools)"]
    Orch["TeamOrchestrator (@principal + delegateTask + Legacy Chat)"]
    Prompt["3-Tier Prompt Builder (prompt-builder.ts)"]
    Swarm["SwarmEngine (v0.2 #seq Board + @mentions + Failover)"]
    Router["FreeRouterService (v0.3 /v1 Auto-Failover Pool)"]
    Crypto["SecretBox (AES-256-GCM .legion.key)"]
    Handoff["HandoffEngine (Atomic Role Swap + HandoffPacket)"]
    WT["WorkspaceManager (Git Worktrees + Folder Mode)"]
    Locks["FileLockService (Advisory TTL Locks)"]
    McpGen["MCP Config Generator (mcp-configs/*.json)"]
    DB["SQLite WAL via node:sqlite (DatabaseSync)"]

    HTTP --> Orch
    HTTP --> Swarm
    HTTP --> Router
    MCP --> Orch
    MCP --> Swarm
    Orch --> Prompt
    Orch --> Handoff
    Orch --> WT
    Orch --> Locks
    Orch --> McpGen
    Orch --> DB
    Swarm --> WT
    Swarm --> McpGen
    Swarm --> DB
    Router --> Crypto
    Router --> DB
    Handoff --> DB
    Handoff --> WT
    Locks --> DB
  end

  subgraph L1["Layer 1: Official CLI Adapters (packages/core/src/adapters)"]
    Reg["AdapterRegistry + CLI Discovery"]
    Agy["AntigravityAdapter (agy -p --output-format json --conversation)"]
    Claude["ClaudeAdapter (claude -p --output-format json --resume + CLAUDE_CONFIG_DIR)"]
    OpenCode["OpenCodeAdapter (opencode run --format json + OPENCODE_CONFIG_CONTENT)"]
    Reg --> Agy
    Reg --> Claude
    Reg --> OpenCode
  end

  Store -- "REST /api/* + /api/swarms/* + WS /ws" --> HTTP
  Main -- "Spawns packages/core/dist/cli.js" --> HTTP
  Orch -- "RunRequest (cwd, externalSessionId, mcpConfigPath)" --> Reg
  Swarm -- "RunRequest (cwd, externalSessionId, swarm mcpConfig)" --> Reg
  OpenCode -. "OPENCODE_CONFIG_CONTENT (/v1 auto)" .-> Router
  Agy -. "MCP HTTP callbacks" .-> MCP
  Claude -. "MCP HTTP callbacks (--mcp-config)" .-> MCP
```

---

## Layer 1: Official CLI Adapters (`packages/core/src/adapters/`)

All model invocations are executed via `child_process.spawn` against official vendor CLIs—never via OAuth proxies or reverse-engineered endpoints.

- **Discovery (`discovery.ts`)**: `detectInstalledClis()` and `resolveExecutable()` locate binaries via `where.exe` (Windows) or `which` (POSIX), with Windows fallbacks:
  - `antigravity`: `agy.exe` / `agy`, fallback `%LOCALAPPDATA%\agy\bin\agy.exe`.
  - `claude`: `claude.exe` / `claude`, fallback `%USERPROFILE%\.local\bin\claude.exe`.
  - `opencode`: resolves `opencode.cmd` / `opencode.ps1` / `opencode` and prefers the native `node_modules\opencode-ai\bin\opencode.exe` on Windows.
- **Adapters (`registry.ts`, `cli-base.ts`, `types.ts`)**:
  - `AntigravityAdapter` (`antigravity.ts`): runs `agy -p <prompt> --output-format json`, adding `--conversation <id>`, `--model <model>`, and `--mode plan` or `--mode accept-edits`.
  - `ClaudeAdapter` (`claude.ts`): runs `claude -p <prompt> --output-format json`, adding `--model <model>`, `--resume <id>`, `--mcp-config <path>`, `--permission-mode <mode>`, and isolated `CLAUDE_CONFIG_DIR` env when configured.
  - `OpenCodeAdapter` (`opencode.ts`): runs `opencode run <prompt> --format json`, adding `-s <id>` and `-m <model>`.
    - **Embedded OpenCode Harness (16 Presets)**: When `req.agent.baseUrl` is configured (`EndpointPreset`: `legion_free_pool`, `freellmapi`, `ollama`, `ollama_cloud`, `openrouter`, `huggingface`, `kilocode`, `opencode_zen`, `deepseek`, `groq`, `cerebras`, `google_ai_studio`, `github_models`, `nvidia_nim`, `mistral`, `custom`), `buildCommand` normalizes `rawModel` to `legion_endpoint/<rawModel>` and builds an in-memory provider definition using `@ai-sdk/openai-compatible` (`options.baseURL`, `options.apiKey` defaulting to `'legion-local'`). When `req.mcpUrl` is provided, it registers `mcp.legion` (`type: 'remote'`, `enabled: true`, `oauth: false`). The resulting JSON is injected per-process via `env.OPENCODE_CONFIG_CONTENT` without touching `~/.config/opencode/`.
  - `MockAdapter` (`mock.ts`): deterministic in-memory adapter for automated Vitest suites.
- **Uniform Output & Rate-Limit Parsing (`types.ts`, `cli-base.ts`)**:
  - `extractJsonRecords()` parses single JSON objects, arrays, or NDJSON output.
  - `extractSessionIdFromRecords()` extracts `session_id`, `sessionId`, `conversation_id`, `conversationId`, `sessionID`, or `part.sessionID`.
  - `isRateLimitText()` detects quota/rate-limit errors (`429`, `rate_limit`, `quota exceeded`, `usage limit`, `resource_exhausted`, `overloaded_error`, etc.).

---

## Layer 2: Local Core Daemon (`packages/core/src/`)

Entry point: `packages/core/src/cli.ts` calls `startLegionCore()` (`src/index.ts`), binding by default to `127.0.0.1:4780` (configurable via `LEGION_PORT`, `LEGION_HOST`, `LEGION_DATA_DIR`).

### SQLite WAL Persistence & Encryption (`db/database.ts`, `db/repositories.ts`, `db/specialist-repository.ts`, `db/swarm-repository.ts`, `db/router-repository.ts`, `security/crypto.ts`)
- Powered by Node.js built-in `node:sqlite` (`DatabaseSync`)—zero native C++ addons.
- Default database path: `%APPDATA%\Legion\legion.db` (Windows), `~/.legion/legion.db` (POSIX), or `$LEGION_DATA_DIR/legion.db`.
- Configured with `PRAGMA journal_mode = WAL;`, `PRAGMA foreign_keys = ON;`, and `PRAGMA busy_timeout = 5000;`.
- **v0.1 Team & Account Tables (`repositories.ts`)**: `workspaces`, `agents` (LLM accounts, including `base_url`, `api_key`, `endpoint_preset` with idempotent `PRAGMA table_info(agents)` migration; `rowToAgent` exposes `hasApiKey: boolean` without leaking raw `api_key`, while `repo.getAgentApiKey(id)` resolves it internally for adapter execution), `sessions` (`UNIQUE(workspace_id, agent_id)` storing `external_session_id`, `worktree_path`, `branch_name`), `messages`, `tasks`, and `file_locks` (`UNIQUE(workspace_id, file_path)`).
- **v0.4 Hermes 2-Layer Specialist Tables (`specialist-repository.ts`)**:
  - `specialists` (`id`, `slug UNIQUE`, `name`, `description`, `system_prompt`, `account_id REFERENCES agents(id)`, `model_override`, `permission_mode`, `use_worktree`, `is_primary`, `enabled`). Multiple specialists can share the same `account_id` (N-to-1 mapping).
  - `specialist_sessions` (`UNIQUE(workspace_id, specialist_id)` storing isolated `external_session_id`, `worktree_path`, `branch_name` per specialist per workspace).
- **v0.2 Swarm Tables (`swarm-repository.ts`)**:
  - `swarms` (`id`, `workspace_id`, `title`, `status`, `max_turns`, `turn_count`).
  - `swarm_channels` (`UNIQUE(swarm_id, name)`).
  - `swarm_members` (`UNIQUE(swarm_id, name)` storing `agent_id`, `model_override`, `role`, `brief`, `workspace_mode`, `worktree_path`, `branch_name`, `channels_json`, `state`, `last_read_seq`, `external_session_id`, `last_error`).
  - `board_messages` (`UNIQUE(swarm_id, seq)`, `channel`, `author_name`, `author_agent_id`, `text`, `mentions_json`, `is_done`, `is_stall`). Sequence numbers are assigned atomically inside `BEGIN IMMEDIATE` via `COALESCE(MAX(seq), 0) + 1`.
- **v0.3 Free Pool Router Tables & AES-256-GCM (`router-repository.ts`, `security/crypto.ts`)**:
  - `router_settings` (`id = 'default'`, `strategy`: `'priority' | 'fastest' | 'balanced'`).
  - `router_providers` (`id`, `name`, `preset`, `base_url`, `model`, `api_key_enc`, `enabled`, `priority`, `request_count`, `error_count`, `avg_latency_ms`, `cooldown_until`, `last_error`, `last_used_at`).
  - `SecretBox` (`security/crypto.ts`) encrypts/decrypts provider keys using `aes-256-gcm` (12-byte random IV + authTag) with a 32-byte master key persisted at `<dataDir>/.legion.key` (`0o600`, or RAM-only for `:memory:`). `RouterRepository` exposes `hasApiKey: boolean` in `RouterProviderEntry` and retrieves plaintext only internally via `getDecryptedApiKey(id)`.

### HTTP + WebSocket Server (`server/http-server.ts`)
- Built with Hono (`@hono/node-server`) and `ws` (`/ws` WebSocket endpoint).
- **v0.1 Workspace & Team REST Endpoints**:
  - `GET /api/health`, `GET /api/system/clis`
  - `POST /api/providers/models` (`DiscoverModelsSchema`: probes `${baseUrl}/models` with optional `Bearer` token and 5s timeout returning `{ models, source: 'openai' }`, with `/api/tags` fallback for Ollama URLs returning `{ models, source: 'ollama' }`)
  - `GET /api/workspaces`, `POST /api/workspaces`, `DELETE /api/workspaces/:id`
  - `GET /api/agents`, `POST /api/agents`, `PATCH /api/agents/:id`, `DELETE /api/agents/:id`
  - `GET /api/workspaces/:id/messages`, `GET /api/workspaces/:id/sessions`
  - `GET /api/workspaces/:id/tasks`, `POST /api/workspaces/:id/tasks`
  - `GET /api/workspaces/:id/locks`, `POST /api/workspaces/:id/locks`, `DELETE /api/workspaces/:id/locks`
  - `GET /api/workspaces/:id/diffs`
  - `POST /api/workspaces/:id/chat`, `POST /api/workspaces/:id/handoff`, `POST /api/workspaces/:id/dispatch`, `POST /api/workspaces/:id/merge`
- **v0.2 Swarm Board REST Endpoints**:
  - `GET /api/workspaces/:id/swarms`, `POST /api/workspaces/:id/swarms` (`{ title, maxTurns? }`)
  - `GET /api/swarms/:swarmId` (returns `{ swarm, channels, members, messages }`)
  - `POST /api/swarms/:swarmId/members`
  - `POST /api/swarms/:swarmId/members/:name/switch-account` (`{ newAgentId, reason? }`)
  - `DELETE /api/swarms/:swarmId/members/:name` (marks member `killed`)
  - `POST /api/swarms/:swarmId/messages` (`{ authorName?, authorAgentId?, text, channel? }`)
  - `POST /api/swarms/:swarmId/channels` (`{ name, topic? }`)
  - `POST /api/swarms/:swarmId/pause`, `POST /api/swarms/:swarmId/resume`
  - `POST /api/swarms/:swarmId/check-stall`
- **v0.3 Built-in Free Pool Router REST & OpenAI Endpoints**:
  - `GET /v1/models` (OpenAI-format model list including `auto` + enabled pool models)
  - `POST /v1/chat/completions` (proxies streaming/JSON completions with automatic `429`/`5xx`/network failover)
  - `GET /api/router` (returns `RouterStatus`: `strategy`, `providers`, `activeCount`, `coolingDownCount`)
  - `POST /api/router/providers`, `PATCH /api/router/providers/:id`, `DELETE /api/router/providers/:id`
  - `POST /api/router/strategy` (`{ strategy: 'priority' | 'fastest' | 'balanced' }`)
  - `POST /api/router/providers/:id/reset-cooldown`
- **v0.4 Hermes 2-Layer Specialist REST Endpoints**:
  - `GET /api/specialists`, `POST /api/specialists` (`CreateSpecialistSchema`)
  - `PATCH /api/specialists/:id` (`UpdateSpecialistSchema`), `DELETE /api/specialists/:id` (returns `400` if `isPrimary`)
  - `POST /api/workspaces/:id/specialists/:specialistId/switch-account` (`SwitchSpecialistAccountSchema`: swaps `accountId`, clears only that specialist's `externalSessionId`, queues catch-up briefing, emits `specialist:updated` + `message:created`)
  - `POST /api/workspaces/:id/delegate` (`DelegateTaskSchema`: delegates task directly to `@specialistSlug`)
- **WebSocket Events (`/ws`, `WsEvent` in `@legion/shared`)**:
  - Team & Specialist events: `agent:status`, `agent:rate_limited`, `message:created`, `handoff:completed`, `task:updated`, `lock:updated`, `diff:updated`, `specialist:updated`, `specialist:deleted`.
  - Swarm events: `swarm:updated`, `swarm:member_updated`, `swarm:board_message`, `swarm:channel_created`.

### Integrated MCP Server & Config Generator (`mcp/mcp-server.ts`, `services/mcp-config-gen.ts`)
- Mounted directly on the Hono server at `ALL /mcp` using `WebStandardStreamableHTTPServerTransport` (stateless HTTP transport, scoped via `?workspaceId=...&agentId=...&swarmId=...&memberName=...`).
- **v0.1 Team MCP Tools (8)**: `team_dispatch_dev`, `team_message_dev`, `team_status`, `team_review_diff`, `mail_send`, `mail_inbox`, `file_lock`, `file_unlock`.
- **v0.4 Specialist MCP Tools (2)**:
  - `delegate_task` — delegate a task to any enabled specialist by `@slug` with isolated `specialist_sessions` `--resume` state and optional `legion/<slug>` worktree.
  - `list_specialists` — inspect all enabled specialists, their bound LLM accounts, permission modes, and worktree settings.
- **v0.2 Swarm MCP Tools (7)**:
  - `board_post` — post `#seq` message to a channel (`@name`, `@all`, `@#channel`, `[done]`).
  - `board_read` — read board messages by `since`, `seqs`, `channel`, or `limit`.
  - `swarm_status` — inspect swarm metadata, channels, member roster, and `headSeq`.
  - `swarm_add_member` — spawn a new swarm member and post its initial `@<name> <brief>`.
  - `swarm_switch_account` — cross-vendor account failover for a swarm member.
  - `swarm_kill_member` — permanently set member state to `killed`.
  - `swarm_create_channel` — create a topic channel inside the swarm.
- `generateAgentMcpConfig()` writes `<dataDir>/mcp-configs/<workspaceId>-<agentId>.json` (or `<workspaceId>-<swarmId>-<memberName>.json` for swarm members) pointing to the local `/mcp` URL (`buildMcpEndpointUrl`) and optionally passes through existing `*mnemosyne*` entries from `~/.claude.json` without mutating user config files. For `opencode` runs, `TeamOrchestrator` and `SwarmEngine` pass `mcpUrl` directly via `buildMcpEndpointUrl` so `OpenCodeAdapter` embeds `mcp.legion` inside `OPENCODE_CONFIG_CONTENT` alongside `apiKey` from `repo.getAgentApiKey(agent.id)`.

### Orchestration, Handoff Engine, Swarm Engine, Worktrees & File Locks (`services/`)
- **`TeamOrchestrator` & 3-Tier Prompt Builder (`team-orchestrator.ts`, `prompt-builder.ts`)**:
  - Seeds default accounts (`DEFAULT_AGENT_PRESETS`) and default 8 specialists (`DEFAULT_SPECIALIST_PRESETS`: `principal`, `arquitecto`, `dev-backend`, `dev-frontend`, `qa`, `reviewer`, `ux-designer`, `investigador`) when empty.
  - `sendHumanMessage()` routes incoming user messages to the primary specialist (`@principal` Comandante) if seeded, falling back to legacy `getActiveArchitect()` when `specialists` is empty.
  - `buildSpecialistPrompt()` (`prompt-builder.ts`) assembles a 3-tier Hermes prompt: Tier 1 (`<legion_specialist>` + `systemPrompt`), Tier 2 (`<legion_team_catalog>` dynamic enabled roster + delegation MCP tools for `isPrimary` / `arquitecto`), Tier 3 (`[WORKSPACE]` + optional `[RELEVO DE CUENTA]` briefing + incoming message).
  - `delegateTask()` resolves `@slug`, creates an isolated `legion/<slug>` worktree if `useWorktree && git`, runs the bound account adapter with `modelOverride ?? account.model`, `CLAUDE_CONFIG_DIR`, `apiKey`, `mcpUrl`, and `permissionMode`, and persists `externalSessionId` in `specialist_sessions` (supporting N-to-1 accounts with completely isolated `--resume` sessions).
  - `switchSpecialistAccount()` re-binds `accountId` for a specialist, clears only that specialist's `externalSessionId` (`clearExternalSession`), preserves its worktree and all other specialists' sessions, queues a catch-up briefing, and logs a `handoff` message.
  - `getDiffs()` and `mergeDevWorktree()` inspect both `specialist_sessions` worktrees and legacy `sessions`.
  - Dispatches legacy tasks to Dev agents (`permissionMode: 'acceptEdits'`) inside their isolated worktree while persisting `externalSessionId`, and emits `agent:rate_limited` alerts.
- **`HandoffEngine` (`handoff-engine.ts`)**:
  - Executes `BEGIN IMMEDIATE` / `COMMIT` transactions to demote the outgoing Architect to `idle` and promote the target agent to `architect`.
  - Builds a `HandoffPacket` containing `activeTasks`, `recentMessages` (up to 20), `activeLocks`, and `devSessions` (preserving each Dev's `externalSessionId`, `worktreePath`, `branchName`, and `gitStatusSummary`).
  - Queues `formatBriefingPrompt(packet)` in `pendingHandoffBriefing` (or injects immediately if `injectBriefing: true`) so the incoming Architect resumes coordination without touching Dev sessions or prompt caches.
- **`SwarmEngine` (`swarm-engine.ts`)**:
  - **Mentions & Routing (`parseMentions`)**: parses `@name`, `@all`, `@#channel`, `@prefix-*`, `[done]`, and `[stall]`. When `coordinator` posts `[done]` with zero mentions, the swarm transitions to `status = 'done'`.
  - **Reactive Wakeup Loop (`scheduleWakeup` / `runMemberTurn`)**: enforces per-member concurrency via `runningTurns`, `queuedWakeups`, and `pendingWakeups`, reads unread `#seq` messages visible in `main` + `member.channels`, enforces the `maxTurns` brake (auto-pausing with a system post if reached), invokes the bound adapter with `<swarm_worker>` prompt (`acceptEdits` for `worker`, `plan` for `coordinator`/`verifier`), and auto-posts final text if the member did not call `board_post`.
  - **Rate-Limit Protection & Cross-Vendor Failover (`switchMemberAccount`)**: on `rateLimited`, marks the member `rate_limited` and posts a `[rate_limit]` alert without killing it. `switchMemberAccount()` re-binds `agentId`, clears `externalSessionId`, rewinds `lastReadSeq = Math.max(0, lastReadSeq - 5)`, preserves `worktreePath`, `branchName`, `brief`, and `channels`, posts a `[handoff]` notice mentioning `@<memberName>`, and wakes it to resume.
  - **Stall Check (`checkStall`)**: zero-token deterministic check posting `@coordinator [stall]` when all active (non-killed) members are `waiting` and the swarm is not `done`.
- **`FreeRouterService` (`services/free-router-service.ts`)**:
  - `selectCandidates(requestedModel)` filters enabled providers outside `cooldownUntil` and orders them by `strategy` (`priority`, `fastest` by `avgLatencyMs`, or `balanced` by `requestCount`).
  - `proxyChatCompletions(body)` rewrites `model` to the selected candidate's upstream model, attaches decrypted `Authorization: Bearer <apiKey>`, and streams/returns 2xx responses directly (`recordSuccess`).
  - On HTTP `429` (honoring `Retry-After` or defaulting to 60s), `5xx`, `401`/`403`, or network failure, it calls `recordFailure()` and automatically retries the next candidate in the pool—returning `503` if all candidates fail.
- **`WorkspaceManager` (`workspace-manager.ts`)**:
  - Auto-detects `git` vs `folder` workspace mode.
  - In `git` mode: sets `core.longpaths true`, injects `.legion-wt/` into `.git/info/exclude`, creates isolated worktrees under `.legion-wt/` (for Team Devs and Swarm `worktree` members using `swarm-<swarmId.slice(0, 6)>-<name>`), computes unified diffs (`getDiff`), and performs `--no-ff` merges (`mergeWorktree`) with automatic `git merge --abort` on conflict.
- **`FileLockService` (`file-lock-service.ts`)**:
  - Manages advisory TTL locks (default 15 minutes) in `file_locks` to prevent concurrent overwrites in `folder` mode or shared branches.

---

## Layer 3: Electron Desktop Mission Control (`apps/desktop`)

- **Main Process (`src/main/index.ts`)**: Launches a dark-mode `BrowserWindow`, checks `http://127.0.0.1:4780/api/health` and spawns `packages/core/dist/cli.js` with system `node` if unreachable, and exposes OS IPC handlers (`dialog:selectFolder`, `shell:openInEditor`, `auth:loginClaudeProfile` spawning `claude` with `CLAUDE_CONFIG_DIR`).
- **Preload (`src/preload/index.ts`)**: Exposes a typed `window.legion` bridge via `contextBridge`.
- **Renderer (`src/renderer/src/`)**: React + Zustand (`useLegionStore`) + Tailwind CSS Mission Control UI backed by `@legion/shared` types, typed REST client (`lib/api.ts`), and live `/ws` event stream supporting both the **Architect Chat** workflow (`Sidebar`, `ArchitectChat`, `TeamFeed`, `DiffsPanel`, `AddAgentModal`) and the **Swarm Board** view (`/api/swarms/*` + `swarm:*` WebSocket events).
