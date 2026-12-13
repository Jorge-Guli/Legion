# Sesiones hijas con otra cuenta — diseño

Fecha: 2026-12-13

## Intención

Claude Code, Codex y Antigravity pueden abrir una sesión o subagente hijo para una tarea puntual, incluso con otro
modelo, pero siempre dentro de su propio proveedor. Legion tiene varias cuentas conectadas (Antigravity, Claude,
Codex, la cuenta Gratis/FreeLLMAPI, endpoints). El valor de Legion es poder repartir el trabajo **entre cuentas**:

- diseño con Antigravity,
- "en una sesión hija, que la cuenta Gratis implemente la landing que definimos",
- "en otra sesión hija, que Claude revise lo implementado".

El usuario lo pide en lenguaje natural dentro de la conversación. El modelo de la sesión principal entiende el
pedido y lanza la hija. Cuando la hija termina, el modelo principal se entera y le da el resumen al usuario.

## Objetivos

- El modelo de la sesión principal puede abrir una sesión hija con **otra cuenta** conectada y uno de sus modelos.
- La hija recibe el contexto de la conversación principal y la tarea.
- La hija corre en segundo plano: el usuario sigue hablando con la principal.
- Al terminar la hija, Legion le avisa a la sesión principal con el resultado y el modelo principal informa al usuario.
- Tareas secuenciales (implementar → revisar) y paralelas (independientes): las ordena el modelo principal.
- La hija es una sesión visible: el usuario puede abrirla, ver el detalle, responder permisos y seguirla a mano.

## No objetivos

- **Otro modelo de la misma cuenta.** Lo resuelve el CLI con sus propios subagentes (Opus → Sonnet dentro de
  Claude Code). Legion no interviene, y la herramienta lo rechaza.
- Subagentes, especialistas, enjambres o planificadores propios de Legion. Legion solo abre sesiones con otra cuenta.
- Nietas: una hija no puede abrir hijas (ver decisiones).
- Delegación sin pedido: el modelo puede decidir usar la herramienta, pero Legion no agrega lógica que decida por él.

## Anti-objetivos (sería un fracaso aunque funcione)

- Que el contexto, la delegación o el aviso tengan lógica por CLI fuera de `src/adapters/`.
- Tocar la configuración global de los CLI (`~/.claude.json`, `~/.codex/config.toml`, `~/.gemini`, `~/.qwen`) para
  registrar el MCP.
- Que una hija quede corriendo sin que el usuario pueda verla, detenerla o responder sus permisos.
- Bucles: una hija que lanza hijas, o avisos que disparan turnos sin fin.

## Restricciones

- AGENTS.md §3 hoy prohíbe "delegation or MCP server". **Se cambia** para permitir solo este servidor MCP con estas
  herramientas. Se actualizan AGENTS.md §3 y `docs/arquitectura.md`.
- §1 y §2: sin dependencias nativas. Si se usa `@modelcontextprotocol/sdk` debe ser JS puro, sin scripts de instalación.
- §6: la hija corre por los adapters oficiales, igual que cualquier sesión. El MCP de Legion no expone claves ni datos
  de cuentas más allá de nombre, proveedor, modelos y estado.
- El MCP solo escucha en `127.0.0.1` y exige un token por turno.
- Sesiones distintas corren en paralelo y los turnos de una misma sesión van en cola (`SessionService.enqueue`).
  La hija es una sesión más y respeta las dos reglas.

## Soporte verificado de MCP por sesión (2026-12-13)

Prueba real con cada CLI instalado contra un servidor MCP HTTP falso en `127.0.0.1`. Se arrancó cada CLI con la
configuración por sesión y se registró qué pedía el CLI al servidor. En los cuatro, el CLI se conectó, mandó
`Authorization: Bearer <token>` en todos los pedidos y llegó a `tools/list`. Ninguno tocó la configuración global.

| CLI | Cómo recibe el MCP de Legion | Resultado | Permiso al llamar una herramienta (sondeo con `tools/call`) |
|---|---|---|---|
| Antigravity 1.5.30 (`agy acp`) | `mcpServers: [{ type: 'http', name, url, headers: [{ name, value }] }]` en `session/new` (ACP) | conectó, token y `tools/list` ✔ | modo `auto`: pide `session/request_permission` (`autoReview: escalated`). `toolCall.name: 'call_mcp_tool'`, `rawInput: { ServerName: 'legion', ToolName: 'legion_listar_cuentas', Arguments }`, `title: 'MCP Tool legion_listar_cuentas'`. Turno real, cuenta de agy. agy guarda el esquema de cada herramienta en `~/.gemini/antigravity-cli/mcp/legion/*.json` (caché, no configuración) y el modelo lo leyó antes de llamar. |
| Qwen Code (bundled, `--acp`) | igual que Antigravity | conectó, token y `tools/list` ✔ | modo `auto-edit`: pide `session/request_permission`. `toolCall._meta.toolName: 'mcp__legion__legion_listar_cuentas'`, `title: '{}'`, `kind: 'other'`. Las herramientas MCP son diferidas: el modelo las llama con `tool_search` (`select:mcp__legion__…`) + `tool_call`. Sondeado con un endpoint OpenAI falso que guiaba esas llamadas, no con un modelo real. Qwen conecta los MCP en segundo plano después de `session/new`: con el prompt inmediato, 2 de 3 turnos no encontraron la herramienta. No avisa por ACP; su estado está en `qwen/status/session/resources` (`mcp.discoveryState`: `in_progress` → `completed` en ~100 ms). Legion lo consulta antes del prompt (tope 5 s, después manda igual): 5 de 5 turnos del sondeo y 3 de 3 por el `QwenAdapter` real llamaron la herramienta. |
| Claude Code (`claude.exe -p`) | `--mcp-config '{"mcpServers":{"legion":{"type":"http","url":…,"headers":{"Authorization":…}}}}'` | conectó, token y `tools/list` ✔ | no sondeado con `tools/call` (la cuenta por defecto devolvió 429, límite semanal). `--allowedTools mcp__legion` (regla por servidor de Claude) evita el pedido. |
| Codex 0.160 (`app-server`) | `-c mcp_servers.legion.url="…"` y `-c mcp_servers.legion.http_headers={Authorization="Bearer …"}` | conectó, token y `tools/list` ✔ (`mcpServerStatus/list`: `ready`, `authStatus: bearerToken`) | `workspace-write` + `on-request`: pide `mcpServer/elicitation/request` con `serverName: 'legion'`, `_meta.codex_approval_kind: 'mcp_tool_call'` y `message: 'Allow the legion MCP server to run tool "legion_listar_cuentas"?'`; antes llega `item/started` de un `mcpToolCall` con `server` y `tool`. Se aprueba con `{ action: 'accept', content: {} }`. Sondeado con un endpoint Responses falso (sin cuenta de Codex conectada), `CODEX_HOME` temporal. |
| OpenCode (legado) | no se agrega | solo puede ser hija, no principal | — |

En ACP, los `mcpServers` van también en `session/load` / `session/resume`, porque Legion retoma sesiones. En Claude,
`--strict-mcp-config` no se usa: el usuario conserva sus propios MCP. Codex se lanza con el `codex.exe` nativo
(sin shell): con el wrapper `codex.cmd` y `shell: true`, cmd.exe rompe las comillas y llaves de `-c`; si solo está el
wrapper, la sesión sigue sin el MCP de Legion.

Legion aprueba sola una herramienta solo si el payload la identifica sin dudas, comparando con los tres nombres
exactos (`LEGION_MCP_TOOLS`, compartidos con el servidor): agy `call_mcp_tool` con `ServerName: 'legion'` y
`ToolName` uno de ellos; Qwen `_meta.toolName` exactamente `mcp__legion__<herramienta>` (un prefijo no alcanza: un
servidor `legion__x` daría `mcp__legion__x__y`); Codex `codex_approval_kind: 'mcp_tool_call'` con
`serverName: 'legion'` y una de esas herramientas. Cualquier otro pedido se
pregunta (en Codex, las herramientas MCP de otros servidores ahora se preguntan en vez de rechazarse).

Si un CLI no acepta el MCP, sus sesiones funcionan igual que hoy, sin la herramienta. Puede ser hija, pero no
principal que delega.

## Enfoques considerados

1. **Herramienta MCP de Legion (elegido por el usuario).** El daemon expone un servidor MCP por HTTP. Cada turno de
   una sesión principal lo recibe con un token que identifica la sesión. El modelo llama a la herramienta cuando el
   usuario lo pide. Es robusto y estándar, y lo soportan los CLI principales. A cambio, hay que cambiar §3 y agregar el
   servidor MCP.
2. **Marca en el texto.** El prompt enseña una marca `[[hija …]]` y Legion la detecta en la respuesta. No necesita MCP,
   pero es frágil: el modelo puede escribirla mal, y no sirve para consultar estado ni listar cuentas. Descartado.
3. **Delegación manual desde la UI.** Un botón para abrir una hija con cuenta y tarea. No cumple el pedido: el usuario
   quiere instruirlo en lenguaje natural. Puede sumarse después, porque usa el mismo `SessionService`.

## Diseño

### Flujo

1. El usuario, en la sesión principal (p. ej. Antigravity): "en una sesión hija, que Claude implemente la landing".
2. El modelo llama a `legion_listar_cuentas` (si no sabe qué hay) y luego a
   `legion_abrir_sesion_hija({ cuenta, modelo?, tarea, titulo? })`.
3. Legion crea la hija en el mismo proyecto, vinculada a la principal, y responde enseguida con
   `{ id, titulo, cuenta, modelo, estado: 'en_cola' | 'corriendo' }`. No espera a que termine.
4. El turno de la principal termina normalmente ("lancé la hija X con Claude").
5. La hija corre su primer turno. El prompt es el contexto de la principal + la tarea + "al terminar, cerrá con un
   resumen de lo que hiciste y lo que quedó pendiente". Todo es texto plano, igual para cualquier CLI.
6. Cuando la hija termina el turno (bien, con error, por límite o detenida por el usuario), Legion encola en la
   principal un turno de aviso: `[Legion] La sesión hija "X" (Claude · sonnet) terminó: <estado>. Resultado: <texto>`.
7. Ese turno corre con la cuenta actual de la principal, que le cuenta el resultado al usuario y, si corresponde,
   lanza la siguiente hija (p. ej. la revisión).

### Herramientas MCP (servidor `legion`)

- `legion_listar_cuentas({ cuenta?, buscar? })` → cuentas conectadas **excepto la del turno y la actual de la sesión
  principal** (pueden diferir si el usuario cambió de cuenta): `[{ id, nombre, proveedor, estado, modeloPorDefecto,
  cantidadModelos, modelos: [<id>…], error? }]`, con `estado: ready | working | rate_limited | error`. `modelos` trae
  hasta 20 ids en el orden del catálogo (si el modelo por defecto queda más atrás, ocupa el lugar 20). Los modelos salen
  del mismo catálogo que usa el selector del chat (`listAccountModels`), con un tope de 3 s por cuenta: si no responde,
  esa cuenta sale sin modelos y con `error`.
  - `cuenta`: id o nombre; devuelve solo esa cuenta con todos sus modelos `[{ id, gratis }]`. Si es la propia, el
    mismo rechazo que `legion_abrir_sesion_hija`.
  - `buscar`: filtra los modelos por id (texto, sin distinguir mayúsculas).
  - La respuesta es JSON compacto: hay catálogos de cientos de modelos (Kilo, OpenRouter) y la lista completa pasaba
    el tope de salida de los CLIs.
  - La descripción de la herramienta dice: "para otro modelo de tu misma cuenta usá tus propios subagentes".
- `legion_abrir_sesion_hija({ cuenta, modelo?, tarea, titulo?, permisos? })`:
  - `cuenta`: id o nombre (se resuelve sin distinguir mayúsculas; si es ambiguo, error con las opciones).
  - Rechaza la cuenta de la principal con el mensaje "es tu misma cuenta: usá tus propios subagentes".
  - `modelo`: opcional (sin él, el modelo por defecto de la cuenta).
  - `permisos`: opcional. Por defecto el modo de la principal, y nunca más permisivo que ese.
  - Desde una hija devuelve error ("las sesiones hijas no pueden abrir hijas").
- `legion_estado_hijas()` → hijas de esta sesión con estado y, si terminaron, el resultado. Sirve si el modelo quiere
  consultar antes del aviso.

### Transporte y autenticación

- Endpoint MCP "streamable HTTP" en el mismo servidor Hono del daemon (`/mcp`), solo `127.0.0.1`.
- `SessionService.runTurn` genera un token por turno (`Authorization: Bearer …`) asociado a `{ sessionId, accountId }`
  y lo invalida al terminar el turno. El adapter lo recibe en `RunRequest` (nuevo campo genérico, p. ej.
  `mcp?: { url: string; token: string }`) y lo traduce a la forma de su CLI. Esa es la única parte por CLI, dentro de
  `src/adapters/`.
- Las hijas no reciben el MCP (sin nietas).

### Permisos de las herramientas de Legion

El usuario lo pidió en el chat, así que llamar a las herramientas de Legion no pide permiso: Claude con
`--allowedTools mcp__legion`, y en ACP/Codex Legion aprueba sola los pedidos de permiso cuyo nombre de herramienta es
del servidor `legion`. Los permisos **dentro** de la hija (editar, comandos) se piden como siempre, en la hija.

### Datos

Migración v12 (`BEGIN IMMEDIATE` / `COMMIT`, `user_version = 12`):

- `chat_sessions.parent_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL`
- `chat_sessions.child_task TEXT` (la tarea original, para mostrarla en la hija)
- `chat_messages.origin TEXT` (null = usuario/CLI como hoy; `'child_report'` = aviso de una hija;
  `'parent_task'` = tarea recibida de la principal). Sirve para mostrarlos distinto en la UI. El contexto los incluye
  como mensajes normales.

`ChatSession` suma `parentSessionId: string | null` y `childTask: string | null`; `Message` suma `origin`.

### Concurrencia

- Hijas de solo lectura (`plan`): en paralelo, sin límite especial.
- Hijas que escriben (`auto`/`bypass`) en el mismo proyecto: **una a la vez por proyecto**. Las demás esperan en una
  cola por proyecto y su estado es `en_cola`. Así dos hijas no se pisan archivos.
- La sesión principal no se bloquea: el usuario puede seguir trabajando con ella. El riesgo de que la principal y una
  hija editen lo mismo a la vez se acepta y se documenta, igual que hoy con dos sesiones del mismo proyecto.
- Tope de 5 hijas activas (corriendo o en cola) por sesión principal. Más allá, la herramienta devuelve error.

### Resultado que vuelve a la principal

- El último mensaje de la hija (su resumen), recortado a ~6.000 caracteres (`CONTEXT_MESSAGE_MAX_CHARS`), más el
  estado: terminó, error (con el motivo), límite de uso o detenida.
- Si la hija termina esperando un permiso o una pregunta en vivo, no se avisa como "terminó". La principal muestra
  "la hija X espera tu respuesta" con un vínculo, sin turno de aviso.
- Los turnos posteriores que el usuario haga a mano en la hija no generan avisos. Solo avisa el turno de la tarea
  delegada.

### UI (escritorio)

- En la barra lateral, las hijas aparecen anidadas bajo su sesión principal, con la cuenta y el estado.
- En la hija: un encabezado "Tarea de <sesión principal>" con la tarea y un vínculo a la principal.
- En la principal: el aviso de la hija se muestra como tarjeta (cuenta · modelo · estado · "abrir hija"), distinto de
  un mensaje del usuario.
- Indicador en la principal cuando una hija espera un permiso.

### Borrado y detención

- Borrar una principal con hijas corriendo: no permitido (como hoy con turnos en curso).
- Borrar una principal con hijas terminadas: las hijas quedan como sesiones normales (`parent_session_id` en null).
- Detener una hija: es su propio turno (`cancelTurn`) y avisa a la principal con estado "detenida".

### Estado de la hija (persistido)

`chat_sessions.child_status TEXT`: `en_cola | corriendo | esperando | terminada | error | limite | detenida |
interrumpida`. Va en la base, no en memoria, para sobrevivir a un reinicio del daemon.

- Mientras el CLI está pausado por un permiso en vivo, el turno sigue abierto (`esperando`). El aviso se manda cuando
  el turno termina de verdad.
- Si el turno termina con un pedido de permiso no en vivo (mensaje `approval` pendiente), queda `esperando` sin
  aviso. Cuando el usuario aprueba, el turno que sigue en la hija es todavía la tarea delegada y avisa al terminar.
  Mientras la hija está `esperando`, avisa el turno que la saca de ese estado. Después de un aviso, los turnos
  manuales no avisan.
- Al arrancar el daemon, las hijas en `en_cola`, `corriendo` o `esperando` sin turno vivo pasan a `interrumpida`. Se
  agrega un mensaje de sistema en la principal (sin turno automático): el usuario decide si la relanza.
- Detener una hija en cola la saca de la cola (`detenida`) y avisa igual que si hubiera corrido.

### Avisos a la principal

- El aviso queda guardado siempre como mensaje (`origin: 'child_report'`), aunque el turno de aviso falle.
- Los avisos que llegan mientras la principal tiene un turno en curso o en cola **se juntan en un solo turno**. Cada
  turno es un pedido pago al modelo, y cinco hijas no deben costar cinco turnos de aviso.
- El turno de aviso usa la cuenta actual de la principal. Si falla (límite, error), pasa lo mismo que con cualquier
  turno: se muestra el error y el usuario sigue con otra cuenta, que recibe el aviso por el contexto.

### Permisos de la hija

Orden `plan < auto < bypass`. `permisos` puede ser igual o más estricto que el de la principal. Si se pide uno más
permisivo, se baja al de la principal y la respuesta de la herramienta lo dice. Una principal en `plan` solo abre
hijas en `plan`.

### Contexto de la hija

El mismo traspaso de hoy (`buildSessionContext` sin sesión previa, ~40k caracteres en total), con los avisos de hijas
anteriores incluidos. Así la revisión ve lo que informó la implementación. La tarea va completa después del contexto.

### Detalles técnicos

- **Token en Claude:** `--mcp-config` acepta JSON en línea con `headers`. El token queda visible en la línea de
  comandos local, pero vale solo para ese turno y solo para `127.0.0.1`. Se acepta.
- **Autoaprobación en ACP/Codex:** solo se aprueba sola una herramienta que se puede identificar sin dudas como del
  servidor `legion` (por nombre o metadato que el adapter conozca). Si no se puede identificar, se pregunta al usuario
  como cualquier permiso: se pierde comodidad, pero nunca se aprueba una herramienta equivocada.
- **CLI sin MCP:** la sesión funciona como hoy. No se avisa nada.

## Decisiones tomadas por mí (corregibles)

- Sin nietas: evita bucles y costos que se multiplican.
- Hijas que escriben en el mismo proyecto, de a una.
- Tope de 5 hijas activas por principal.
- El aviso es un turno automático de la principal: el usuario ve al modelo principal informando, sin escribir nada.
- Las herramientas de Legion se aprueban solas. Los permisos dentro de la hija se piden normalmente.
- La hija hereda el modo de permisos de la principal, y no puede ser más permisivo.
- Endpoint en el mismo daemon (puerto 4780) y no un proceso aparte.
- Estado de la hija guardado en la base; al reiniciar, las hijas activas pasan a `interrumpida` (sin relanzarlas).
- Los avisos que se acumulan se juntan en un solo turno de la principal.
- Un permiso pedido más permisivo que el de la principal se baja al de la principal, sin error.
- La hija recibe el mismo traspaso de contexto que hoy, recortado.

## A cargo del implementador

- Implementar MCP con `@modelcontextprotocol/sdk` (si cumple §1/§2) o a mano (initialize, tools/list, tools/call).
- Textos de la UI, la tarjeta del aviso y el estilo de las hijas anidadas.
- Tests: `MockAdapter` que simula la llamada a la herramienta; el aviso a la principal; el rechazo de la misma cuenta;
  sin nietas; la cola por proyecto; la migración v12.
