# Panel izquierdo con sesiones, y sesiones sin proyecto ("Chats")

Estado: aprobado (2026-12-12).

## Por qué

- Claude Code, Codex y Antigravity muestran proyectos **y sus sesiones** en el panel izquierdo. Legion las tiene como pestañas arriba del chat: rompe la costumbre del usuario y no escala con muchas sesiones.
- El usuario quiere abrir una sesión **sin elegir carpeta ni proyecto**, para charlar o probar algo rápido.

## Objetivos

1. Panel izquierdo con dos bloques: **Chats** (sesiones sin proyecto) y **Proyectos**, cada proyecto plegable con sus sesiones debajo.
2. Botón **＋ Nueva sesión** arriba de todo: crea una sesión en Chats al instante, sin pedir carpeta.
3. Las pestañas de sesión del encabezado del chat desaparecen; renombrar, borrar y crear se hacen desde el panel.

## No objetivos

- No cambia cómo corre un turno, la cola por sesión, el handoff de contexto ni las cuentas.
- Sin búsqueda de sesiones, ni arrastrar sesiones entre proyectos, ni archivar (se puede sumar después).
- Sin virtualización de la lista.

## Anti-objetivos

- Que una sesión de Chats escriba en una carpeta del usuario sin que la haya elegido.
- Que abrir el panel cree sesiones vacías en cada proyecto (hoy `listSessions` crea la primera si no hay ninguna).

## Enfoques considerados

- **A. Proyecto interno "Chats" con carpeta compartida `<dataDir>/chats` (elegido).** Un workspace más, con id fijo, creado por el daemon al arrancar. Todo el modelo actual (sesiones, cola, `cli_sessions`, cwd) sigue igual. Costo: las sesiones de Chats comparten carpeta; si un CLI crea archivos, los ven las demás.
- B. Carpeta por sesión `<dataDir>/chats/<sessionId>`. Aísla archivos, pero la cwd sale de la sesión y no del workspace: cambia `SessionService`, los comandos del CLI y las skills. Más cambios para un beneficio que el usuario no pidió.
- C. Sesiones con `workspace_id` nulo. Rompe la FK, la cascada y todo el código que asume un workspace. Descartado.

## Diseño

### Datos y daemon (`@legion/core`, `@legion/shared`)

- `@legion/shared` exporta `CHATS_WORKSPACE_ID = 'legion-chats'` e `isChatsWorkspace(ws: { id: string }): boolean`.
- Al arrancar, `SessionService` (o el arranque del daemon) asegura el workspace Chats: id `legion-chats`, nombre `Chats`, ruta `<dataDir>/chats` (se crea la carpeta), modo `folder`. Si ya existe con otra ruta (cambió `LEGION_DATA_DIR`), se actualiza la ruta. No es migración: la ruta depende del `dataDir`.
- `GET /api/workspaces` lo incluye (el renderer lo separa por id).
- `DELETE /api/workspaces/legion-chats` responde 400: Chats no se borra.
- Nuevo `GET /api/sessions`: todas las sesiones de todos los proyectos, ordenadas por `updatedAt` descendente. **No crea** sesiones.
- `GET /api/workspaces/:id/sessions` deja de crear la primera sesión cuando no hay ninguna (el panel ya permite crearla con ＋). Revisar que ningún flujo dependa de eso.
- `POST /api/workspaces/:id/sessions` sigue igual; para Chats se usa con `legion-chats`.

### Store (`useLegionStore`)

- `sessions` pasa a ser **todas** las sesiones (cargadas en `init` con `GET /api/sessions`), no solo las del proyecto activo. Los eventos WS de sesión se aplican siempre, no solo si son del proyecto activo.
- Se mantiene `activeWorkspaceId` + `activeSessionByWorkspace`. Elegir una sesión de otro proyecto activa ese proyecto y esa sesión en un solo paso (`selectSession(sessionId)` deduce el workspace de la sesión).
- `createSession(workspaceId?)`: sin argumento crea en el proyecto activo; `＋ Nueva sesión` llama con `CHATS_WORKSPACE_ID`. La sesión nueva hereda cuenta, modelo y permisos de la sesión activa (como hoy).
- Al arrancar sin proyectos del usuario, la app queda en Chats en vez de mostrar "Agregá una carpeta".
- Un proyecto sin sesiones muestra el chat vacío con el mensaje "Este proyecto no tiene sesiones" y un botón para crear una.

### Panel izquierdo (`Sidebar.tsx`)

```
LEGION                       ⚙
＋ Nueva sesión
CHATS
  · hola                 ●
  · prueba gemma
PROYECTOS            ⌨  ＋ Agregar proyecto
  ▾ Legion   Git            ＋
      · Rediseño config   ⟳
      · Landing
  ▸ prueba_legion  Carpeta  ＋
```

- Sesiones de cada grupo ordenadas por `updatedAt` descendente.
- Indicadores por sesión: girando = turno en curso (`busy`); punto = espera una respuesta tuya (aprobación pendiente en esa sesión). Un proyecto plegado muestra el girando si alguna de sus sesiones trabaja.
- Clic en una sesión: la abre. Doble clic: renombrar (como la pestaña de hoy). Botón ✕ al pasar el mouse: borrar con confirmación, oculto si la sesión está trabajando.
- Plegado: el proyecto activo arranca desplegado; los demás plegados. El estado de plegado vive en el store (no se persiste en esta versión).
- La ruta del proyecto aparece como `title` (tooltip) del nombre, no como línea fija: así entran más sesiones.
- Chats no muestra badge Git/Carpeta ni ＋ propio (lo cubre ＋ Nueva sesión).

### Chat (`SessionChat.tsx`)

- Se quita la fila de pestañas de sesión (incluido el botón "＋ Sesión").
- El encabezado muestra el nombre del proyecto (o "Chats") y el título de la sesión activa.
- Las funciones de carpetas extra y skills siguen funcionando en Chats (es un workspace normal).

## Casos a cuidar

- Aprobación pendiente en una sesión que no es la activa: hoy solo se conoce la de la sesión abierta. El punto de "espera respuesta" en el panel usa lo que el store ya sabe; si no lo sabe para sesiones no abiertas, se muestra solo para la activa y se deja anotado. (Decisión del implementador tras revisar los eventos WS.)
- Borrar la sesión activa: se elige la siguiente del mismo grupo; si no queda ninguna, el chat muestra el estado vacío.
- Workspace borrado desde otro lado: sus sesiones salen del panel.
- Sesión de Chats con un CLI que pide `--add-dir` o git: Chats es carpeta sin git; funciona como cualquier proyecto en modo carpeta.

## Qué queda al implementador

- Componentes internos del panel (dividir `Sidebar.tsx` si crece).
- Íconos exactos (lucide-react) y estilos, siguiendo los del panel actual.
- Tests: core con vitest (workspace Chats asegurado, ruta actualizada, DELETE 400, `GET /api/sessions` sin crear, `listSessions` sin crear); renderer sin tests automáticos hoy, se verifica en la app de prueba (puerto 4781).
