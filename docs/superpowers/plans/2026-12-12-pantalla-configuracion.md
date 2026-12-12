# Pantalla de Configuración y selector de cuenta — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Separar la pantalla de trabajo (proyectos, sesiones, chat) de una pantalla de Configuración que escale a más de 100 cuentas, y cambiar el `<select>` de cuenta del chat por un selector con búsqueda, favoritas y recientes.

**Architecture:** Una sola ventana. El store de Zustand gana `view: 'work' | 'settings'` y `App.tsx` elige qué mostrar. La lógica pura (agrupar, ordenar, filtrar cuentas, "alimenta a Gratis") vive en `@legion/shared` y se testea con vitest desde el core. Las favoritas son una columna nueva en `agents` (migración v11).

**Tech Stack:** Electron + electron-vite, React, Zustand, Tailwind, lucide-react; core en Node con `node:sqlite`, Hono y vitest. Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-12-pantalla-configuracion-design.md`

## Global Constraints

- Sin dependencias nuevas de UI (nada de librerías de componentes ni router): React, Zustand, Tailwind y lucide-react.
- `@legion/shared` sin `node:*`, Electron ni DOM.
- El renderer habla con el daemon solo por HTTP/WS; nunca importa `@legion/core`.
- Migración v11 dentro de `BEGIN IMMEDIATE`/`COMMIT` y con `PRAGMA user_version = 11`.
- Las respuestas nunca exponen la clave: solo `hasApiKey`.
- Ninguna cuenta real del usuario se oculta del selector; solo `isVisibleAgent` (la cuenta mock) filtra.
- PowerShell 5.1 para comandos: sin `&&`.
- Probar la app con `LEGION_PORT=4781` y `LEGION_DATA_DIR` temporal; nunca contra el daemon real (4780, `%APPDATA%\Legion`).
- Tests con `LEGION_FREELLMAPI=0` (ya lo fija `vitest.config.ts`).
- Textos de la UI en castellano rioplatense, como el resto de la app.

## Review Focus

1. **Búsqueda sin resultados o con mayúsculas/acentos:** "OPENROUTER" u "openrouter" encuentra "OpenRouter"; sin coincidencias, el selector muestra "Ninguna cuenta coincide" y Enter no hace nada. Test en Task 1 (`filterAccounts`).
2. **Sesión sin cuenta elegida (`accountId: null`) o con una cuenta borrada:** el selector muestra "Elegí una cuenta…" y no se rompe. Lo cubre Task 4 (verificación manual) y `orderPickerAccounts` en Task 1 ignora ids recientes que ya no existen.
3. **Favoritas que también son recientes:** aparecen una sola vez (en Favoritas). Test en Task 1.
4. **Volver de Configuración con una sesión trabajando:** el chat sigue al día y el turno no se cortó. Verificación en Task 7.
5. **`Esc` con un modal abierto en Configuración:** cierra solo el modal, no la pantalla. Lo cubre Task 3 (modales con `preventDefault`) y la verificación de Task 7.

---

### Task 1: Lógica de cuentas en `@legion/shared`

**Files:**
- Create: `packages/shared/src/accounts.ts`
- Modify: `packages/shared/src/index.ts` (exportar `./accounts.js`)
- Modify: `packages/core/src/services/freellmapi-service.ts` (importar `PLATFORM_BY_PRESET`, `CUSTOM_PRESETS`, `isFreeLlmApiAccount` de `@legion/shared` y borrar sus copias; seguir re-exportando `isFreeLlmApiAccount` para `index.ts` y `http-server.ts`)
- Test: `packages/core/src/__tests__/accounts.test.ts`

**Interfaces:**
- Produces (todo exportado desde `@legion/shared`):
  - `PLATFORM_BY_PRESET: Partial<Record<EndpointPreset, string>>` (los mismos 9 valores de hoy)
  - `CUSTOM_PRESETS: EndpointPreset[]` (`['ollama', 'custom']`)
  - `isFreeLlmApiAccount(agent: Pick<AgentProfile, 'endpointPreset'>): boolean`
  - `feedsFreeLlmApi(agent: Pick<AgentProfile, 'endpointPreset' | 'hasApiKey' | 'baseUrl'>): boolean`
  - `type AccountGroup = 'cli' | 'free' | 'api' | 'custom'`
  - `ACCOUNT_GROUP_LABEL: Record<AccountGroup, string>` (`'CLI'`, `'Gratis'`, `'Agregadores y APIs'`, `'Custom'`)
  - `accountGroup(agent: Pick<AgentProfile, 'provider' | 'endpointPreset'>): AccountGroup`
  - `filterAccounts<T extends AgentProfile>(accounts: T[], query: string): T[]`
  - `orderPickerAccounts(accounts: AgentProfile[], recentIds: string[]): { favorites: AgentProfile[]; recent: AgentProfile[]; groups: Array<{ group: AccountGroup; accounts: AgentProfile[] }> }`

Reglas:
- `accountGroup`: `isFreeLlmApiAccount` → `'free'`; `endpointPreset === 'custom'` → `'custom'`; cualquier otro `endpointPreset` → `'api'`; sin preset → `'cli'`.
- `feedsFreeLlmApi`: falso para la cuenta Gratis; verdadero si el preset está en `PLATFORM_BY_PRESET` y `hasApiKey`, o si está en `CUSTOM_PRESETS` y tiene `baseUrl`. Misma regla que `buildConfig`.
- `filterAccounts`: query vacía o solo espacios → todas. Si no, compara sin mayúsculas ni acentos (`normalize('NFD')` + quitar diacríticos) contra `name`, `provider`, `endpointPreset` y `ACCOUNT_GROUP_LABEL[accountGroup(a)]`.
- `orderPickerAccounts`: `favorites` = `favorite === true`, por nombre (`localeCompare` con `'es'`). `recent` = los ids de `recentIds` en ese orden que existan, no sean favoritas, sin repetir, hasta 5. `groups` = el resto (ni favoritas ni recientes), en el orden `cli`, `free`, `api`, `custom`, cada uno por nombre, omitiendo grupos vacíos.

- [ ] **Step 1: Write the failing tests** en `accounts.test.ts`, con un helper `acc(partial)` que arma un `AgentProfile` completo (`favorite: false` por defecto):
  - `feedsFreeLlmApi`: openrouter con clave → true; openrouter sin clave → false; deepseek con clave → false; custom con baseUrl → true; ollama sin baseUrl → false; freellmapi → false.
  - `accountGroup`: claude → `'cli'`; freellmapi → `'free'`; groq → `'api'`; custom → `'custom'`.
  - `filterAccounts`: `'OPENROUTER'` y `'router'` encuentran "OpenRouter"; `'  '` devuelve todas; `'gratis'` encuentra la cuenta freellmapi aunque se llame "Gratis (FreeLLMAPI)"; `'zzz'` → `[]`; "Méndez" se encuentra con `'mendez'`.
  - `orderPickerAccounts`: con Claude (favorita), Codex (favorita), OpenRouter, Groq, Gratis y `recentIds = ['codex-id', 'groq-id', 'borrada', 'groq-id']` → `favorites` = [Claude, Codex]; `recent` = [Groq]; `groups` = [{free: [Gratis]}, {api: [OpenRouter]}] (sin grupo `cli` vacío ni `custom`).

- [ ] **Step 2: Run** `pnpm --filter @legion/shared build; pnpm --filter @legion/core exec vitest run src/__tests__/accounts.test.ts` — Expected: FAIL (no existe `accounts`).

- [ ] **Step 3: Implement**
  - `packages/shared/src/accounts.ts` con las interfaces de arriba, exportado en `index.ts`.
  - `favorite: boolean` en `AgentProfile` (`packages/shared/src/types.ts`); `rowToAgent` en `repositories.ts` devuelve `favorite: false` provisorio hasta Task 2, para que esta task compile sola.
  - En `freellmapi-service.ts`, las constantes y la función locales pasan a imports de `@legion/shared`, con `export { isFreeLlmApiAccount } from '@legion/shared';` para no tocar a quienes la importan.

- [ ] **Step 4: Run** `pnpm --filter @legion/shared build; pnpm --filter @legion/core exec vitest run src/__tests__/accounts.test.ts src/__tests__/freellmapi.test.ts` — Expected: PASS. Luego `pnpm typecheck` — Expected: sin errores.

- [ ] **Step 5: Commit** `git add packages/shared/src packages/core/src/services/freellmapi-service.ts packages/core/src/db/repositories.ts packages/core/src/__tests__/accounts.test.ts` — mensaje: "Lógica de cuentas compartida: grupos, búsqueda, orden del selector y quién alimenta a Gratis".

---

### Task 2: Favoritas en la base (migración v11) y en la API

**Files:**
- Modify: `packages/core/src/db/database.ts` (nueva función `addFavoriteToAgents(db)`, llamada después de `moveEndpointAccountsToQwen(db)`)
- Modify: `packages/core/src/db/repositories.ts` (`rowToAgent` lee `favorite`; `updateAgent` acepta `favorite`)
- Modify: `packages/shared/src/schemas.ts` (`UpdateAgentSchema.favorite: z.boolean().optional()`)
- Test: `packages/core/src/__tests__/database.test.ts`, `packages/core/src/__tests__/server.test.ts`

**Interfaces:**
- Consumes: `AgentProfile.favorite: boolean` (Task 1).
- Produces: `PATCH /api/agents/:id` con `{ favorite: boolean }` devuelve `{ agent }` con el valor nuevo y emite `agent:status` por WS. `repo.updateAgent(id, { favorite })`.

Migración v11 (`addFavoriteToAgents`): si `user_version >= 11` sale. Dentro de `BEGIN IMMEDIATE`: `ALTER TABLE agents ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0` (solo si la columna no existe, chequeando `PRAGMA table_info(agents)`, porque `CREATE TABLE IF NOT EXISTS` de una base nueva también debe tenerla: agregar `favorite INTEGER NOT NULL DEFAULT 0` al `CREATE TABLE` de `agents`); `UPDATE agents SET favorite = 1 WHERE provider IN ('claude','codex','antigravity') OR endpoint_preset = 'freellmapi'`; `PRAGMA user_version = 11`; `COMMIT`; `ROLLBACK` y relanzar ante error.

- [ ] **Step 1: Write the failing tests**
  - `database.test.ts` › `'v11: agrega favoritas y marca las cuentas de CLI y la Gratis'`: base en archivo; crear Claude, Codex, Antigravity, opencode, una qwen con `endpointPreset: 'openrouter'` y una con `endpointPreset: 'freellmapi'`; `PRAGMA user_version = 10`; cerrar y reabrir. Esperar `favorite === true` en Claude, Codex, Antigravity y Gratis; `false` en opencode y OpenRouter; `user_version === 11`. Además: una cuenta creada después de abrir arranca con `favorite === false`, y `updateAgent(id, { favorite: true })` la deja en `true`.
  - Actualizar las dos aserciones existentes de `user_version` `toBe(10)` a `toBe(11)`.
  - `server.test.ts` › `'PATCH favorite marca y desmarca, también en la cuenta Gratis'`: `PATCH` con `{ favorite: true }` sobre una cuenta normal → 200 y `agent.favorite === true`; sobre la cuenta Gratis → 200 (no es una edición protegida).

- [ ] **Step 2: Run** `pnpm --filter @legion/shared build; pnpm --filter @legion/core exec vitest run src/__tests__/database.test.ts src/__tests__/server.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** la migración, el `CREATE TABLE`, `rowToAgent` (`favorite: Number(row.favorite ?? 0) === 1`), `updateAgent` (`favorite = ?` con `1`/`0`) y el schema. El guard de la cuenta Gratis en `http-server.ts` no cambia.

- [ ] **Step 4: Run** `pnpm test` y `pnpm typecheck` — Expected: todo PASS.

- [ ] **Step 5: Commit** — "Favoritas de cuentas: migración v11 y PATCH favorite".

---

### Task 3: Estado de navegación en el store y `Esc` de los modales

**Files:**
- Modify: `apps/desktop/src/renderer/src/store/useLegionStore.ts`
- Modify: `apps/desktop/src/renderer/src/components/AddAgentModal.tsx`, `FreeLlmApiModal.tsx` (en su handler de `Escape`, llamar `e.preventDefault()` antes de `onClose()`)

**Interfaces:**
- Produces (en el store):
  - `type SettingsSection = 'accounts' | 'freellmapi' | 'skills'` (exportado)
  - `view: 'work' | 'settings'` (inicial `'work'`)
  - `settingsSection: SettingsSection` (inicial `'accounts'`)
  - `openSettings: (section?: SettingsSection) => void` → `view = 'settings'` y, si viene, la sección
  - `closeSettings: () => void` → `view = 'work'` (no toca proyecto ni sesión activos)
  - `toggleFavorite: (id: string) => Promise<void>` → `PATCH /api/agents/:id { favorite: !actual }` y actualiza `agents` con la respuesta (mismo patrón que `updateAgent`)

- [ ] **Step 1: Implement** lo de arriba. No hay tests de renderer en el repo: la verificación es de tipos.
- [ ] **Step 2: Run** `pnpm typecheck` — Expected: sin errores.
- [ ] **Step 3: Commit** — "Store: vista de trabajo o Configuración y favoritas".

---

### Task 4: Selector de cuenta con búsqueda en el chat

**Files:**
- Create: `apps/desktop/src/renderer/src/components/AccountPicker.tsx`
- Modify: `apps/desktop/src/renderer/src/components/SessionChat.tsx` (reemplazar el `<select id="session-account">` y su `<label>` por `<AccountPicker>`)

**Interfaces:**
- Consumes: `filterAccounts`, `orderPickerAccounts`, `accountGroup`, `ACCOUNT_GROUP_LABEL` (Task 1); `toggleFavorite` (Task 3); `isVisibleAgent` (`lib/features.ts`).
- Produces: `AccountPicker({ value, accounts, recentIds, onChange }: { value: string | null; accounts: AgentProfile[]; recentIds: string[]; onChange: (id: string) => void })`.

Comportamiento (del spec):
- Botón: nombre de la cuenta actual + su tipo (el `accountKind` que ya usa `SessionChat`) + punto de estado con los colores de hoy; sin cuenta, "Elegí una cuenta…".
- Al abrir: foco en el buscador. Sin búsqueda, secciones "Favoritas", "Recientes" y los grupos de `orderPickerAccounts`, con sus títulos. Con búsqueda: una lista plana de `filterAccounts` (orden por nombre), o "Ninguna cuenta coincide".
- `rate_limited` muestra "· sin cuota" como hoy; `error` se ve y se puede elegir.
- ↑/↓ mueven el resaltado por las filas visibles, Enter elige la resaltada, Esc cierra (con `preventDefault`), clic afuera cierra.
- ★ en cada fila llama `toggleFavorite(id)` sin cerrar (`stopPropagation`).
- `recentIds` en `SessionChat`: `sessions` del store ordenadas por `updatedAt` descendente → `accountId` no nulos.
- `onChange(id)` hace lo mismo que el `onChange` del `<select>` actual: `updateSession(activeSession.id, { accountId: id })`.

- [ ] **Step 1: Implement** el componente y el reemplazo.
- [ ] **Step 2: Run** `pnpm typecheck; pnpm --filter @legion/desktop build` — Expected: sin errores.
- [ ] **Step 3: Commit** — "Chat: selector de cuenta con búsqueda, favoritas y recientes".

---

### Task 5: Pantalla de Configuración (marco, FreeLLMAPI y Skills) y panel izquierdo de trabajo

**Files:**
- Create: `apps/desktop/src/renderer/src/components/settings/SettingsView.tsx` (encabezado con "← Volver", título, indicador de sesiones trabajando; menú lateral Cuentas / FreeLLMAPI / Skills; `Esc` cierra si `!e.defaultPrevented`)
- Create: `apps/desktop/src/renderer/src/components/settings/FreeLlmApiPanel.tsx` (el cuerpo de `FreeLlmApiModal` sin el marco de modal; carga al montarse)
- Create: `apps/desktop/src/renderer/src/components/settings/SkillsPanel.tsx` (lo de "Skills del proyecto" de `Sidebar.tsx`, con `reloadSkills`, para `activeWorkspaceId`; si es null, "Elegí un proyecto para ver sus skills")
- Modify: `apps/desktop/src/renderer/src/components/Sidebar.tsx` (queda: encabezado LEGION con botón ⚙ "Configuración" → `openSettings()`, y Proyectos con sus sesiones; se van Cuentas, chips de CLIs, Skills y sus props `onOpenAddAgent`/`onOpenEditAgent`/`onOpenFreeModels`)
- Modify: `apps/desktop/src/renderer/src/App.tsx` (`view === 'settings'` → `<SettingsView>` ocupando todo debajo de la barra de error; si no, `Sidebar` + `SessionChat`; `onOpenFreeModels` del chat → `openSettings('freellmapi')`; `AddAgentModal` sigue montado en `App` y se abre desde Configuración)
- Delete: `apps/desktop/src/renderer/src/components/FreeLlmApiModal.tsx` (reemplazado por el panel)

**Interfaces:**
- Consumes: `view`, `settingsSection`, `openSettings`, `closeSettings` (Task 3); `busy` del store para el indicador ("N sesión(es) trabajando", oculto si 0).
- Produces: `SettingsView({ onOpenAddAgent, onOpenEditAgent }: { onOpenAddAgent: () => void; onOpenEditAgent: (a: AgentProfile) => void })`; la sección Cuentas renderiza `<AccountsPanel>` de Task 6 (en esta task, un placeholder "Cuentas" que Task 6 reemplaza).

- [ ] **Step 1: Implement** lo de arriba.
- [ ] **Step 2: Run** `pnpm typecheck; pnpm --filter @legion/desktop build` — Expected: sin errores; `grep -r FreeLlmApiModal apps/desktop/src` sin resultados.
- [ ] **Step 3: Commit** — "Pantalla de Configuración: marco, FreeLLMAPI y Skills; el panel izquierdo queda para trabajar".

---

### Task 6: Configuración → Cuentas (tabla, filtros, detalle, CLIs)

**Files:**
- Create: `apps/desktop/src/renderer/src/components/settings/AccountsPanel.tsx`
- Modify: `apps/desktop/src/renderer/src/components/settings/SettingsView.tsx` (usar `AccountsPanel` en la sección `accounts`)

**Interfaces:**
- Consumes: `filterAccounts`, `accountGroup`, `ACCOUNT_GROUP_LABEL`, `feedsFreeLlmApi`, `isFreeLlmApiAccount` (Task 1); `toggleFavorite` (Task 3); del store `agents`, `clis`, `refreshCliModels`, `deleteAgent`; `AccountInfoBlock` existente; `isVisibleAgent`.
- Produces: `AccountsPanel({ onOpenAddAgent, onOpenEditAgent })` con las mismas props que `SettingsView`.

Contenido (del spec):
- Arriba: chips de CLIs detectados (copiados de `Sidebar.tsx`, mismo `title`) y botón "Actualizar modelos" (`refreshCliModels`, global).
- Barra: buscador (`filterAccounts`), filtro Tipo (Todos / CLI / Gratis / Agregadores y APIs / Custom por `accountGroup`), filtro Estado (Todos / ready / working / rate_limited / error con las etiquetas de `STATUS_LABEL` de hoy), conmutador "Solo favoritas", botón "+ Agregar cuenta".
- Tabla: ★ (clic → `toggleFavorite`), Nombre, Tipo, Estado (punto + etiqueta), Alimenta a Gratis ("sí" o vacío, `feedsFreeLlmApi`), Modelo por defecto, acciones Editar (`onOpenEditAgent`) y Eliminar. Eliminar y renombrar siguen las reglas de hoy (la cuenta Gratis muestra el aviso "Viene con Legion: no se puede borrar ni renombrar" y su lápiz lleva a la sección FreeLLMAPI). Orden por grupo y nombre.
- Contador "N de M cuentas" según filtros. Sin resultados: "Ninguna cuenta coincide con los filtros".
- Fila seleccionada → detalle debajo de la tabla con `AccountInfoBlock` y, si hay, `configDir`, `baseUrl` y `lastError`.

- [ ] **Step 1: Implement** lo de arriba.
- [ ] **Step 2: Run** `pnpm typecheck; pnpm --filter @legion/desktop build` — Expected: sin errores.
- [ ] **Step 3: Commit** — "Configuración: tabla de cuentas con búsqueda, filtros y detalle".

---

### Task 7: Verificación con la app real y documentación

**Files:**
- Create (scratchpad, no en el repo): script que crea 120 cuentas de prueba por `POST /api/agents` contra `http://127.0.0.1:4781` (mezcla de presets, algunas con `favorite`, una en error con `PATCH status`). Claves falsas, nunca reales.
- Modify: `docs/arquitectura.md` (la UI: pantalla de trabajo y Configuración; favoritas y v11) y `README.md` si describe el panel de cuentas.

- [ ] **Step 1: Run** `pnpm typecheck; pnpm test; pnpm build` — Expected: todo PASS.
- [ ] **Step 2: Levantar** la app de desarrollo con `LEGION_PORT=4781` y `LEGION_DATA_DIR` en el scratchpad; correr el script de 120 cuentas.
- [ ] **Step 3: Verificar** en la app (capturas):
  - panel izquierdo solo con proyectos y sesiones; ⚙ abre Configuración en Cuentas;
  - tabla con 120 filas, buscador, filtros, "Solo favoritas", contador y detalle;
  - ★ en la tabla se refleja en el selector del chat y viceversa;
  - selector del chat: favoritas arriba, recientes, grupos, búsqueda "router", teclado ↑/↓/Enter/Esc, "Ninguna cuenta coincide";
  - con un turno corriendo (cuenta mock o Qwen contra Ollama local), ir a Configuración ve el indicador; volver muestra el chat al día y la misma sesión;
  - en Configuración con `AddAgentModal` abierto, `Esc` cierra solo el modal;
  - "Modelos gratis" del chat abre Configuración → FreeLLMAPI.
- [ ] **Step 4: Actualizar** la documentación y correr `graphify update .`.
- [ ] **Step 5: Commit** — "Docs: pantalla de Configuración y selector de cuentas".
