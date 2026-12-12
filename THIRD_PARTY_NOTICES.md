# Avisos de terceros

Legion se distribuye bajo la [Licencia Apache 2.0](LICENSE). El instalador de Windows incluye además el software de terceros que se lista abajo, cada uno con su propia licencia. Las licencias completas viajan junto a cada componente.

## Componentes incluidos en el instalador

| Componente | Licencia | Dónde está | Origen |
| --- | --- | --- | --- |
| [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) | MIT, Copyright (c) 2026 Tashfeen Ahmed | `packages/core/vendor/freellmapi/` (bundle generado, con su `LICENSE`) → `resources/freellmapi` | `scripts/build-freellmapi.mjs` |
| [Qwen Code](https://github.com/QwenLM/qwen-code) (`@qwen-code/qwen-code`, `@qwen-code/native-win32-x64`) | Apache-2.0 | `resources/qwen` (con su `LICENSE`) | `scripts/fetch-qwen.mjs` (no está en el repo) |
| [Electron](https://www.electronjs.org/) | MIT | Ejecutable de la app | `apps/desktop` |
| [Hono](https://hono.dev/), `@hono/node-server` | MIT | Daemon (`resources/core/cli.mjs`) | `packages/core` |
| [ws](https://github.com/websockets/ws) | MIT | Daemon | `packages/core` |
| [Zod](https://zod.dev/) | MIT | Daemon e interfaz | `packages/shared`, `packages/core` |
| [React](https://react.dev/), React DOM | MIT | Interfaz | `apps/desktop` |
| [Zustand](https://github.com/pmndrs/zustand) | MIT | Interfaz | `apps/desktop` |
| [Lucide](https://lucide.dev/) (`lucide-react`) | ISC | Interfaz | `apps/desktop` |
| [Tailwind CSS](https://tailwindcss.com/) | MIT | Estilos de la interfaz | `apps/desktop` |

Las versiones exactas están en `pnpm-lock.yaml`, `scripts/fetch-qwen.mjs` (`QWEN_VERSION`) y `packages/core/vendor/freellmapi/VERSION.json`.

## CLIs oficiales

Claude Code, Codex y Antigravity **no** vienen con Legion: los instala cada persona y se rigen por los términos de Anthropic, OpenAI y Google. Legion solo los ejecuta como procesos locales.

## Cómo mantener este archivo

Si agregás una dependencia que termina en el instalador (no las de solo desarrollo), sumala a la tabla con su licencia. No se aceptan dependencias con licencias incompatibles con Apache-2.0 (por ejemplo GPL/AGPL) ni addons nativos (ver [AGENTS.md](AGENTS.md)).
