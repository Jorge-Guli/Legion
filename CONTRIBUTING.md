# Contributing to Legion

[English](CONTRIBUTING.md) | [Español](CONTRIBUTING.es.md)

Thanks for wanting to join! Legion is in beta and every kind of help counts: trying it, reporting bugs, suggesting ideas, improving the docs or sending code.

Issues, discussions and pull requests are welcome in **English or Spanish**.

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help

- **Try it and report bugs.** Download the installer from [Releases](https://github.com/Jorge-Guli/Legion/releases) and open a [bug issue](https://github.com/Jorge-Guli/Legion/issues/new/choose) with the steps to reproduce it.
- **Suggest improvements.** For small, concrete ideas, open a feature issue. For big ideas or questions, use [Discussions](https://github.com/Jorge-Guli/Legion/discussions) before writing code.
- **Documentation.** Fixes, examples and translations of the README or `docs/` (most of `docs/` is only in Spanish today; English versions are welcome).
- **Code.** Look at issues labeled [`good first issue`](https://github.com/Jorge-Guli/Legion/labels/good%20first%20issue) or [`help wanted`](https://github.com/Jorge-Guli/Legion/labels/help%20wanted). Comment on the issue that you are taking it, so work is not duplicated.

**Security vulnerabilities:** do not open a public issue. Follow [SECURITY.md](SECURITY.md).

## Setting up

Requirements:

- Windows 10/11 (Legion is a Windows app; the daemon and the tests also run on other systems, but the app and the installer are tested on Windows).
- **Node.js `>= 22.5.0`** (it uses `node:sqlite`).
- **pnpm `>= 9`** (`npm install -g pnpm` or `corepack enable`).
- Git.

```powershell
git clone https://github.com/<your-user>/Legion.git
cd Legion
pnpm install
pnpm qwen
pnpm dev
```

`pnpm qwen` downloads Qwen Code into `packages/core/vendor/qwen` (only once); it is needed to run real turns with API accounts, not for the tests.

`pnpm dev` builds `@legion/shared` and the daemon (`@legion/core`) before opening the app, and the first time it downloads the Electron binary (Electron 45 no longer downloads it on install). Every `pnpm dev` uses your freshly built daemon code.

If a Legion is already running (for example the installed one), `pnpm dev` uses **that** daemon on port 4780 instead of yours, and your daemon changes do not show. For that, and to keep your data untouched, use another port and another data folder:

```powershell
$env:LEGION_PORT = "4781"; $env:LEGION_DATA_DIR = "$env:TEMP\legion-dev"; pnpm dev
```

If `Error: Electron uninstall` still shows up, run `node apps/desktop/node_modules/electron/install.js`.

## Before sending a PR

Run the same checks as CI:

```powershell
pnpm typecheck
pnpm test
pnpm build
```

> In Windows PowerShell 5.1, chain commands with `;`, not `&&`.

## Project rules

The full rules are in [AGENTS.md](AGENTS.md) (they apply to people and AI agents alike). The most important ones:

- **No native addons.** No `better-sqlite3`, `sqlite3`, `node-gyp` or packages that compile C++. SQLite goes through `node:sqlite`.
- **Official CLIs only.** No OAuth proxies, token extraction or undocumented APIs. PRs that do this are closed.
- **Package boundaries.** `@legion/shared` depends on nothing from Node, Electron or the DOM; `@legion/core` never imports Electron or `@legion/desktop`; the app talks to the daemon only over HTTP and WebSocket.
- **CLI differences only in `packages/core/src/adapters/`.** The context handoff (`prompt-builder.ts`) is the same for every CLI.
- **Encrypted keys.** Never return API keys through the local API (only `hasApiKey`).
- **Do not hand-edit** `packages/core/vendor/freellmapi/server.mjs`: it is a generated bundle (see `docs/freellmapi.md`).
- **Licenses.** Every new dependency that ends up in the installer must be compatible with Apache-2.0 and be listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Workflow

1. Fork the repo and create a branch from `main` with a descriptive name (`fix/session-loading`, `feat/export-chat`).
2. Keep changes small and focused: one PR, one topic.
3. Add or update tests (Vitest, in `packages/core/src/__tests__/`) when you change daemon logic.
4. Update the docs (`README.md`, `README.es.md`, `docs/`) if behavior changes. If you can only write in one language, that is fine: say so in the PR and the other version will be updated.
5. Open the PR against `main` and fill in the template. CI must pass.
6. A maintainer reviews it and may ask for changes. Once approved, it gets merged.

### Commits

Short messages, in English or Spanish, that say what changes and why. The repo style is `Area: what changed` (for example `FreeLLMAPI: keyed providers first`) or `Fix: ...` / `Docs: ...`.

## License of contributions

Legion uses the [Apache License 2.0](LICENSE). By sending a PR you agree that your contribution is published under that same license (section 5 of the license).
