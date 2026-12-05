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
- Sequential board message numbering (`board_messages.seq`) in `packages/core/src/db/swarm-repository.ts` (`appendBoardMessage`) and role handoffs (`packages/core/src/services/handoff-engine.ts`) must run inside `BEGIN IMMEDIATE` / `COMMIT` transactions.

---

## 2. `pnpm-workspace.yaml` & `allowBuilds`

- `pnpm-workspace.yaml` restricts lifecycle build scripts via:
  ```yaml
  allowBuilds:
    esbuild: true
    electron: true
  ```
- Do **not** add packages that require native compilation or unapproved install scripts.
- Workspace packages are strictly `packages/*` and `apps/*`.

---

## 3. Windows Git Rules (`core.longpaths` & `.legion-wt/`)

- Dev and Swarm worktree agents work inside isolated Git worktrees located under `<repo>/.legion-wt/`:
  - Team Devs: `<repo>/.legion-wt/<sanitized-agent-id>` on branch `legion/<sanitized-agent-id>`.
  - Swarm `worktree` members: `<repo>/.legion-wt/swarm-<swarmId.slice(0, 6)>-<name>` on branch `legion/swarm-<swarmId.slice(0, 6)>-<name>`.
- `WorkspaceManager.prepareGitRepo()` (`packages/core/src/services/workspace-manager.ts`) automatically runs:
  - `git config core.longpaths true` (required on Windows to prevent `MAX_PATH` checkout/diff failures).
  - Appends `.legion-wt/` to `<repo>/.git/info/exclude` if not already present.
- `.legion-wt/` is also ignored in the root `.gitignore`. Never commit worktree artifacts or remove `.legion-wt/` from `.gitignore` / `.git/info/exclude`.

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
  - Local daemon (`src/cli.ts`, `src/index.ts`), Hono HTTP + `ws` server (`src/server/http-server.ts`), `node:sqlite` persistence (`src/db/database.ts`, `src/db/repositories.ts`, `src/db/specialist-repository.ts`, `src/db/swarm-repository.ts`, `src/db/router-repository.ts`), local `AES-256-GCM` encryption (`src/security/crypto.ts`), official CLI adapters (`src/adapters/`), integrated stateless MCP server (`src/mcp/mcp-server.ts`), and orchestration/router services (`src/services/`, including `prompt-builder.ts`, `team-orchestrator.ts`, `handoff-engine.ts`, `swarm-engine.ts`, `free-router-service.ts`).
  - Depends on `@legion/shared` (`workspace:*`). Must **never** import `@legion/desktop` or Electron APIs.
  - Swarm member names must match `SWARM_MEMBER_NAME_REGEX` (`^[a-z0-9][a-z0-9_-]{0,23}$`) and must never be `all` or `human`.
  - Hermes 2-Layer invariant: LLM accounts (`agents`) and Specialist roles (`specialists`) are separate layers (N-to-1 mapping allowed). Never delete the primary specialist (`isPrimary === true`, `@principal`), and when switching a specialist's account, clear only that specialist's `external_session_id` in `specialist_sessions`.
- **`apps/desktop` (`@legion/desktop`)**
  - Electron + `electron-vite` + React + Zustand + Tailwind CSS Mission Control UI (Architect Chat + Swarm Board).
  - Depends only on `@legion/shared` (`workspace:*`).
  - Communicates with `@legion/core` exclusively via HTTP (`http://127.0.0.1:4780/api/*`) and WebSocket (`ws://127.0.0.1:4780/ws`). Spawns `packages/core/dist/cli.js` via system `node` when `/api/health` is unreachable. Never import `@legion/core` source modules directly into Electron main or renderer.

---

## 6. ToS-Safe Policy & Auth Isolation

- **NEVER** implement OAuth proxy spoofing, credential harvesting, or undocumented API clients.
- All LLM execution must go through official CLI adapters (`AntigravityAdapter`, `ClaudeAdapter`, `OpenCodeAdapter`) or `MockAdapter` in tests.
- Multi-account Claude profiles are isolated exclusively via the `CLAUDE_CONFIG_DIR` environment variable (`ClaudeAdapter.buildCommand`).
- OpenCode local/aggregator endpoints (`legion_free_pool`, `freellmapi`, `ollama`, `ollama_cloud`, `openrouter`, `huggingface`, `kilocode`, `opencode_zen`, `deepseek`, `groq`, `cerebras`, `google_ai_studio`, `github_models`, `nvidia_nim`, `mistral`, `custom`) must be injected ephemerally via `OPENCODE_CONFIG_CONTENT` (`OpenCodeAdapter.buildCommand`), never by mutating `~/.config/opencode/`. Never expose raw `agents.api_key` or `router_providers.api_key_enc` in `AgentProfile` / `RouterProviderEntry` REST responses (`hasApiKey` boolean only). Router keys must remain encrypted with `SecretBox` (`AES-256-GCM` + `<dataDir>/.legion.key`).

---

## 7. Verification Commands

Run from `C:\desarrollo\legion` (PowerShell 5.1):

```powershell
pnpm typecheck
pnpm test
pnpm build
```

Root scripts in `package.json`:
- `pnpm dev`: `pnpm --filter @legion/desktop dev`
- `pnpm dev:core`: `pnpm --filter @legion/core dev`
- `pnpm build`: `pnpm --filter @legion/shared build && pnpm --filter @legion/core build && pnpm --filter @legion/desktop build`
- `pnpm typecheck`: `pnpm -r typecheck`
- `pnpm test`: `pnpm --filter @legion/core test`
