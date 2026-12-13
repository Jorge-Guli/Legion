# AGENTS.md — Engineering Rules for Legion

This file defines non-negotiable engineering constraints for AI coding agents and contributors working in `C:\desarrollo\legion`.

---

## 1. SQLite Runtime: NEVER Install `better-sqlite3`

- **NO MSVC C++ Build Tools / `node-gyp` native addons** are permitted in this repository.
- **NEVER** install `better-sqlite3`, `sqlite3`, or any native C++ SQLite binding.
- Always use Node.js built-in **`node:sqlite`** (`DatabaseSync`), which requires **Node `>= 22.5.0`** (declared in root `package.json` `engines`).
- Database initialization lives in `packages/core/src/db/database.ts` (`openDatabase`) and must preserve:
  - `PRAGMA journal_mode = WAL;` (for file-backed databases)
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA busy_timeout = 5000;`
- Schema migrations that move data between tables (e.g. `migrateFromAgentsModel` in `database.ts`) must run inside `BEGIN IMMEDIATE` / `COMMIT` and bump `PRAGMA user_version`.

---

## 2. `pnpm-workspace.yaml` & `allowBuilds`

- `pnpm-workspace.yaml` restricts lifecycle build scripts via:
  ```yaml
  allowBuilds:
    esbuild: true
    electron: true
    electron-winstaller: false  # Squirrel, pulled by electron-builder; the installer is NSIS
  ```
- Do **not** add packages that require native compilation or unapproved install scripts.
- Workspace packages are strictly `packages/*` and `apps/*`.

---

## 3. Product Model: Accounts + Sessions (keep it small)

- Legion stores **accounts** (connections to official CLIs, table `agents`) and **sessions** (conversations per project: `chat_sessions`, `chat_messages`, `cli_sessions`). Agents, tools and subagents belong to each CLI; Legion must not re-implement them (no specialists, swarm, delegation or MCP server). The only exception is the `legion` MCP server at `/mcp` (`src/server/mcp-server.ts`), with exactly three tools (`legion_listar_cuentas`, `legion_abrir_sesion_hija`, `legion_estado_hijas`), so a main session can open **child sessions with another account** (`ChildSessionService`). Another model of the same account is the CLI's own subagents, never a child session. `/mcp` requires the per-turn token of a live main-session turn (401 otherwise), takes the calling session from that token only, and never exposes API keys. Child sessions and opencode accounts get no MCP (no grandchildren).
- A session has a current account, model and permission mode that the user can change at any time. Each account keeps its own CLI session id per conversation in `cli_sessions` and resumes it when the user returns to it.
- A session can move to another project or to Chats (`SessionService.moveSession`, `POST /api/sessions/:id/move`), with its child sessions. Moving forgets its `cli_sessions` (Claude stores sessions per folder, Qwen resumes only with the exact cwd), so each account starts a fresh CLI session in the new folder and gets the conversation through the context handoff. Child sessions do not move alone, and nothing moves while a turn or an active child is running.
- Sessions without a project live in the internal **Chats** workspace (`legion-chats`, folder `<dataDir>/chats`, ensured at daemon start, cannot be deleted). Listing sessions never creates one.
- The context handoff (`buildSessionContext` in `prompt-builder.ts`) is plain text in the prompt and must stay **provider-agnostic**: no per-CLI logic. Per-CLI differences live only in `src/adapters/`.
- Different sessions run in parallel; turns in the same session are queued (`SessionService.enqueue`). A session with a running turn cannot be deleted.

---

## 4. Windows PowerShell 5.1 Syntax Rules

- The default shell on this workstation is **Windows PowerShell 5.1** (not PowerShell 7+ and not bash).
- **NEVER** use `&&` or `||` command chaining. Use `;` and check `$LASTEXITCODE` or `$?`.
- Do not assume POSIX utilities (`head`, `tail`, `rm -rf`, `grep`, `which`). Use PowerShell cmdlets (`Select-Object`, `Remove-Item -Recurse -Force`, `Select-String`, `where.exe`).
- Inside Node.js code (`packages/core/src/adapters/discovery.ts`), spawning `.cmd`/`.bat` CLI wrappers on Windows requires `shell: true` (or resolving the native `.exe` directly, as done for `opencode.exe`) and `windowsHide: true`.

---

## 5. Monorepo Package Boundaries

Respect strict dependency direction: `@legion/shared` <- `@legion/core` and `@legion/shared` <- `@legion/desktop`.

- **`packages/shared` (`@legion/shared`)**
  - Pure TypeScript types (`src/types.ts`), Zod validation schemas (`src/schemas.ts`), and agent presets (`src/presets.ts`).
  - Zero Node-only (`node:*`), Electron, or DOM dependencies.
  - Must build cleanly before `@legion/core` and `@legion/desktop`.
- **`packages/core` (`@legion/core`)**
  - Local daemon (`src/cli.ts`, `src/index.ts`), Hono HTTP + `ws` server (`src/server/http-server.ts`, plus the `legion` MCP endpoint in `src/server/mcp-server.ts`), `node:sqlite` persistence (`src/db/database.ts`, `src/db/repositories.ts`), local `AES-256-GCM` encryption (`src/security/crypto.ts`), official CLI adapters (`src/adapters/`), and services (`src/services/`: `session-service.ts`, `prompt-builder.ts`, `account-proxy.ts`, `freellmapi-service.ts`, `account-info-service.ts`, `skills-service.ts`, `child-sessions.ts`, `mcp-tokens.ts`, `account-models.ts`).
  - Depends on `@legion/shared` (`workspace:*`). Must **never** import `@legion/desktop` or Electron APIs.

- **`apps/desktop` (`@legion/desktop`)**
  - Electron + `electron-vite` + React + Zustand + Tailwind CSS UI: projects, accounts and per-session chat (`SessionChat.tsx`).
  - Depends only on `@legion/shared` (`workspace:*`).
  - Communicates with `@legion/core` exclusively via HTTP (`http://127.0.0.1:4780/api/*`) and WebSocket (`ws://127.0.0.1:4780/ws`). When `/api/health` is unreachable it spawns the daemon with Electron's own Node (`resources/core/cli.mjs` when packaged, `packages/core/dist/cli.js` in dev; see §8). Never import `@legion/core` source modules directly into Electron main or renderer.

---

## 6. ToS-Safe Policy & Auth Isolation

- **NEVER** implement OAuth proxy spoofing, credential harvesting, or undocumented API clients.
- All LLM execution must go through official CLI adapters (`AntigravityAdapter`, `ClaudeAdapter`, `CodexAdapter`, `QwenAdapter`, legacy `OpenCodeAdapter`) or `MockAdapter` in tests.
- Multi-account Claude profiles are isolated exclusively via the `CLAUDE_CONFIG_DIR` environment variable (`ClaudeAdapter.buildCommand`).
- Local/aggregator endpoint accounts (`freellmapi`, `ollama`, `ollama_cloud`, `openrouter`, `huggingface`, `kilocode`, `opencode_zen`, `deepseek`, `groq`, `cerebras`, `google_ai_studio`, `github_models`, `nvidia_nim`, `mistral`, `custom`) run with the bundled **Qwen Code** (`provider: 'qwen'`, §11). The endpoint reaches it only through per-process env (`OPENAI_BASE_URL` = account proxy, `OPENAI_API_KEY` = `proxyToken`, `OPENAI_MODEL`), with `QWEN_HOME=<dataDir>/qwen`, never by mutating `~/.qwen/`. Legacy opencode accounts keep `OPENCODE_CONFIG_CONTENT` and never mutate `~/.config/opencode/`. Never expose raw `agents.api_key` in `AgentProfile` REST responses (`hasApiKey` boolean only). Account keys must remain encrypted with `SecretBox` (`AES-256-GCM` + `<dataDir>/.legion.key`).

---

## 7. Embedded FreeLLMAPI

- `packages/core/vendor/freellmapi/server.mjs` is a **generated** esbuild bundle of FreeLLMAPI (MIT). Never edit it by hand: rebuild it with `node scripts/build-freellmapi.mjs <freellmapi checkout>` (see `docs/freellmapi.md`).
- The build script forces FreeLLMAPI's existing `node:sqlite` adapter (rule §1) and leaves `sharp` external. If the patch target moves upstream, the script must fail loudly, never ship a bundle that loads `better-sqlite3`.
- `FreeLlmApiService` runs it as a child of the daemon on `127.0.0.1` only, with its data under `<dataDir>/freellmapi`. Keys reach it only through `FREEAPI_CONFIG_JSON` built from Legion accounts. Its secrets (encryption key, panel password, pushed keys) stay sealed with `SecretBox`.
- Aggregator accounts (and the FreeLLMAPI account) reach Qwen Code through the account proxy `/v1/accounts/:id`, guarded by the per-boot `proxyToken`. Upstream 429/5xx/401/403 must become a non-retryable 400 (`finalError`) so the CLI does not retry forever.
- It replaced the old "Modelos gratis" pool (migration v9 turns the pool account into the FreeLLMAPI account and drops `router_*` tables). The FreeLLMAPI account is identified by `endpointPreset === 'freellmapi'`, not by id.
- Legion starts it with `FREELLMAPI_UPDATE_CHECK=off`: the bundle is updated by Legion, so FreeLLMAPI must never query GitHub for releases. Its daily catalog sync from `api.freellmapi.co` stays on (no prompts or keys are sent); `docs/firma-de-codigo.md` (privacy) must stay accurate if this changes.
- Keyless providers (AI Horde, OVH, Kilo…) see prompts: they stay **off** unless the user opts in (`<dataDir>/freellmapi/settings.json`). Legion toggles them only through FreeLLMAPI's own panel API (`/api/auth/login` + `/api/keys`), before accepting turns, never by writing its database. Through the same API (`/api/fallback`) it moves keyless providers to the end of the fallback chain, so keyed providers are tried first.
- Tests run with `LEGION_FREELLMAPI=0` (`vitest.config.ts`); `freellmapi.test.ts` uses a fake server, never the network.

---

## 8. Windows Installer

- `pnpm dist` builds `apps/desktop/release/Legion-Setup-<version>.exe` (electron-builder, NSIS, `apps/desktop/electron-builder.yml`); see `docs/instalador.md`.
- The packaged app runs the daemon (`resources/core/cli.mjs`, built by `scripts/build-core.mjs`) and FreeLLMAPI (`resources/freellmapi/`) with Electron's own Node (`process.execPath` + `ELECTRON_RUN_AS_NODE=1`). Do not reintroduce a dependency on system `node`.
- The packaged app also ships Qwen Code in `resources/qwen` (§11), run with the same Node.
- `cli.ts` deletes `ELECTRON_RUN_AS_NODE` so official CLIs never inherit it; only the FreeLLMAPI child and Qwen Code get it back (Qwen scrubs it before running user commands).
- Renderer packages live in `devDependencies` of `apps/desktop` (everything is bundled by electron-vite); the installer ships no `node_modules`.
- On Windows, stopping the daemon must kill its whole tree (`taskkill /T`), or FreeLLMAPI is orphaned.
- To test without touching the real install, run with `LEGION_PORT=4781` and `LEGION_DATA_DIR=<temp>` (main, preload and daemon all honor them).

---

## 9. Code Map (graphify)

- `graphify-out/` holds a knowledge graph of this repo (`GRAPH_REPORT.md`, `graph.json`, `graph.html`); see `docs/graphify.md`.
- Before broad searches across many files ("what calls X", "how does a turn reach the CLI"), query it first: `graphify query "<question>"`, `graphify path "A" "B"`, `graphify explain "X"`.
- After changing code, refresh it with `graphify update .` (AST only, no LLM). After changing docs, run `/graphify . --update`.

---

## 10. Verification Commands

Run from `C:\desarrollo\legion` (PowerShell 5.1):

```powershell
pnpm typecheck
pnpm test
pnpm build
```

Root scripts in `package.json`:
- `pnpm dev`: builds `@legion/shared` and `@legion/core`, then `pnpm --filter @legion/desktop dev` (which first runs `require('electron')`: Electron 45 downloads its binary on first use, and electron-vite does not)
- `pnpm dev:core`: `pnpm --filter @legion/core dev`
- `pnpm build`: `pnpm --filter @legion/shared build && pnpm --filter @legion/core build && pnpm --filter @legion/desktop build`
- `pnpm typecheck`: `pnpm -r typecheck`
- `pnpm dist`: builds shared + core, bundles the daemon (`scripts/build-core.mjs`), fetches Qwen Code (`scripts/fetch-qwen.mjs`) and runs `electron-builder --win`
- `pnpm qwen`: fetches Qwen Code into `packages/core/vendor/qwen` (needed once for dev and tests that run real turns)
- `pnpm test`: `pnpm --filter @legion/core test`

---

## 11. Bundled Qwen Code

- Qwen Code (Apache-2.0, npm `@qwen-code/qwen-code`, pinned in `scripts/fetch-qwen.mjs`) runs every account with an endpoint, including the FreeLLMAPI one. Migration v10 moved those accounts from `opencode` to `qwen` and dropped their opencode `cli_sessions`.
- It is **not** a pnpm dependency: `node scripts/fetch-qwen.mjs` (`pnpm qwen`) installs it into `packages/core/vendor/qwen` (gitignored) with `--omit=optional --ignore-scripts`. Only `@qwen-code/native-win32-x64` (`rg.exe`) is added; audio, clipboard, sharp and node-pty stay out (rule §1). The script fails if any of them appears.
- The installer ships it in `resources/qwen` (`electron-builder.yml`) and main passes `LEGION_QWEN_PATH`. `QwenAdapter` runs `cli.js --acp` with the daemon's own Node (`process.execPath`); inside Electron it adds `ELECTRON_RUN_AS_NODE=1` plus `QWEN_CODE_SCRUB_ELECTRON_RUN_AS_NODE=1` so Qwen drops it before running user commands.
- `QWEN_SETTINGS` (written to `QWEN_HOME/settings.json`) keeps requests small and quiet: user-level skills off, auto-memory/dream off, follow-up suggestions, auto-update and usage statistics off. Do not turn them back on without measuring the request size.
- Modes: plan → `plan`, auto → `auto-edit` (Legion asks for commands live), bypass → `yolo`. Never use Qwen's `auto` mode: its classifier makes extra model calls.
- Pass `cwd` in native form (`path.resolve`): Qwen only resumes a session with the exact cwd it was saved with.
- Before replacing Qwen with another CLI, check it against the requirements in `docs/cli-candidatos.md` and record the evaluation there (DeepSeek Harness 0.2.2-rc.5 was rejected: no Electron Node, native addons, ~1.1 GB).

