# Legion

**Legion** es un orquestador local de equipos multi-agente (*local-first* y *ToS-safe*) basado en una **arquitectura Hermes en 2 capas** (`Cuentas LLM` ≠ `Especialistas`), con relevo en 1 clic (*Account Handoff*), motor nativo de **Swarm Board** (v0.2) y **Free Pool Router** `/v1` integrado (v0.3). Permite coordinar múltiples cuentas y proveedores de IA desde una interfaz de escritorio (*Mission Control*) manteniendo el contexto, los *worktrees* de Git y las sesiones `--resume` aisladas por especialista.

---

## Filosofía ToS-Safe

Legion **no** utiliza proxies OAuth no oficiales, extracción de tokens ni ingeniería inversa de APIs privadas.

- Envuelve únicamente los **CLIs oficiales** instalados localmente (`agy`, `claude`, `opencode`) mediante `child_process.spawn`.
- Para múltiples cuentas de Claude Code, aísla cada perfil usando exclusivamente la variable de entorno oficial `CLAUDE_CONFIG_DIR` (por ejemplo, `~/.claude`, `~/.claude-cuenta2`).
- Para LLMs locales y agregadores OpenAI-compatibles, utiliza **OpenCode embebido** como motor invisible: inyecta la configuración por proceso en memoria vía `OPENCODE_CONFIG_CONTENT` (sin modificar `~/.config/opencode/`) y nunca expone claves privadas en las respuestas del API (`AgentProfile` y `RouterProviderEntry` solo exponen `hasApiKey: boolean`).
- En **Legion v0.3**, las claves de los proveedores del **Free Pool Router** se almacenan cifradas localmente con **AES-256-GCM** (`SecretBox` en `packages/core/src/security/crypto.ts`).
- Cada agente trabaja en procesos nativos del sistema con visibilidad explícita de estado, errores y límites de cuota (`rate_limited`).

---

## Requisitos

- **Node.js `>= 22.5.0`**: requerido por el módulo nativo `node:sqlite` (`DatabaseSync`), eliminando la necesidad de compilar addons C++ como `better-sqlite3` o usar `node-gyp`.
- **pnpm `>= 9.0.0`**: gestor de paquetes del monorepo (`pnpm-workspace.yaml`).
- **Git**: requerido para workspaces en modo `git` (worktrees aislados en `.legion-wt/` y ramas `legion/<agent>`). Los directorios sin Git funcionan automáticamente en modo `folder` con bloqueos consultivos de archivos (`file_locks`).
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

Si querés iniciar únicamente el daemon local de `@legion/core` (HTTP + WebSocket + MCP en `http://127.0.0.1:4780`):

```powershell
pnpm dev:core
```

Variables de entorno opcionales para el daemon:
- `LEGION_PORT` (por defecto `4780`)
- `LEGION_HOST` (por defecto `127.0.0.1`)
- `LEGION_DATA_DIR` (por defecto `%APPDATA%\Legion` en Windows o `~/.legion` en POSIX; almacena `legion.db` y `mcp-configs/`)

---

## Arquitectura Hermes en 2 Capas (v0.4)

Legion separa estrictamente la **infraestructura de cuentas** de los **roles especializados**:

1. **Capa 1 — Cuentas LLM (`agents`)**: tus suscripciones nativas (`Gemini One / agy`, `Claude Cuenta 1`, `Claude Cuenta 2` vía `CLAUDE_CONFIG_DIR`), endpoints locales/cloud vía OpenCode embebido y el `Free Pool (Auto Failover)`. Son los motores de cómputo y cuota.
2. **Capa 2 — Mi Legión de Especialistas (`specialists`)**: roles con `systemPrompt`, `permissionMode` (`plan` | `acceptEdits`), aislamiento de worktree (`useWorktree`) y sesiones independientes en `specialist_sessions`:
   - **`@principal` (`Comandante`, `isPrimary: true`)**: orquestador central agnóstico al dominio que recibe el chat humano, analiza el pedido y delega subtareas mediante `delegate_task` y `list_specialists`.
   - **Equipo inicial preconfigurado (`DEFAULT_SPECIALIST_PRESETS`)**: `@arquitecto`, `@dev-backend` (`useWorktree: true`), `@dev-frontend` (`useWorktree: true`), `@qa`, `@reviewer`, `@ux-designer` e `@investigador`, además de cualquier especialista personalizado creado desde la UI o vía `POST /api/specialists`.

### Mapeo N-a-1, Prompt Builder 3-Tier y Relevo de Cuenta
- **Mapeo N-a-1 con sesiones `--resume` aisladas**: una misma cuenta LLM (por ejemplo, `Claude Cuenta 1`) puede atender simultáneamente a `@arquitecto`, `@dev-backend` y `@reviewer`; `specialist_sessions` (`UNIQUE(workspace_id, specialist_id)`) conserva un `external_session_id` y un worktree `legion/<slug>` independiente para cada especialista.
- **Prompt Builder 3-Tier (`prompt-builder.ts`)**:
  - *Tier 1*: identidad `<legion_specialist>` + `systemPrompt` del especialista.
  - *Tier 2*: catálogo dinámico `<legion_team_catalog>` con especialistas habilitados y herramientas MCP (`delegate_task`, `list_specialists`, `team_review_diff`, `file_lock`/`file_unlock`) para `@principal` y `@arquitecto`.
  - *Tier 3*: contexto del workspace, briefing opcional `[RELEVO DE CUENTA]` y mensaje/tarea entrante.
- **Relevo en 1 clic sin perder el equipo**: al reasignar la cuenta de un especialista (`POST /api/workspaces/:id/specialists/:specialistId/switch-account`), se limpia **únicamente** su `externalSessionId` en `specialist_sessions`, se encola un briefing de continuidad y se mantienen intactos su worktree Git y las sesiones `--resume` de todos los demás especialistas.

---

## Relevo de Arquitecto en 1 Clic (Preservación de `--resume` y Prompt Cache)

Cuando el Arquitecto activo alcanza su límite de uso (`rate_limited`) o decidís cambiar de modelo/cuenta manualmente, el botón **"Hacer Arquitecto"** dispara `POST /api/workspaces/:id/handoff` (`HandoffEngine.executeHandoff`):

1. **Transacción atómica en SQLite (`BEGIN IMMEDIATE` / `COMMIT`)**: degrada al Arquitecto saliente a rol `idle` y promueve al agente elegido a rol `architect`.
2. **Snapshot estructurado (`HandoffPacket`)**: captura tareas activas (`status !== 'done'`), los últimos 20 mensajes, bloqueos de archivos vigentes (`file_locks`) y el estado completo de cada Dev (`externalSessionId`, `worktreePath`, `branchName`, `gitStatusSummary`).
3. **Cero reinicio de los Devs**: la tabla `sessions` y los worktrees `.legion-wt/<agent>` permanecen intactos. Cuando el nuevo Arquitecto delega o pide correcciones vía `team_dispatch_dev` / `team_message_dev` (MCP) o desde la UI, `TeamOrchestrator.dispatchDev` sigue pasando el `externalSessionId` guardado:
   - Claude Code: `--resume <externalSessionId>`
   - Antigravity: `--conversation <externalSessionId>`
   - OpenCode: `-s <externalSessionId>`
   Esto conserva íntegro el historial de conversación de cada Dev y maximiza el **prompt cache** del proveedor sin reenviar contexto desde cero.
4. **Inyección automática de briefing**: `HandoffEngine.formatBriefingPrompt` prepara `[LEGION HANDOFF BRIEFING]` con el resumen del equipo y lo inyecta de inmediato (`injectBriefing: true`) o lo encola en `pendingHandoffBriefing` para el siguiente mensaje humano al nuevo Arquitecto.

---

## Swarm Board Engine (v0.2)

Además del flujo **Chat con Arquitecto**, Legion v0.2 incorpora un motor autónomo de **Swarm Board** (`SwarmEngine` + `SwarmRepository`) inspirado en `/swarm`, con **vista dual (Chat + Swarm Board)** en la aplicación de escritorio:

- **Tablero con secuencia atómica `#seq`**: cada mensaje en `board_messages` recibe un número secuencial único (`BEGIN IMMEDIATE` + `COALESCE(MAX(seq), 0) + 1`) dentro del swarm.
- **Canales temáticos**: todo swarm inicia con el canal `main` (visible para todos los miembros) y permite crear canales aislados (`swarm_create_channel` / `POST /api/swarms/:swarmId/channels`) para subequipos.
- **`@mentions` reactivos y señales**: `parseMentions()` detecta `@name` (y grupos por prefijo `name-*`), `@all`, `@#channel`, `[done]` y `[stall]`. Solo los miembros mencionados en un canal visible se despiertan (`scheduleWakeup`), con guardia de concurrencia por miembro (`runningTurns` / `pendingWakeups`) y freno automático de turnos (`maxTurns`, por defecto `30`).
- **Failover cross-vendor en caliente (`switchMemberAccount`)**: si un miembro del swarm agota su cuota (`rate_limited`), puede reasignarse a otro `AgentProfile` (por ejemplo, de Gemini a Claude Cuenta 2 o DeepSeek) mediante `POST /api/swarms/:swarmId/members/:name/switch-account` o la herramienta MCP `swarm_switch_account`. Preserva intactos su `worktreePath`, `branchName`, `brief` y canales, retrocede `lastReadSeq` (`Math.max(0, lastReadSeq - 5)`) y despierta al miembro con un aviso `[handoff]`.
- **7 herramientas MCP nativas de Swarm** (montadas en `ALL /mcp?workspaceId=...&agentId=...&swarmId=...&memberName=...`):
  - `board_post` · `board_read` · `swarm_status` · `swarm_add_member` · `swarm_switch_account` · `swarm_kill_member` · `swarm_create_channel`
- **Detección de estancamiento sin costo de tokens**: `POST /api/swarms/:swarmId/check-stall` (`checkStall`) verifica si todos los miembros activos están en `waiting` con el swarm abierto y publica `@coordinator [stall]`.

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
- **Inyección por proceso (`OPENCODE_CONFIG_CONTENT`)**: `OpenCodeAdapter.buildCommand()` genera en memoria el proveedor `@ai-sdk/openai-compatible` (`provider.legion_endpoint`), el modelo `legion_endpoint/<model>` y el servidor MCP remoto `mcp.legion` (`oauth: false`), sin tocar `~/.config/opencode/`.
- **Autodetección de modelos desde la UI**: `POST /api/providers/models` consulta `${baseUrl}/models` (con `Authorization: Bearer <apiKey>` si aplica, timeout 5 s) y en URLs de Ollama incluye respaldo automático a `/api/tags`.

---

## Estructura del Monorepo

- [`packages/shared`](packages/shared): tipos de dominio v0.1/v0.2 (`types.ts`), esquemas Zod (`schemas.ts`) y presets iniciales (`presets.ts`).
- [`packages/core`](packages/core): daemon local (Hono + `ws`), SQLite WAL con `node:sqlite` (`db/database.ts`, `db/repositories.ts`, `db/specialist-repository.ts`, `db/swarm-repository.ts`, `db/router-repository.ts`), cifrado `AES-256-GCM` (`security/crypto.ts`), router `/v1` (`services/free-router-service.ts`), prompt builder 3-tier (`services/prompt-builder.ts`), servidor MCP integrado (`/mcp` con 17 tools), adaptadores de CLIs oficiales, `WorkspaceManager`, `FileLockService`, `HandoffEngine`, `TeamOrchestrator` y `SwarmEngine`.
- [`apps/desktop`](apps/desktop): aplicación Electron (*Mission Control*) con React, Zustand y Tailwind CSS, con vista dual **Chat Arquitecto + Swarm Board** en tiempo real vía `/ws`.

Para reglas de ingeniería detalladas consultá [AGENTS.md](AGENTS.md) y para el diseño técnico completo consultá [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Solución de problemas

- **`Error: Electron uninstall` al ejecutar `pnpm dev`:** Si `pnpm` omitió el script postinstall de Electron y falta `dist/electron.exe`, ejecutá manualmente desde la raíz:

```powershell
node apps/desktop/node_modules/electron/install.js
```
