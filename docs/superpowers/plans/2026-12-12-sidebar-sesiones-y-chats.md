# Panel izquierdo con sesiones y Chats — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sesiones listadas bajo cada proyecto en el panel izquierdo, y sesiones sin proyecto en un workspace interno "Chats".

**Architecture:** El daemon asegura al arrancar un workspace fijo `legion-chats` en `<dataDir>/chats` y expone todas las sesiones en `GET /api/sessions`. El store del renderer pasa a guardar todas las sesiones; `Sidebar.tsx` dibuja Chats + proyectos plegables con sus sesiones, y `SessionChat.tsx` pierde la fila de pestañas.

**Tech Stack:** TypeScript, node:sqlite, Hono, vitest (core); Electron + React + Zustand + Tailwind + lucide-react (desktop).

**Spec:** `docs/superpowers/specs/2026-12-12-sidebar-sesiones-y-chats-design.md`

## Global Constraints

- Id fijo `legion-chats`, nombre `Chats`, ruta `<dataDir>/chats`, modo `folder`.
- `@legion/shared` exporta `CHATS_WORKSPACE_ID` e `isChatsWorkspace`; sin dependencias de Node/DOM.
- Desktop no importa `@legion/core`; habla solo por HTTP/WS.
- Abrir el panel o listar sesiones **nunca** crea sesiones.
- PowerShell 5.1 sin `&&` para comandos dados al usuario; tests con `pnpm test` (LEGION_FREELLMAPI=0 ya en vitest.config).
- Commits terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Tras cambiar código: `graphify update .`.

## Review Focus

1. `LEGION_DATA_DIR` cambia entre arranques → Chats apunta a la carpeta nueva, sin duplicar el workspace (test en Task 1).
2. Ya existe un proyecto del usuario cuya ruta es `<dataDir>/chats` (UNIQUE en `path`) → el arranque no debe tirar el daemon (test en Task 1).
3. Evento WS de una sesión de otro proyecto (turno termina en segundo plano) → el panel actualiza su indicador sin cambiar el proyecto activo (verificación manual Task 3).
4. Borrar la última sesión de un proyecto → chat en estado vacío con botón para crear, no una sesión fantasma (verificación manual Task 3).
5. Primer arranque sin proyectos del usuario → la app abre en Chats, no en "Agregá una carpeta" (verificación manual Task 3).

---

### Task 1: Workspace Chats y sesiones globales en el daemon

**Files:**
- Modify: `packages/shared/src/index.ts` (o un archivo nuevo `packages/shared/src/chats.ts` exportado desde ahí)
- Modify: `packages/core/src/db/repositories.ts`
- Modify: `packages/core/src/services/session-service.ts`
- Modify: `packages/core/src/index.ts`
- Modify: `packages/core/src/server/http-server.ts`
- Test: `packages/core/src/__tests__/sessions.test.ts`, `packages/core/src/__tests__/server.test.ts`

**Interfaces:**
- Produces (shared): `CHATS_WORKSPACE_ID = 'legion-chats'`, `isChatsWorkspace(ws: { id: string }): boolean`.
- Produces (repo): `setWorkspacePath(id: string, path: string): Workspace | null`; `listAllSessions(): ChatSession[]` ordenado por `updated_at DESC, rowid DESC`.
- Produces (service): `ensureChatsWorkspace(dataDir: string): Workspace`; `listSessions(workspaceId)` ya **no** crea sesión; `listAllSessions(): ChatSession[]`.
- Produces (HTTP): `GET /api/sessions` → `{ sessions: ChatSession[] }`; `DELETE /api/workspaces/legion-chats` → 400 `{ error: 'Chats no se puede borrar' }`.

- [ ] **Step 1: Tests que fallan** en `sessions.test.ts`:
  - `ensureChatsWorkspace crea Chats en <dataDir>/chats`: espera `{ id: 'legion-chats', name: 'Chats', path: resolve(dataDir,'chats'), mode: 'folder' }` y que la carpeta exista.
  - `ensureChatsWorkspace es idempotente y actualiza la ruta`: dos llamadas con el mismo dataDir → `listWorkspaces()` tiene un solo `legion-chats`; llamada con otro dataDir → misma id, ruta nueva.
  - `ensureChatsWorkspace no rompe si un proyecto ya usa esa ruta`: crear un workspace del usuario en `<dataDir>/chats` antes; la llamada no tira y devuelve un workspace con id `legion-chats` cuya ruta es `<dataDir>/chats-legion` (regla: si la ruta está tomada por otro id, usar el sufijo `-legion`).
  - `listSessions no crea sesiones`: workspace nuevo → `listSessions(id)` es `[]`.
  - `listAllSessions devuelve sesiones de todos los proyectos, más reciente primero`.
- [ ] **Step 2:** `pnpm --filter @legion/core test -- sessions` → FAIL (funciones inexistentes / longitud 1).
- [ ] **Step 3:** Implementar lo de Interfaces. `ensureChatsWorkspace` usa `repo.createWorkspace({ id: CHATS_WORKSPACE_ID, ... })` o `setWorkspacePath`. En `startLegionCore` llamarlo justo después de crear `SessionService` (antes de `httpApp.start`). Ruta HTTP de DELETE: chequear `isChatsWorkspace` antes de `repo.deleteWorkspace`.
- [ ] **Step 4: Tests de servidor** en `server.test.ts`:
  - Ajustar el test existente: en vez de esperar la sesión auto‑creada, `POST /api/workspaces/:id/sessions` y usar esa.
  - Nuevo: `GET /api/workspaces` incluye `legion-chats`; `DELETE /api/workspaces/legion-chats` → 400; `GET /api/sessions` devuelve la sesión creada en el proyecto y una creada en Chats.
- [ ] **Step 5:** `pnpm test` → todo PASS; `pnpm typecheck` → sin errores.
- [ ] **Step 6: Commit** `Core: workspace Chats y lista global de sesiones` (shared, core y tests).

### Task 2: Store con todas las sesiones

**Files:**
- Modify: `apps/desktop/src/renderer/src/lib/api.ts`
- Modify: `apps/desktop/src/renderer/src/store/useLegionStore.ts`

**Interfaces:**
- Consumes: `GET /api/sessions`, `CHATS_WORKSPACE_ID`.
- Produces (api): `getAllSessions(): Promise<ChatSession[]>`.
- Produces (store):
  - `sessions: ChatSession[]` = todas las sesiones.
  - `selectSession(sessionId: string): Promise<void>` — si la sesión es de otro workspace, fija `activeWorkspaceId` a ese workspace y la sesión como activa; carga mensajes.
  - `createSession(workspaceId?: string): Promise<void>` — por defecto el activo; hereda cuenta/modelo/permisos de la sesión activa; deja activos ese workspace y la sesión nueva.
  - `expandedWorkspaces: Record<string, boolean>` y `toggleWorkspaceExpanded(id: string): void`; `selectWorkspace` y `selectSession` expanden su workspace.
  - `selectActiveSession(state)` sin cambios de firma (sigue filtrando por `activeWorkspaceId`).

- [ ] **Step 1:** `api.getAllSessions` contra `/api/sessions`.
- [ ] **Step 2:** `init` carga `getAllSessions()` junto a workspaces/agents; proyecto inicial = el activo previo si existe, si no el primer workspace del usuario **que no sea Chats**, y si no hay ninguno, `CHATS_WORKSPACE_ID`.
- [ ] **Step 3:** `selectWorkspace` ya no vacía `sessions` ni llama `getSessions`; solo cambia el activo y carga mensajes de su sesión activa (o `[]`).
- [ ] **Step 4:** Handlers WS y `updateSession`/`deleteSession`: hacer upsert/remove en `sessions` sin filtrar por `activeWorkspaceId`. Al recibir `workspace` borrado, quitar sus sesiones.
- [ ] **Step 5:** `deleteSession` de la activa: elegir la sesión más reciente del mismo workspace; si no queda, `messages: []`.
- [ ] **Step 6:** `pnpm typecheck` → sin errores (SessionChat todavía compila con `sessions` filtrado por el workspace activo: agregar el filtro ahí si hace falta).
- [ ] **Step 7: Commit** `Desktop: el store guarda las sesiones de todos los proyectos`.

### Task 3: Panel izquierdo con Chats y sesiones; chat sin pestañas

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/Sidebar.tsx` (extraer `SidebarSessionRow` y `SidebarWorkspace` a `components/sidebar/` si pasa de ~250 líneas)
- Modify: `apps/desktop/src/renderer/src/components/SessionChat.tsx`
- Modify: `apps/desktop/src/renderer/src/App.tsx` (si muestra el estado "sin proyectos")

**Interfaces:**
- Consumes: todo lo producido en Task 2; `isChatsWorkspace`; `busy` (sessionId → workspaceId).

- [ ] **Step 1: Sidebar** según el boceto del spec:
  - Botón `＋ Nueva sesión` bajo el encabezado → `createSession(CHATS_WORKSPACE_ID)`.
  - Sección `CHATS`: sesiones de `legion-chats`, sin plegado, sin badge.
  - Sección `PROYECTOS` con los botones actuales (ruta manual, `+ Agregar proyecto`) y cada workspace del usuario: chevron ▸/▾ (`toggleWorkspaceExpanded`), nombre con `title={ws.path}`, badge Git/Carpeta, `＋` (`createSession(ws.id)`), girando si está plegado y alguna sesión trabaja.
  - Fila de sesión: título truncado, `Loader2` si `busy[s.id]`, punto ámbar si es la sesión activa y `countPendingApprovals(messages) > 0`; clic → `selectSession`; doble clic → `window.prompt` y `updateSession(id,{title})`; ✕ al hover (oculto si busy) → `window.confirm('¿Borrar la sesión "<título>" y sus mensajes?')` y `deleteSession`. Fila activa resaltada como hoy la pestaña.
  - Orden por `updatedAt` descendente en cada grupo.
- [ ] **Step 2: SessionChat**: quitar el bloque `{/* Sesiones */}` completo; en el encabezado mostrar `Chats` o el nombre del proyecto y, al lado, el título de la sesión activa. Sin sesión activa: mensaje `Este proyecto no tiene sesiones` y botón `Nueva sesión` → `createSession()`.
- [ ] **Step 3:** `pnpm typecheck` y `pnpm build` → sin errores.
- [ ] **Step 4: Verificación en la app de prueba** (nunca el daemon real): `LEGION_PORT=4781 LEGION_DATA_DIR=<scratchpad>/ui-data LEGION_FREELLMAPI=0 pnpm dev`. Comprobar:
  - Arranque sin proyectos → abre en Chats.
  - `＋ Nueva sesión` crea en Chats sin pedir carpeta; mandar un mensaje con una cuenta disponible responde (cwd `<dataDir>/chats`).
  - Proyecto plegado/desplegado, `＋` por proyecto, renombrar, borrar la última sesión → estado vacío.
  - Sesión trabajando en un proyecto mientras se mira otro → el girando aparece en la fila (y en el proyecto plegado) y el proyecto activo no cambia.
  - Al terminar: matar por PID/puerto solo los procesos de la prueba (`taskkill /T /F`).
- [ ] **Step 5: Commit** `Desktop: sesiones en el panel izquierdo y Chats sin proyecto`.

### Task 4: Docs y mapa

**Files:**
- Modify: `docs/arquitectura.md` (sección Interfaz: panel con Chats y sesiones; workspace `legion-chats`; `GET /api/sessions`)
- Modify: `README.md` (si describe las pestañas de sesión)
- Modify: `AGENTS.md` §3 (una línea: Chats es el workspace `legion-chats` en `<dataDir>/chats`; listar sesiones no las crea)

- [ ] **Step 1:** Editar docs.
- [ ] **Step 2:** `graphify update .`
- [ ] **Step 3:** `pnpm typecheck`, `pnpm test`, `pnpm build` → todo OK.
- [ ] **Step 4: Commit** `Docs: panel de sesiones y Chats` (incluye `graphify-out`).
