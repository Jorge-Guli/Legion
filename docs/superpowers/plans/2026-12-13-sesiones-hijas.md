# Sesiones hijas con otra cuenta — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el modelo de una sesión pueda abrir, mediante una herramienta MCP de Legion, una sesión hija con otra cuenta conectada; la hija corre en segundo plano y al terminar Legion avisa a la sesión principal.

**Architecture:** El daemon expone `/mcp`, un servidor MCP por HTTP sin estado (JSON-RPC hecho a mano), autenticado con un token por turno que identifica la sesión. `SessionService` emite el fin de cada turno; un `ChildSessionService` nuevo crea hijas, maneja la cola de escritura por proyecto, el estado persistido y los avisos agrupados a la principal. Cada adapter traduce un `RunRequest.mcp` genérico a la forma de su CLI: ACP `mcpServers`, `--mcp-config` en Claude y `-c mcp_servers.*` en Codex.

**Tech Stack:** TypeScript, node:sqlite, Hono, vitest (core); Electron + React + Zustand + Tailwind (desktop).

**Spec:** `docs/superpowers/specs/2026-12-13-sesiones-hijas-design.md`

## Global Constraints

- Sin dependencias nuevas: el MCP se implementa a mano (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `ping`). Nada nativo (AGENTS.md §1/§2).
- `/mcp` solo en el servidor del daemon (`127.0.0.1`), con `Authorization: Bearer <token>` de un turno vivo; token desconocido o vencido → 401.
- Nombre del servidor MCP: `legion`. Herramientas: `legion_listar_cuentas`, `legion_abrir_sesion_hija`, `legion_estado_hijas`.
- Las hijas no reciben MCP (sin nietas). Las cuentas `opencode` no reciben MCP.
- Lógica por CLI solo en `packages/core/src/adapters/`. El contexto y el aviso son texto plano.
- No tocar config global de los CLI; en Claude no usar `--strict-mcp-config`.
- Migración v12 dentro de `BEGIN IMMEDIATE`/`COMMIT`, `PRAGMA user_version = 12`.
- Constantes: `MAX_ACTIVE_CHILDREN = 5`; resultado recortado a `CONTEXT_MESSAGE_MAX_CHARS` (6000, exportarla desde `prompt-builder.ts`).
- Estados (`ChildStatus`): `en_cola | corriendo | esperando | terminada | error | limite | detenida | interrumpida`. Activos = `en_cola | corriendo | esperando`.
- Orden de permisos `plan < auto < bypass`; la hija nunca más permisiva que la principal.
- Texto exacto que se agrega a la tarea de la hija: `Al terminar, cerrá con un resumen de lo que hiciste y lo que quedó pendiente.`
- Mensaje de rechazo misma cuenta: `Es tu misma cuenta: para otro modelo de tu cuenta usá tus propios subagentes.`
- Mensaje de rechazo desde hija: `Las sesiones hijas no pueden abrir hijas.`
- Comandos: `pnpm typecheck`, `pnpm test`, `pnpm build` desde `C:\desarrollo\legion` (PowerShell 5.1, sin `&&`). Tras cambiar código: `graphify update .`.
- Commits como Jorge-Guli, terminando con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Rama `feat/sesiones-hijas`.

## Review Focus

1. El usuario cambia la cuenta de la principal mientras la hija corre → el aviso corre con la cuenta **actual** de la principal (test en Task 3).
2. Borrar la principal con una hija en cola o corriendo → rechazado; con hijas terminadas → las hijas quedan sueltas (test en Task 3).
3. Dos hijas que escriben, lanzadas juntas en el mismo proyecto → la segunda queda `en_cola` hasta que termina la primera; una hija `plan` no espera (test en Task 3).
4. El modelo nombra su propia cuenta con otras mayúsculas (`"CLAUDE"`) → rechazada con el mensaje de misma cuenta (test en Task 4).
5. Un CLI reusa el token después de terminar el turno → 401 (test en Task 4).

---

### Task 1: Tipos, migración v12 y repositorio

**Files:**
- Modify: `packages/shared/src/types.ts`, `packages/shared/src/schemas.ts` (si `ChatSession`/`Message` tienen schema)
- Modify: `packages/core/src/db/database.ts`, `packages/core/src/db/repositories.ts`
- Test: `packages/core/src/__tests__/database.test.ts`

**Interfaces:**
- Produces (shared):
  - `type ChildStatus = 'en_cola' | 'corriendo' | 'esperando' | 'terminada' | 'error' | 'limite' | 'detenida' | 'interrumpida'`
  - `const ACTIVE_CHILD_STATUSES: readonly ChildStatus[]`
  - `type MessageOrigin = 'child_report' | 'parent_task'`
  - `ChatSession` + `parentSessionId: string | null; childTask: string | null; childStatus: ChildStatus | null`
  - `Message` + `origin: MessageOrigin | null`
- Produces (repo):
  - `createSession(input & { parentSessionId?: string | null; childTask?: string | null; childStatus?: ChildStatus | null })`
  - `setChildStatus(id: string, status: ChildStatus): ChatSession | null`
  - `listChildSessions(parentId: string): ChatSession[]` (orden de creación)
  - `createMessage(input & { origin?: MessageOrigin | null })`

- [ ] **Step 1: Tests que fallan** en `database.test.ts`:
  - `migración v12 agrega parent_session_id, child_task, child_status y origin`: abrir una DB en v11 (como hacen los tests de migraciones existentes), `openDatabase`, comprobar `PRAGMA user_version` = 12 y que `PRAGMA table_info` liste las cuatro columnas.
  - `borrar la principal deja la hija suelta`: crear la principal y una hija con `parentSessionId`, `deleteSession(principal)`, y que `getSession(hija).parentSessionId` sea `null`.
  - `origin y estado de hija ida y vuelta`: `createMessage({..., origin: 'child_report'}).origin === 'child_report'`; `setChildStatus(id,'corriendo').childStatus === 'corriendo'`; `listChildSessions(principal)` devuelve solo sus hijas.
- [ ] **Step 2:** `pnpm --filter @legion/core test -- database` → FAIL.
- [ ] **Step 3:** Agregar `addChildSessions(db)` después de `addFavoriteToAgents` en `openDatabase`. Mismo patrón (si `user_version >= 12` sale; `ALTER TABLE … ADD COLUMN` solo si la columna falta). `parent_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL`, `child_task TEXT`, `child_status TEXT`, `chat_messages.origin TEXT`. Mapear en `rowToChatSession`/`rowToMessage` y en `createSession`/`createMessage`. Agregar tipos en shared.
- [ ] **Step 4:** `pnpm --filter @legion/core test -- database` → PASS. `pnpm typecheck` → sin errores (el desktop compila con los campos nuevos).
- [ ] **Step 5:** Commit `Sessions: child session columns and message origin (v12)`.

---

### Task 2: SessionService — resultado del turno, origen, contexto extra y token MCP

**Files:**
- Create: `packages/core/src/services/mcp-tokens.ts`
- Modify: `packages/core/src/adapters/types.ts`, `packages/core/src/services/session-service.ts`, `packages/core/src/services/prompt-builder.ts`
- Test: `packages/core/src/__tests__/sessions.test.ts`

**Interfaces:**
- Produces:
  - `RunRequest.mcp?: { name: 'legion'; url: string; token: string }`
  - `class McpTokens { issue(ctx: { sessionId: string; accountId: string }): string; resolve(token: string): { sessionId: string; accountId: string } | null; revoke(token: string): void }` (token `randomBytes(24).toString('hex')`)
  - `SessionServiceOptions.mcp?: { tokens: McpTokens; url: () => string | null }`
  - `type TurnOutcome = 'terminada' | 'error' | 'limite' | 'detenida' | 'esperando'`
  - evento `'turn:end'` con `{ sessionId: string; outcome: TurnOutcome; text: string; accountId: string; model: string | null }` (`text`: el último texto de la cuenta o el motivo del error)
  - `SessionService.enqueueInternal(sessionId: string, text: string, opts: { origin: MessageOrigin; extraContext?: string }): Promise<{ userMessage: Message; replyMessage: Message }>`
  - `SessionService.isQueuedOrRunning(sessionId: string): boolean`
  - `export const CONTEXT_MESSAGE_MAX_CHARS` en `prompt-builder.ts`

- [ ] **Step 1: Tests que fallan** en `sessions.test.ts` (con `boot` + `MockAdapter`):
  - `turn:end informa el resultado`: un turno OK emite `outcome: 'terminada'` con el texto del mock. Un mock con `rateLimited: true` emite `'limite'`. Con `exitCode: 1, text: ''` emite `'error'`. Con `deniedActions: ['Bash']` en modo `auto` emite `'esperando'`.
  - `una sesión principal recibe mcp y el token muere con el turno`: con `serviceOpts.mcp`, `req.mcp.url` termina en `/mcp`, `tokens.resolve(req.mcp.token)` dentro del handler da `{sessionId, accountId}` y después del turno da `null`.
  - `una sesión hija no recibe mcp`: sesión creada con `parentSessionId` → `req.mcp` es `undefined`.
  - `enqueueInternal guarda el origen y antepone el contexto extra`: el mensaje de usuario tiene `origin: 'parent_task'`, y el prompt del mock empieza con el `extraContext` y termina con el texto.
- [ ] **Step 2:** `pnpm --filter @legion/core test -- sessions` → FAIL.
- [ ] **Step 3: Implementar.**
  - `runTurn(sessionId, text, grant?, opts?: { origin?: MessageOrigin; extraContext?: string })`.
  - Decidir `outcome` en las mismas ramas que ya eligen el `replyMessage`: abortado → `detenida`; `endpointError` o error sin texto → `error`; límite → `limite`; aprobación pendiente no en vivo → `esperando`; si no → `terminada`. Emitirlo en el `finally`, también en `catch` como `error`.
  - El token se emite solo si `opts.mcp` existe, `url()` no es null, la sesión no tiene `parentSessionId` y `account.provider !== 'opencode'`. Se revoca en `finally`.
  - `extraContext` va delante del contexto normal en `buildPrompt`.
  - En `labelOf`, los mensajes `origin === 'child_report'` se etiquetan `Legion` y los `parent_task` `tarea delegada`.
  - `deleteSession` rechaza si alguna hija está activa: `La sesión tiene sesiones hijas trabajando; esperá a que terminen o detenelas.`
- [ ] **Step 4:** `pnpm --filter @legion/core test` → PASS (también los tests existentes).
- [ ] **Step 5:** Commit `Sessions: turn outcome event, internal turns and per-turn MCP token`.

---

### Task 3: ChildSessionService

**Files:**
- Create: `packages/core/src/services/child-sessions.ts`
- Test: `packages/core/src/__tests__/child-sessions.test.ts`

**Interfaces:**
- Consumes: Task 1 repo, Task 2 `enqueueInternal`, `'turn:end'`, `cancelTurn`, `buildSessionContext`.
- Produces:
  - `class ChildSessionService { constructor(repo: LegionRepository, sessions: SessionService); open(input: OpenChildInput): OpenChildResult; list(parentId: string): ChildSummary[]; cancelQueued(childId: string): boolean; recoverOnBoot(): void }`
  - `interface OpenChildInput { parentSessionId: string; account: string; model?: string | null; task: string; title?: string; permissionMode?: PermissionMode }`
  - `interface OpenChildResult { id: string; title: string; account: string; model: string | null; status: ChildStatus; permissionMode: PermissionMode; permissionLowered: boolean }`
  - `interface ChildSummary { id: string; title: string; account: string; model: string | null; status: ChildStatus; result: string | null }` (`result`: último mensaje assistant de la hija, recortado, solo si no está activa)
  - `function clampPermission(requested: PermissionMode | undefined, parent: PermissionMode): { mode: PermissionMode; lowered: boolean }`
  - `function resolveAccount(accounts: AgentProfile[], query: string): AgentProfile` (por id exacto o nombre sin distinguir mayúsculas; si no hay → `No hay una cuenta "<query>". Opciones: …`; si hay varias → `"<query>" coincide con varias cuentas: …`)
  - Errores (throw `Error` con el mensaje): misma cuenta, desde hija (Global Constraints), y `Ya hay 5 sesiones hijas activas en esta sesión.`

- [ ] **Step 1: Tests que fallan** (servicio directo, dos cuentas `mock`: "Antigravity" principal y "Claude" hija):
  - `abre la hija y avisa a la principal al terminar`: `open` devuelve `status` `corriendo`. Al terminar, la principal tiene un mensaje `origin: 'child_report'` cuyo contenido incluye el título, `Claude` y el texto del mock. El primer prompt de la hija contiene el último mensaje de la principal, la tarea y el texto exacto del resumen.
  - `rechaza la misma cuenta, nietas y más de 5 activas` (los tres mensajes exactos).
  - `clampPermission`: `(undefined,'auto')→auto,false`; `('bypass','auto')→auto,true`; `('plan','bypass')→plan,false`.
  - `dos hijas que escriben en el mismo proyecto van de a una; plan no espera`: con mocks que esperan una promesa, la segunda `auto` es `en_cola` mientras corre la primera; una tercera `plan` es `corriendo`.
  - `avisos agrupados`: con la principal ocupada (turno con mock que espera), terminan dos hijas → la principal recibe **un** solo turno `child_report` que menciona ambas.
  - `el aviso usa la cuenta actual de la principal` (Review Focus 1).
  - `esperando no avisa; el turno que lo resuelve sí`: la hija termina con `deniedActions` → `esperando`, sin aviso; después `answerApproval(approve)` → el turno siguiente termina → aviso. Un turno manual posterior no avisa.
  - `permiso en vivo marca esperando`: el mock de la hija llama a `req.onPermissionRequest` → mientras espera, `childStatus === 'esperando'`; al responder con `answerApproval` → `corriendo`; al terminar → aviso.
  - `detener una hija en cola`: `cancelQueued` → `detenida` y aviso.
  - `borrar principal con hija activa falla; con hija terminada la deja suelta` (Review Focus 2).
  - `recoverOnBoot`: hijas `corriendo` → `interrumpida`, y mensaje `system` en la principal `La sesión hija "<título>" se interrumpió al reiniciar Legion.`, sin turno.
- [ ] **Step 2:** `pnpm --filter @legion/core test -- child-sessions` → FAIL.
- [ ] **Step 3: Implementar.**
  - La hija se crea en el workspace de la principal con `accountId`, `model`, `permissionMode` ajustado, `childTask`, `childStatus`. Título por defecto: `` `${cuenta}: ${tarea recortada a 40}` ``.
  - Arranque: `enqueueInternal(child, tarea + '\n\n' + texto del resumen, { origin: 'parent_task', extraContext: buildSessionContext(mensajes de la principal, hasSession: false) })`.
  - Cola de escritura: `Map<workspaceId, Promise<void>>`. Las hijas `plan` no la usan. El lugar se libera cuando termina el turno.
  - Permisos en vivo: escuchar el evento `'ws'` de `SessionService`. Un `message:created` con `approval.live` pendiente en una hija `corriendo` → `esperando`. Un `message:updated` que lo resuelve → `corriendo`.
  - Al recibir `turn:end` de una hija con estado `corriendo` o `esperando`: si el resultado es `esperando`, se guarda así; si no, se guarda ese estado y se encola el aviso.
  - Avisos: `Map<parentId, string[]>` de pendientes y una marca de "aviso encolado". La función encolada vacía la lista al ejecutarse y llama `enqueueInternal(parent, textos.join('\n\n'), { origin: 'child_report' })`.
  - Texto de cada aviso: `` `[Legion] La sesión hija "${título}" (${cuenta} · ${modelo}) ${verbo}.\nResultado:\n${texto recortado}` ``, con verbo `terminó | falló | alcanzó su límite de uso | fue detenida`.
- [ ] **Step 4:** `pnpm --filter @legion/core test` → PASS.
- [ ] **Step 5:** Commit `Sessions: child sessions with write queue and grouped reports`.

---

### Task 4: Servidor MCP `/mcp`, armado en el daemon y reglas

**Files:**
- Create: `packages/core/src/server/mcp-server.ts`, `packages/core/src/services/account-models.ts`
- Modify: `packages/core/src/server/http-server.ts`, `packages/core/src/index.ts`
- Modify: `AGENTS.md` (§3), `docs/arquitectura.md`
- Test: `packages/core/src/__tests__/mcp-server.test.ts`

**Interfaces:**
- Consumes: Task 2 `McpTokens`, Task 3 `ChildSessionService`.
- Produces:
  - `listAccountModels(agent: AgentProfile, deps: { resolveEndpoint: AgentEndpointResolver; freellmapi?: FreeLlmApiService; refresh?: boolean }): Promise<CatalogResult>`. Se extrae de `GET /api/agents/:id/models`, que pasa a usarla.
  - `registerMcpRoute(app: Hono, deps: { tokens: McpTokens; children: ChildSessionService; repo: LegionRepository; listModels: (agent: AgentProfile) => Promise<CatalogResult> }): void`
  - `startLegionCore` devuelve además `children`. `serviceOpts.mcp = { tokens, url: () => apiBaseUrl ? `${apiBaseUrl}/mcp` : null }`, y al arrancar llama a `children.recoverOnBoot()`.
  - `POST /api/sessions/:id/cancel` → `sessions.cancelTurn(id) || children.cancelQueued(id)`.

- [ ] **Step 1: Tests que fallan** (con `boot`; el handler del mock llama a `fetch(req.mcp.url, …)` con el token, igual que lo haría un CLI):
  - `initialize y tools/list`: responde `protocolVersion` igual al pedido, `serverInfo.name === 'legion'` y las 3 herramientas con `inputSchema`.
  - `sin token o con token vencido → 401` (Review Focus 5: guardar el token del turno, terminar el turno y reusarlo).
  - `legion_listar_cuentas excluye la cuenta propia` e incluye `modelos` y `estado`.
  - `legion_abrir_sesion_hija desde el turno crea la hija` y al final la principal recibe el aviso (de punta a punta).
  - `misma cuenta con otras mayúsculas → isError true` con el mensaje exacto (Review Focus 4).
  - `legion_estado_hijas` lista la hija con estado y resultado.
  - `GET /mcp → 405`; notificación sin `id` → 202 sin cuerpo.
- [ ] **Step 2:** `pnpm --filter @legion/core test -- mcp-server` → FAIL.
- [ ] **Step 3: Implementar.** JSON-RPC 2.0 sobre POST, respuesta `application/json`. Los errores de herramienta se devuelven como `{ content: [{ type: 'text', text }], isError: true }`, y un método desconocido como error JSON-RPC `-32601`. El resultado de una herramienta es `{ content: [{ type: 'text', text: JSON.stringify(datos, null, 2) }] }`.
  - Descripción de `legion_listar_cuentas`: debe decir que es para delegar a **otra** cuenta y que para otro modelo de la propia cuenta se usan los subagentes propios.
  - Descripción de `legion_abrir_sesion_hija`: debe aclarar que la hija corre en segundo plano y que Legion avisa cuando termina.
  - `inputSchema` de `legion_abrir_sesion_hija`: `cuenta` (string, requerido), `tarea` (string, requerido), `modelo`, `titulo` (string), `permisos` (`plan|auto|bypass`).
  - Docs: en AGENTS.md §3, reemplazar "no specialists, swarm, delegation or MCP server" por la excepción: solo el servidor MCP `legion` en `/mcp`, con estas tres herramientas, para abrir sesiones hijas con **otra** cuenta. En `docs/arquitectura.md`, una sección "Sesiones hijas" que resuma el flujo y enlace el spec.
- [ ] **Step 4:** `pnpm --filter @legion/core test` → PASS; `pnpm typecheck` → OK.
- [ ] **Step 5:** Commit `MCP: legion server with child session tools`.

---

### Task 5: Adapters — entregar el MCP a cada CLI y aprobar solas las herramientas de Legion

**Files:**
- Modify: `packages/core/src/adapters/claude.ts`, `codex.ts`, `acp-client.ts`, `antigravity.ts`, `qwen.ts`
- Test: `packages/core/src/__tests__/adapters.test.ts`

**Interfaces:**
- Consumes: `RunRequest.mcp` (Task 2).
- Produces:
  - `runAcpTurn` opción `mcpServers?: Array<{ type: 'http'; name: string; url: string; headers: Array<{ name: string; value: string }> }>`. Se usa en `session/new`, `session/load` y `session/resume` (va en `base`).
  - `function isLegionTool(name: string): boolean` en `types.ts` (`/^legion_/` o `/^mcp__legion__/`).

- [ ] **Step 1: Sondeo (sin código de producto, script en una carpeta temporal fuera del repo).** Con el método del spec (un servidor HTTP falso en `127.0.0.1` que responde `initialize` y `tools/list` con `legion_listar_cuentas`, y registra cada pedido), lanzar un turno real que llame a la herramienta en `agy acp` (modo `auto`), Qwen (`auto-edit`, cuenta Gratis) y `codex app-server` (`on-request`). Registrar el pedido de permiso que llega, si llega: `session/request_permission` en ACP o el método de aprobación en Codex, y qué campos traen el nombre de la herramienta. Anotar lo encontrado en el spec, en la tabla de soporte.
- [ ] **Step 2: Tests que fallan:**
  - `Claude agrega --mcp-config con headers y permite mcp__legion`: `buildCommand` con `mcp` → `--mcp-config` contiene `{"mcpServers":{"legion":{"type":"http","url":…,"headers":{"Authorization":"Bearer t"}}}}`, `--allowedTools` incluye `mcp__legion` (junto con `grant` si lo hay), y no aparece `--strict-mcp-config`. Sin `mcp` no aparece nada de esto.
  - `Codex app-server recibe mcp_servers por -c`: los args de lanzamiento incluyen `mcp_servers.legion.url="<url>"` y `mcp_servers.legion.http_headers={Authorization="Bearer t"}`. Si el armado de args está dentro de `runLive`, extraerlo a `buildAppServerArgs(req): string[]` para poder testearlo.
  - `ACP manda mcpServers en session/new y en session/load`: con un CLI ACP falso (como en los tests de ACP existentes), verificar los params recibidos.
  - `ACP aprueba sola una herramienta de Legion y pregunta las demás`: con el payload real del Step 1, `onPermissionRequest` no se llama para `legion_*` y sí para `Bash`.
- [ ] **Step 3: Implementar.** Agy y Qwen pasan `mcpServers` desde `req.mcp`. En `acp-client`, si `isLegionTool` aplicado al campo identificado en el Step 1 da true, se elige la opción de permitir sin llamar a `onPermissionRequest`; si el campo no lo identifica sin ambigüedad, se pregunta como siempre (spec). Codex hace lo mismo en `answer()` para el método que encontró el Step 1. Si en Windows `resolveExecutable('codex')` devuelve un `.cmd` con `shell: true`, las comillas y llaves de `-c` se rompen: resolver el `codex.exe` nativo (como `opencode.exe` en `discovery.ts`) y cubrirlo con un test de `resolveExecutable`.
- [ ] **Step 4:** `pnpm --filter @legion/core test` → PASS.
- [ ] **Step 5:** Commit `Adapters: pass Legion MCP to Claude, Codex, Antigravity and Qwen`.

---

### Task 6: Desktop — hijas en la barra lateral, encabezado de la hija y avisos

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/Sidebar.tsx`, `components/sidebar/SessionRow.tsx`, `components/SessionChat.tsx`

**Interfaces:**
- Consumes: `ChatSession.parentSessionId | childTask | childStatus`, `Message.origin` (Task 1). Sin endpoints nuevos: todo llega por `GET /api/sessions` y `session:updated`.

- [ ] **Step 1: Barra lateral.** En `renderSessions`, las sesiones con `parentSessionId` presente en la lista se dibujan sangradas debajo de su principal y no en el nivel superior. Una hija cuya principal no está en la lista se dibuja como sesión normal. `SessionRow` recibe `childStatus` y muestra una etiqueta corta (`en cola`, `trabajando`, `espera tu respuesta`, `lista`, `error`, `límite`, `detenida`, `interrumpida`). `esperando` usa el mismo indicador que `pending`.
- [ ] **Step 2: Encabezado en la hija.** Si la sesión activa tiene `parentSessionId`, `SessionChat` muestra arriba "Tarea de «<título de la principal>»" (clic → `selectSession(parentId)`) y el `childTask` plegable.
- [ ] **Step 3: En la principal.** Una fila de chips con sus hijas (título · estado; clic abre la hija). Los mensajes `origin === 'child_report'` se muestran como tarjeta "Aviso de Legion" y no como burbuja "Vos".
- [ ] **Step 4:** `pnpm typecheck` → OK; `pnpm build` → OK.
- [ ] **Step 5: Verificación manual** con `LEGION_PORT=4781` y `LEGION_DATA_DIR=<temp>` (AGENTS.md §8). Abrir con `pnpm dev`, simular una hija con la cuenta mock o una real, y ver la sangría, la etiqueta, el encabezado, los chips y la tarjeta.
- [ ] **Step 6:** Commit `Desktop: show child sessions, task header and reports`.

---

### Task 7: Verificación completa con CLIs reales

- [ ] **Step 1:** `pnpm typecheck`, `pnpm test`, `pnpm build` → todo OK.
- [ ] **Step 2: Prueba real** con daemon aislado (`LEGION_PORT=4781`, `LEGION_DATA_DIR=<temp>`):
  - Principal Antigravity → hija con la cuenta Gratis, con una tarea chica de escritura en una carpeta de prueba → aviso y resumen en la principal.
  - Principal Claude → hija con Codex de revisión (`plan`).
  - Pedir a Claude "que Sonnet lo haga en una hija" → si intenta usar la herramienta, la rechaza con el mensaje de misma cuenta.
- [ ] **Step 3:** `graphify update .`
- [ ] **Step 4:** Commit de lo que haya quedado (`graphify-out/`) y resumen de lo probado para el PR.
