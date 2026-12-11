# Legion

**Legion** guarda tus cuentas de IA conectadas (Claude Code, Antigravity, OpenCode y lo que venga) y tus conversaciones por proyecto. En cada sesión elegís la cuenta y el modelo, y los podés cambiar cuando quieras: la cuenta nueva recibe lo que no vio de la conversación y sigue donde quedó, sin copiar y pegar resúmenes. Los agentes, tools y subagentes los maneja cada CLI; Legion no los reemplaza.

---

## Filosofía ToS-Safe

Legion **no** utiliza proxies OAuth no oficiales, extracción de tokens ni ingeniería inversa de APIs privadas.

- Envuelve únicamente los **CLIs oficiales** instalados localmente (`agy`, `claude`, `opencode`) mediante `child_process.spawn`.
- Para múltiples cuentas de Claude Code, aísla cada perfil usando exclusivamente la variable de entorno oficial `CLAUDE_CONFIG_DIR` (por ejemplo, `~/.claude`, `~/.claude-cuenta2`).
- Para LLMs locales y agregadores OpenAI-compatibles, utiliza **OpenCode embebido** como motor invisible: inyecta la configuración por proceso en memoria vía `OPENCODE_CONFIG_CONTENT` (sin modificar `~/.config/opencode/`) y nunca expone claves privadas en las respuestas del API (`AgentProfile` y `RouterProviderEntry` solo exponen `hasApiKey: boolean`).
- En **Legion v0.3**, las claves de los proveedores del **Free Pool Router** se almacenan cifradas localmente con **AES-256-GCM** (`SecretBox` en `packages/core/src/security/crypto.ts`).
- Cada turno corre en el CLI oficial como proceso nativo, con visibilidad de estado, errores y límites de cuota (`rate_limited`).

---

## Requisitos

- **Node.js `>= 22.5.0`**: requerido por el módulo nativo `node:sqlite` (`DatabaseSync`), eliminando la necesidad de compilar addons C++ como `better-sqlite3` o usar `node-gyp`.
- **pnpm `>= 9.0.0`**: gestor de paquetes del monorepo (`pnpm-workspace.yaml`).
- **CLIs oficiales instalados** (al menos uno, detectados automáticamente en `PATH` o rutas estándar de Windows):
  - `agy` — Antigravity CLI (`%LOCALAPPDATA%\agy\bin\agy.exe` como respaldo en Windows).
  - `claude` — Claude Code CLI (`%USERPROFILE%\.local\bin\claude.exe` como respaldo en Windows).
  - `opencode` — OpenCode CLI (`opencode.exe` / `opencode.cmd` / `opencode.ps1`).

---

## Quickstart

Ejecutá los siguientes comandos desde la raíz del repositorio (`C:\desarrollo\legion`):

> **Nota para Windows PowerShell 5.1:** usá `;` para encadenar comandos en lugar de `&&`.

```powershell
# 1. Instalar dependencias del monorepo
pnpm install

# 2. Ejecutar la suite de tests (Vitest en @legion/core)
pnpm test

# 3. Compilar todos los paquetes (@legion/shared -> @legion/core -> @legion/desktop)
pnpm build

# 4. Iniciar la aplicación de escritorio Electron (Mission Control)
pnpm dev
```

Si querés iniciar únicamente el daemon local de `@legion/core` (HTTP + WebSocket en `http://127.0.0.1:4780`):

```powershell
pnpm dev:core
```

Variables de entorno opcionales para el daemon:
- `LEGION_PORT` (por defecto `4780`)
- `LEGION_HOST` (por defecto `127.0.0.1`)
- `LEGION_DATA_DIR` (por defecto `%APPDATA%\Legion` en Windows o `~/.legion` en POSIX; almacena `legion.db`)

---

## Cuentas y sesiones

- **Cuenta** (`agents`): una conexión a un CLI oficial. Claude Code aísla perfiles con `CLAUDE_CONFIG_DIR`; Antigravity usa `agy`; OpenCode cubre endpoints `/v1` y agregadores. El modelo de la cuenta es solo el valor por defecto.
- **Proyecto** (`workspaces`): un directorio. El CLI corre ahí.
- **Sesión** (`chat_sessions`): una conversación del proyecto, con su historial (`chat_messages`) y la cuenta, el modelo y los permisos (`Solo lectura` = `plan`, `Puede editar` = `acceptEdits`) elegidos ahora. Un proyecto puede tener varias sesiones.
- **Sesión de CLI por cuenta** (`cli_sessions`): dentro de una sesión, cada cuenta que pasó por ella guarda el id de su sesión del CLI (`--resume`, `--conversation`, `-s`). Al volver a esa cuenta, retoma su sesión y recibe solo lo nuevo.
- **Cambio de cuenta**: la cuenta que entra por primera vez recibe el historial como texto plano (`buildSessionContext` en `prompt-builder.ts`): la última respuesta completa, el objetivo inicial aunque el historial no entre entero, y hasta ~40.000 caracteres. Funciona igual con cualquier CLI o modelo.
- **Concurrencia**: sesiones distintas (y proyectos distintos) corren en paralelo; dentro de una sesión los turnos van en cola. No se puede borrar una sesión con un turno en curso.

API principal: `GET/POST /api/workspaces/:id/sessions`, `PATCH/DELETE /api/sessions/:id`, `GET/POST /api/sessions/:id/messages` (el POST acepta `accountId`, `model` y `permissionMode` para cambiar la sesión en el mismo envío), `GET /api/sessions/busy`.

---

## Documentación

- [Arquitectura](docs/arquitectura.md): piezas, modelo de datos, un turno, adaptadores, seguridad y arranque, con diagramas.
- [FreeLLMAPI integrado](docs/freellmapi.md): capas gratis de muchos servicios en un solo `auto`, manejado por Legion.
- [Agregadores y Modelos gratis](docs/modelos-gratis.md): catálogo, pool y proxy de cuentas.
- [Permisos en vivo](docs/permisos-en-vivo.md): cómo cada CLI pide permiso.
- [Grafo del código (graphify)](docs/graphify.md): mapa navegable del código en `graphify-out/`.

---

## OpenCode Embebido y Free Pool Router Integrado (v0.3)

Además de las suscripciones con OAuth nativo (`agy` y `claude`), Legion incluye un **Embedded OpenCode Harness** y un **Free Pool Router (`/v1`) integrado** (estilo FreeLLMAPI, sin procesos externos) para enrutar LLMs locales y agregadores gratuitos o de pago directamente desde la UI:

### Free Pool Router Integrado (`/v1` con Auto-Failover y AES-256-GCM)
- **Endpoint OpenAI-compatible integrado**: el daemon de `@legion/core` expone `GET /v1/models` y `POST /v1/chat/completions` en `http://127.0.0.1:4780/v1` (y registra por defecto el perfil `legion-free-pool` con `model: "auto"`).
- **Estrategias de enrutamiento (`RouterStrategy`)**:
  - `priority`: orden por prioridad configurada.
  - `fastest`: menor latencia promedio (`avgLatencyMs`).
  - `balanced`: menor cantidad de requests (`requestCount`).
- **Failover automático ante `429` / `5xx` / errores de red**: si un proveedor devuelve `429` (respetando `Retry-After` o 60 s por defecto), `5xx`, `401`/`403` o falla de red, `FreeRouterService.proxyChatCompletions` aplica `cooldownUntil` al candidato y reintenta automáticamente contra el siguiente proveedor disponible en el pool.
- **Cifrado local `AES-256-GCM`**: las API keys de `router_providers` se cifran en `api_key_enc` con IV aleatorio de 12 bytes + *authTag* usando la clave maestra de 32 bytes guardada en `<dataDir>/.legion.key` (`SecretBox`), sin devolverse nunca por HTTP (`hasApiKey: boolean`).

### 16 Presets Universales (`ENDPOINT_PRESETS`)
- **Routers y locales**: **Legion Free Pool (`legion_free_pool`)** `http://127.0.0.1:4780/v1`, **FreeLLMAPI (`freellmapi`)** `http://localhost:3001/v1`, **Ollama Local (`ollama`)** `http://localhost:11434/v1`, **Custom `/v1` (`custom`)** `http://localhost:1234/v1`.
- **Cloud y agregadores**: **Ollama Cloud (`ollama_cloud`)** `https://ollama.com/v1`, **OpenRouter (`openrouter`)** `https://openrouter.ai/api/v1`, **HuggingFace Router (`huggingface`)** `https://router.huggingface.co/v1`, **Kilo Code Gateway (`kilocode`)** `https://ai-gateway.kilo.ai/api/v1`, **OpenCode Zen (`opencode_zen`)** `https://opencode.ai/zen/v1`, **DeepSeek API (`deepseek`)** `https://api.deepseek.com/v1`, **Groq (`groq`)** `https://api.groq.com/openai/v1`, **Cerebras (`cerebras`)** `https://api.cerebras.ai/v1`, **Google AI Studio (`google_ai_studio`)** `https://generativelanguage.googleapis.com/v1beta/openai`, **GitHub Models (`github_models`)** `https://models.inference.ai.azure.com`, **NVIDIA NIM (`nvidia_nim`)** `https://integrate.api.nvidia.com/v1`, **Mistral AI (`mistral`)** `https://api.mistral.ai/v1`.

### Inyección Efímera y Autodetección
- **Inyección por proceso (`OPENCODE_CONFIG_CONTENT`)**: `OpenCodeAdapter.buildCommand()` genera en memoria el proveedor `@ai-sdk/openai-compatible` (`provider.legion_endpoint`), y el modelo `legion_endpoint/<model>`, sin tocar `~/.config/opencode/`.
- **Autodetección de modelos desde la UI**: `POST /api/providers/models` consulta `${baseUrl}/models` (con `Authorization: Bearer <apiKey>` si aplica, timeout 5 s) y en URLs de Ollama incluye respaldo automático a `/api/tags`.

---

## Estructura del Monorepo

- [`packages/shared`](packages/shared): tipos (`types.ts`), esquemas Zod (`schemas.ts`) y presets de cuentas y endpoints (`presets.ts`).
- [`packages/core`](packages/core): daemon local (Hono + `ws`), SQLite con `node:sqlite` (`db/database.ts`, `db/repositories.ts`, `db/router-repository.ts`), cifrado `AES-256-GCM` (`security/crypto.ts`), adaptadores de CLIs oficiales (`adapters/`), sesiones (`services/session-service.ts`), traspaso de contexto (`services/prompt-builder.ts`) y router `/v1` (`services/free-router-service.ts`).
- [`apps/desktop`](apps/desktop): aplicación Electron con React, Zustand y Tailwind CSS: proyectos, cuentas y el chat por sesión (`SessionChat.tsx`), en tiempo real vía `/ws`.

Para reglas de ingeniería detalladas consultá [AGENTS.md](AGENTS.md).

## Solución de problemas

- **`Error: Electron uninstall` al ejecutar `pnpm dev`:** Si `pnpm` omitió el script postinstall de Electron y falta `dist/electron.exe`, ejecutá manualmente desde la raíz:

```powershell
node apps/desktop/node_modules/electron/install.js
```
