# Pantalla de Configuración y selector de cuenta con búsqueda

Fecha: 2026-12-12. Etapa 1 de 2 (la etapa 2, alta de cuentas desde el catálogo de FreeLLMAPI, va en su propio diseño).

## Por qué

Hoy el panel izquierdo mezcla trabajo y configuración: CLIs detectados, Proyectos, Skills del proyecto y la lista de Cuentas, donde cada cuenta ocupa 2–3 renglones con editar/borrar y su ruta o URL. Con FreeLLMAPI conviene cargar muchas claves (decenas, más de 100), y esa lista se vuelve inmanejable. El selector de cuenta del chat es un `<select>` simple, que con 100 cuentas tampoco sirve.

El usuario trabaja a diario con Claude, Codex y Antigravity, a veces con la cuenta Gratis (`auto`, FreeLLMAPI elige el modelo), y de vez en cuando quiere elegir a mano un agregador (OpenRouter u otro) para experimentar.

## Objetivos

- La pantalla principal es solo para trabajar: proyectos, sesiones y chat.
- Una pantalla de Configuración dedicada, que escale a más de 100 cuentas.
- Elegir cuenta en el chat es rápido para las 3–4 de siempre y posible para cualquiera de las 100, con búsqueda.

## No objetivos

- Alta de cuentas desde el catálogo de FreeLLMAPI y marca de modelos gratis en cuentas directas (etapa 2).
- Cambiar el modelo de datos de sesiones o el flujo de turnos.
- Rediseñar el chat (`SessionChat`) más allá del selector de cuenta.

## Anti-objetivos

- Ocultar cuentas del selector del chat. Toda cuenta se puede elegir, aunque sea un agregador que normalmente solo alimenta a Gratis.
- Que configurar corte o tape una sesión que está trabajando sin que se note.
- Sumar dependencias de UI (librerías de componentes, router). La app usa React, Zustand, Tailwind y lucide-react, y así sigue.

## Restricciones

- Reglas de `AGENTS.md`: el renderer habla con el daemon solo por HTTP/WS; migraciones dentro de `BEGIN IMMEDIATE`/`COMMIT` subiendo `user_version`; `@legion/shared` sin dependencias de Node/DOM; las claves nunca salen en respuestas (`hasApiKey`).
- Probar con `LEGION_PORT=4781` y `LEGION_DATA_DIR` temporal, nunca contra el daemon real.

## Enfoques considerados

- **A. Configuración como otra vista de la misma ventana (elegido).** Un botón ⚙ cambia toda la ventana a Configuración; "← Volver" regresa a la sesión donde estaba. Lo más simple: mismo estado (Zustand), sin IPC nuevo, y la tabla tiene toda la pantalla. Contra: mientras configurás no ves el chat.
- **B. Ventana aparte de Electron.** Chat y configuración lado a lado, pero dos renderers que sincronizar, más trabajo en main/preload y dos ventanas. No compensa para algo de uso ocasional.
- **C. Cajón lateral grande sobre el trabajo.** El chat queda detrás, pero una tabla de 100+ cuentas con filtros queda apretada: es el modal de hoy, más grande.

El usuario eligió A, con la idea de probarla y repensar si no alcanza.

## Diseño

### Navegación

- Estado nuevo en el store: `view: 'work' | 'settings'` y la sección activa de Configuración (`'accounts' | 'freellmapi' | 'skills'`).
- En la pantalla de trabajo, un botón ⚙ "Configuración" arriba (en el encabezado del panel izquierdo, junto a LEGION) abre Configuración en la sección Cuentas.
- En Configuración, "← Volver" (y `Esc` cuando no hay un modal abierto) vuelve a trabajo con el mismo proyecto y la misma sesión seleccionados. Cambiar de vista no desmonta datos del store ni corta turnos.
- Si alguna sesión está trabajando mientras estás en Configuración, el encabezado de Configuración lo muestra (por ejemplo "1 sesión trabajando"), y al volver se ve el chat al día.

```
┌ LEGION ⚙ ─────┬──────────────────────────────────────────┐
│ Proyectos   + │  [Cuenta ▾ buscar…]  [Modelo ▾]  [Modo ▾] │
│ ▸ Legion   ●  │                                          │
│   sesión 1    │  chat                                    │
│   sesión 2    │                                          │
│ ▸ Otro        │                                          │
└───────────────┴──────────────────────────────────────────┘

┌ ← Volver   Configuración            1 sesión trabajando ┐
│ Cuentas      │ [buscar…] [Tipo ▾] [Estado ▾] [★] [+ Agregar]│
│ FreeLLMAPI   │ ★ Nombre        Tipo        Estado  Gratis │
│ Skills       │ ★ Claude perso  Claude Code ●              │
│              │   OpenRouter 1  OpenRouter  ●       sí     │
│              │   …                                        │
└──────────────┴────────────────────────────────────────────┘
```

### Pantalla de trabajo

- El panel izquierdo queda con Proyectos y sus sesiones, como hoy.
- Salen de ahí: la lista de Cuentas, los chips de CLIs detectados y "Skills del proyecto". Van a Configuración.
- El botón "Modelos gratis" del chat sigue abriendo la configuración de la cuenta Gratis: ahora lleva a Configuración → FreeLLMAPI.

### Selector de cuenta del chat

Reemplaza el `<select>` de cuenta en `SessionChat`. Es un desplegable propio, sin dependencias:

- Botón con el nombre de la cuenta actual y su tipo. Al abrir, foco en un campo de búsqueda.
- La búsqueda filtra por nombre, tipo/proveedor y preset (por ejemplo "router" encuentra OpenRouter).
- Orden de la lista sin búsqueda:
  1. **Favoritas** (las marcadas con ★).
  2. **Recientes:** cuentas usadas en las sesiones más recientes, hasta 5, sin repetir favoritas.
  3. El resto, agrupado: **CLI** (Claude Code, Codex, Antigravity), **Gratis** (FreeLLMAPI), **Agregadores y APIs**, **Custom**. Dentro de cada grupo, por nombre.
- Cada fila muestra el nombre, el tipo y un punto de estado (`AgentStatus`: ready, working, rate_limited, error; los mismos colores de hoy). Las cuentas con error se ven y se pueden elegir, con su estado visible.
- Teclado: ↑/↓ para moverse, Enter elige, Esc cierra. Una ★ en la fila marca o desmarca favorita sin cerrar.
- Elegir una cuenta hace lo mismo que hoy el `<select>` (cambia la cuenta de la sesión y su modelo por defecto).

### Configuración → Cuentas

- Tabla de cuentas con:
  - columnas: ★ favorita, Nombre, Tipo (proveedor/preset), Estado, "Alimenta a Gratis" (ver más abajo), modelo por defecto;
  - buscador por nombre/tipo, filtros por Tipo (CLI / Gratis / Agregador o API / Custom), Estado y "solo favoritas";
  - acciones por fila: Editar (abre el `AddAgentModal` actual en modo edición), Eliminar (con la confirmación y las reglas actuales: la cuenta Gratis no se borra ni se renombra, una cuenta con sesión trabajando sigue las reglas de hoy);
  - botón "+ Agregar cuenta" que abre el `AddAgentModal` actual.
- Al seleccionar una fila se ve su detalle (lo que hoy muestra `AccountInfoBlock`: ruta, URL, uso, último error) en un panel a la derecha o debajo de la tabla.
- Arriba, los CLIs detectados (lo que hoy son los chips del panel izquierdo) y el botón "Actualizar modelos" que hoy está en el encabezado de Cuentas.
- El `AddAgentModal` no se rediseña en esta etapa: se rehace en la etapa 2.

### "Alimenta a Gratis"

- El mapa preset → plataforma de FreeLLMAPI (`PLATFORM_BY_PRESET`) y la lista de presets de endpoint propio (`CUSTOM_PRESETS`) pasan de `freellmapi-service.ts` a `@legion/shared` (son datos puros). El core los importa de ahí, y el renderer los usa para la columna.
- Una cuenta alimenta a Gratis si no es la cuenta Gratis y: su preset está en el mapa y `hasApiKey`, o su preset es de endpoint propio y tiene `baseUrl`. Es la misma regla de `buildConfig`.
- La etapa 2 reemplaza el mapa fijo por el catálogo de FreeLLMAPI; tenerlo en `shared` deja un solo lugar para cambiar.

### Configuración → FreeLLMAPI

- El contenido del `FreeLlmApiModal` actual (estado, qué cuentas le pasan clave, proveedores sin clave, versión, Reiniciar) pasa a ser esta sección, a pantalla completa. Guardar cambios funciona igual.
- La lista "qué cuentas le pasan su clave" usa el mismo componente de tabla/filtro si es larga.

### Configuración → Skills

- Lo que hoy es "Skills del proyecto" del panel izquierdo, para el proyecto seleccionado (con su nombre en el encabezado). Si no hay proyecto seleccionado, lo dice.

### Favoritas

- Nueva columna `agents.favorite INTEGER NOT NULL DEFAULT 0` (migración v11, dentro de `BEGIN IMMEDIATE`/`COMMIT`, `user_version = 11`).
- `AgentProfile.favorite: boolean` en `@legion/shared`. Se cambia por el `PATCH` de cuentas existente (el schema Zod lo acepta), que emite `agent:status` por WebSocket como cualquier edición. La cuenta Gratis también se puede marcar o desmarcar: sus protecciones son sobre nombre, preset, URL y clave, no sobre esto.
- Las cuentas nuevas arrancan sin marcar.
- Al migrar, quedan como favoritas las cuentas con `provider` claude, codex o antigravity y la cuenta Gratis (`endpoint_preset = 'freellmapi'`), para que el usuario arranque con sus cuentas de siempre arriba. opencode y mock no.

## Lo que decidió el usuario

- Enfoque A (vista en la misma ventana), a probar y repensar si no alcanza.
- Búsqueda y filtros en el selector del chat; ninguna cuenta se oculta del selector.
- Etapa 1 primero (esta), etapa 2 (alta desde el catálogo de FreeLLMAPI) después.

## Mis decisiones (corregibles)

- Favoritas guardadas en la base (columna nueva), no en `localStorage`: así siguen al `LEGION_DATA_DIR` y no se pierden al reinstalar.
- Favoritas iniciales: CLIs y Gratis.
- Recientes: hasta 5, de las sesiones del proyecto actual que el store ya tiene, ordenadas por `updatedAt`. No se agrega un endpoint para recientes globales.
- La tabla y el selector siguen usando `isVisibleAgent`: la cuenta mock de pruebas no aparece. "No ocultar cuentas" se refiere a las cuentas reales del usuario.
- `Esc` de Configuración no actúa si un modal está abierto: los modales marcan el evento (`preventDefault`) y Configuración lo ignora en ese caso.
- "Actualizar modelos" es global, como hoy.
- `Esc` para volver de Configuración.

## Queda para quien lo construya

- Componentes y nombres de archivo (por ejemplo `SettingsView.tsx`, `AccountsTable.tsx`, `AccountPicker.tsx`), y cómo partir `Sidebar.tsx`.
- Si el detalle de cuenta va a la derecha o debajo de la tabla.
- Estilo visual dentro del lenguaje actual (zinc/indigo, Tailwind).
- Tests: el core suma tests de la migración v11 y del campo `favorite`. El renderer no tiene tests hoy: se verifica corriendo la app con datos de prueba (más de 100 cuentas en un `LEGION_DATA_DIR` temporal).
