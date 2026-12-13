# Legion

[English](README.md) | [Español](README.es.md)

[![CI](https://github.com/Jorge-Guli/Legion/actions/workflows/ci.yml/badge.svg)](https://github.com/Jorge-Guli/Legion/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Jorge-Guli/Legion?include_prereleases&label=release)](https://github.com/Jorge-Guli/Legion/releases)

> **Status: beta.** It works for daily use, but it may have bugs. Try it and [tell us](https://github.com/Jorge-Guli/Legion/issues/new/choose).

**Legion** is a Windows desktop app that brings together your AI accounts (Claude Code, Codex, Antigravity and any OpenAI-compatible API) and your conversations, organized by project. In each session you pick the account and the model, and you can switch them at any time: if an account runs out of quota, you move to another one and the conversation picks up where it left off, without copying and pasting summaries.

Legion does not replace the CLIs: agents, tools, subagents and commands come from each official CLI, and Legion exposes them as they are.

> The app interface and most of the technical docs in `docs/` are in Spanish for now. Issues, discussions and pull requests are welcome in English or Spanish.

---

## What it does

- **Projects and sessions.** Each project is a folder; each session is a conversation with its history. A project can have several sessions, and different sessions run in parallel. Sessions are listed under each project in the left panel; **Nueva sesión** (*New session*) opens a chat without a project (under *Chats*, folder `<dataDir>/chats`). With **Mover a…** (*Move to…*, the folder icon on hover) a session goes to another project or becomes a loose chat: the whole history goes with it and each CLI picks up from the conversation in the new folder; files it touched in the old folder stay there.
- **Switch accounts without losing the thread.** The incoming account receives what it has not seen of the conversation (as plain text, the same for every CLI). Each account resumes its own CLI session when it comes back.
- **Several accounts of the same CLI.** Isolated Claude Code (`CLAUDE_CONFIG_DIR`) and Codex (`CODEX_HOME`) profiles, with each one's login and usage in view.
- **Child sessions with another account.** In a session you can ask in plain language for a task to be done by another account ("in a child session, use the Gratis account to build the landing page"). The model opens the child, which runs in the background in the same project; when it finishes, Legion tells the main session, which sums up the result for you. Children are nested under their main session. Another model of the same account is not a child: the CLI handles that with its own subagents.
- **Per-session permissions.** Read only, Can edit or Don't ask, with live approval when the CLI asks for permission.
- **Free models.** [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) is built in: the **Gratis (FreeLLMAPI)** account with the `auto` model pools the free tiers of your aggregator accounts (OpenRouter, Groq, Cerebras, Google AI Studio…) and switches provider before hitting the limit.
- **APIs and aggregators.** Any OpenAI-compatible endpoint (OpenRouter, Groq, DeepSeek, Mistral, local or cloud Ollama, your own `/v1`…) runs with [Qwen Code](https://github.com/QwenLM/qwen-code) (Apache-2.0), which ships with Legion.

---

## Install

Download `Legion-Setup-<version>.exe` from [Releases](https://github.com/Jorge-Guli/Legion/releases) and run it. Older versions are not signed, so Windows SmartScreen shows a warning (*More info → Run anyway*). New releases are signed with SignPath (see [Code signing](docs/firma-de-codigo.md), in Spanish). It includes the interface, the local daemon, FreeLLMAPI and Qwen Code; you do not need Node installed. Data lives in `%APPDATA%\Legion` and is kept when you uninstall.

API accounts and the free account work without installing anything else. To use your subscriptions, install the official CLI and sign in:

| CLI | For |
| --- | --- |
| `claude` | Claude Code (Anthropic subscription) |
| `codex` | Codex (OpenAI subscription) |
| `agy` | Antigravity (Google) |

Legion finds which CLIs are installed on its own (in `PATH` and in the standard Windows locations) and shows it in **Configuración → Cuentas** (*Settings → Accounts*). That does not create accounts: installing a CLI or signing in to it does not add it to Legion. You add each account once, by hand (step 2 below).

> The first time you open Legion, with no accounts, it creates a few sample ones (Antigravity and two Claude Code profiles). After that Legion never adds accounts on its own: if you later install Codex or sign in to another CLI, add the account yourself.

### Getting started

1. **Add a project** (a folder).
2. **Add an account** in **Configuración → Cuentas → Agregar cuenta** (*Settings → Accounts → Add account*): a Claude Code or Codex profile, Antigravity, or an API account with its key.
   - **Codex:** leave the folder (`CODEX_HOME`) empty to use the login you already have in `~/.codex`. A folder of its own is a separate profile: the **Iniciar sesión OAuth** (*Sign in*) button opens a terminal with `codex login` for that profile.
   - **Claude Code:** the folder (`CLAUDE_CONFIG_DIR`) picks the profile: `~/.claude` is the usual one; another folder is another account.
3. **Open a session**, choose account, model and permissions, and start typing.

For free models there is nothing to configure inside FreeLLMAPI: add aggregator accounts with their keys (they reach it automatically) and use the **Gratis (FreeLLMAPI)** account with `auto`. Keyless providers (AI Horde, OVH, Kilo…) are optional and off by default, because they see your prompts; you turn them on in **Configuración → FreeLLMAPI** (*Settings*, the ⚙ button, or **Modelos gratis** in the chat).

---

## Security and terms of use

- Only the **official CLIs** are used, as local processes. No OAuth proxies, token extraction or private APIs.
- Profiles are isolated with each CLI's official variables (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`).
- Qwen Code gets the endpoint through per-process environment variables and keeps its data in `%APPDATA%\Legion\qwen`, without touching `~/.qwen/`.
- Keys are stored encrypted with AES-256-GCM and never leave through the local API (only `hasApiKey`). Qwen Code does not see them either: it goes through a local proxy with an ephemeral key.
- Everything listens only on `127.0.0.1`.

---

## Contributing

Legion is open and built with the community. You can:

- **Try it and report bugs** in [Issues](https://github.com/Jorge-Guli/Legion/issues/new/choose).
- **Suggest ideas or ask questions** in [Discussions](https://github.com/Jorge-Guli/Legion/discussions).
- **Send code or docs**: start with the [`good first issue`](https://github.com/Jorge-Guli/Legion/labels/good%20first%20issue) issues.

Read the [contributing guide](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Vulnerabilities are reported privately: see [SECURITY.md](SECURITY.md).

---

## Development

Requirements: **Node.js `>= 22.5.0`** (for `node:sqlite`; no native addons are used) and **pnpm `>= 9`**.

> In Windows PowerShell 5.1, chain commands with `;`, not `&&`.

```powershell
pnpm install
pnpm qwen       # downloads Qwen Code into packages/core/vendor/qwen (once)
pnpm test        # Vitest in @legion/core
pnpm typecheck
pnpm build       # shared -> core -> desktop
pnpm dev         # builds shared and core, then opens the app (starts the daemon if it is not running)
pnpm dev:core    # daemon only: HTTP + WebSocket on http://127.0.0.1:4780
pnpm dist        # installer: apps/desktop/release/Legion-Setup-<version>.exe
```

Daemon and app variables: `LEGION_PORT` (4780), `LEGION_HOST` (127.0.0.1), `LEGION_DATA_DIR` (`%APPDATA%\Legion`). To test without touching your install: `LEGION_PORT=4781` and `LEGION_DATA_DIR=<temp folder>`.

### Layout

- [`packages/shared`](packages/shared): types, Zod schemas, and account and endpoint presets.
- [`packages/core`](packages/core): local daemon (Hono + `ws`), SQLite with `node:sqlite`, encryption, CLI adapters (`adapters/`), sessions and context handoff (`services/`), account proxy and built-in FreeLLMAPI.
- [`apps/desktop`](apps/desktop): Electron + React + Zustand + Tailwind. Talks to the daemon only over HTTP and WebSocket.

Engineering rules in [AGENTS.md](AGENTS.md).

### Documentation (in Spanish)

- [Architecture](docs/arquitectura.md): components, data model, a turn, adapters, security and startup.
- [Built-in FreeLLMAPI](docs/freellmapi.md) and [Aggregators and free models](docs/modelos-gratis.md), with FreeLLMAPI's [map of free providers](docs/modelos-gratis.md#mapa-de-proveedores).
- [Windows installer](docs/instalador.md) and [code signing](docs/firma-de-codigo.md) (signing policy and releases).
- [Live permissions](docs/permisos-en-vivo.md).
- [Candidate CLIs for API accounts](docs/cli-candidatos.md): requirements and evaluations (DeepSeek Harness).
- [Code graph (graphify)](docs/graphify.md).

### Troubleshooting

- **`Error: Electron uninstall` when running `pnpm dev`:** the Electron binary is missing (Electron 45 downloads it on first use, and `pnpm dev` asks for it before starting). If it still shows up, run:

```powershell
node apps/desktop/node_modules/electron/install.js
```

---

## License

Legion is distributed under the [Apache License 2.0](LICENSE). It includes third-party software under its own licenses (FreeLLMAPI, MIT; Qwen Code, Apache-2.0; and others): see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
