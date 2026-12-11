# Permisos y preguntas en vivo: investigación

Fecha: 2026-12-07. Probado en Windows 11 build 26300 con Claude Code 2.1.325, agy 1.5.25 y opencode 1.15.10.

## Problema

Hoy Legion corre cada turno con `-p` y lee un JSON al final. Si el CLI necesita permiso, en modo headless lo toma como una negación. Legion muestra Permitir/Rechazar al terminar el turno y, si el usuario permite, relanza el turno con un flag.

Con Claude esto falla cuando la negación viene de una regla `ask`, del usuario o del proyecto. Claude evalúa las reglas en orden deny > ask > allow, así que `--allowedTools` nunca gana. Probado: tampoco gana `--permission-mode bypassPermissions`. Resultado: Legion repite el mismo pedido sin fin.

## Hallazgo

Los CLIs tienen un modo oficial en el que el turno **se pausa** y le pregunta al cliente. Con eso, Legion puede mostrar la pregunta en el momento y contestar sin relanzar nada. Así desaparece también la limitación de "la pregunta aparece al terminar el turno".

| CLI | Mecanismo oficial | Probado |
|---|---|---|
| Claude Code | `-p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio` (es lo que usa el Agent SDK) | Permitir y Rechazar, con regla `ask` incluida; aprobar el plan (ExitPlanMode); contestar AskUserQuestion |
| Antigravity (agy) | `agy acp`: servidor ACP (Agent Client Protocol, JSON-RPC por stdio) | Permitir y Rechazar ediciones y comandos; lista de modos, modelos y comandos con barra |
| opencode | `opencode acp` | Arranca y expone modos build/plan. El turno no corrió porque su modelo por defecto no existe en esta PC |
| Gemini CLI | `gemini --acp` | No probado |
| Codex | `codex app-server` (protocolo JSON-RPC propio, experimental) | No probado |

No hace falta un servidor MCP ni ningún cliente no oficial: es el mismo binario del CLI hablando por stdin/stdout.

## Claude Code: protocolo

Se escribe en stdin una línea por mensaje:

```json
{"type":"user","message":{"role":"user","content":"..."}}
```

Cuando una herramienta necesita permiso, Claude manda por stdout esta línea y espera:

```json
{"type":"control_request","request_id":"<id>","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"node -v"},"tool_use_id":"...","decision_reason_type":"rule","decision_reason_rule_source":"projectSettings","permission_suggestions":[...]}}
```

Respuestas:

```json
{"type":"control_response","response":{"subtype":"success","request_id":"<id>","response":{"behavior":"allow","updatedInput":{...input original...}}}}
{"type":"control_response","response":{"subtype":"success","request_id":"<id>","response":{"behavior":"deny","message":"El usuario rechazó desde Legion"}}}
```

Hay tres casos que llegan por el mismo canal:

- **Permiso de herramienta**: Bash, Write, etc. Llega con `permission_suggestions`, por ejemplo `setMode acceptEdits`, que sirven para un "permitir siempre".
- **Salir del plan**: en modo plan, `tool_name: "ExitPlanMode"` trae `input.plan` con el texto del plan. Al permitirlo, Claude sale del plan y sigue trabajando en el mismo turno. Las ediciones posteriores vuelven a pedir permiso.
- **Preguntas del CLI**: `tool_name: "AskUserQuestion"` trae `input.questions` con opciones, y `requires_user_interaction: true`. Se contesta con `allow` y `updatedInput` igual al input más `answers: {"<texto de la pregunta>": "<label elegido>"}`. Si se contesta `allow` sin `answers`, Claude recibe "The user did not answer the questions".

El evento `result` final sigue llegando como hoy, con `session_id` y `permission_denials`. `--resume <id>` funciona igual.

## ACP (agy, opencode, gemini): protocolo

JSON-RPC 2.0, una línea por mensaje.

1. `initialize` `{protocolVersion: 1, clientCapabilities: {fs: {readTextFile: false, writeTextFile: false}, terminal: false}}`
2. `session/new` `{cwd, mcpServers: []}` devuelve `{sessionId, modes, models, configOptions}`. Para retomar una conversación: `session/load` o `resume`. agy anuncia los dos.
3. `session/set_mode` `{sessionId, modeId}`. Modos de agy: `default`, `accept-edits`, `auto`, `plan`. Modos de opencode: `build`, `plan`.
4. `session/prompt` `{sessionId, prompt: [{type: "text", text}]}`. Responde `{stopReason, usage}` al terminar el turno.
5. Mientras tanto, el agente manda notificaciones `session/update`: `agent_message_chunk` (texto en streaming), `tool_call` y `tool_call_update` (con estado y diffs), `available_commands_update` (comandos con barra), `usage_update`, `session_info_update` (título).
6. Si necesita permiso, el agente manda el **request** `session/request_permission` con `{toolCall: {kind, title, rawInput, content: [{type: "diff", ...}]}, options: [{optionId, name, kind: allow_once | reject_once | ...}]}`. Se contesta con `{outcome: {outcome: "selected", optionId}}`.

En agy, con modo `default`, cada edición y cada comando pidió permiso, con el diff incluido. Al rechazar, la herramienta queda `failed` y el turno sigue.

## Estado

- **Claude: implementado.** `ClaudeAdapter.runLive` traduce cada `can_use_tool` a un `LivePermissionRequest` genérico. `SessionService.askLive` lo muestra como mensaje con `approval.live = true` y espera la respuesta. `answerApproval` le contesta al CLI sin relanzar el turno. Los pedidos que quedan sin responder al terminar el turno pasan a `expired`. La UI muestra tarjetas de permiso, plan (Aprobar y ejecutar / Seguir planeando) y pregunta (opciones). Probado de punta a punta con Claude real: permiso con regla `ask`, AskUserQuestion y salida de modo plan.
- **agy y opencode: implementado por ACP.** El cliente compartido está en `adapters/acp-client.ts` (`runAcpTurn`). Cada adapter solo decide el comando (`agy acp`, `opencode acp`), el env y los nombres de modo:
  - agy: Solo lectura → `plan`; Puede trabajar → `auto`; Sin preguntar → `auto` y Legion aprueba solo cada pedido.
  - opencode: Solo lectura → `plan`; Puede trabajar → `build`; Sin preguntar → `build` y Legion aprueba solo cada pedido.
  - Qwen Code (cuentas de API y Gratis, desde 2026-12-11): Solo lectura → `plan`; Puede trabajar → `auto-edit` (edita sin preguntar, los comandos se aprueban en Legion); Sin preguntar → `yolo` y Legion aprueba solo cada pedido. Recibe las carpetas extra con `--include-directories`.
  - Retoma la conversación con `session/resume` (sirven también los ids de `-p`) y aplica modelo con `session/set_model` y carpetas extra con `additionalDirectories`, cuando el CLI lo ofrece.
  - Implementa `fs/read_text_file` y `fs/write_text_file`: opencode le pide al cliente que escriba los archivos. Sin eso, el archivo no se crea aunque el modelo diga que sí.
  - Después de la respuesta a `session/prompt` espera a que paren las actualizaciones (400 ms de silencio, 3 s como máximo): opencode manda los últimos fragmentos de texto después de responder.
  - Probado por Legion con agy real (editar, borrar, retomar la conversación, modo plan) y con opencode real con un modelo local de Ollama (pedidos de Editar y Comando, permitir y rechazar).
  - En esta cuenta, agy en auto no preguntó nada, ni para un borrado recursivo. Sus pedidos en vivo se probaron contra el CLI directo y con un agente falso en los tests.
- **Codex: implementado por `codex app-server`.** `CodexAdapter.runLive` habla el protocolo JSON-RPC del app-server: `initialize`, `thread/start` o `thread/resume`, y después `turn/start`:
  - Solo lectura → sandbox `read-only`; Puede trabajar → `workspace-write`; ambos con `approvalPolicy: on-request`. Sin preguntar → `danger-full-access` con `never`.
  - Los pedidos `item/commandExecution/requestApproval` y `item/fileChange/requestApproval` se muestran como Comando o Editar. `item/tool/requestUserInput` se muestra como pregunta con opciones. `item/permissions/requestApproval` pide permisos extra.
  - Las carpetas extra van en `config.sandbox_workspace_write.writable_roots`. Cada cuenta puede tener su `CODEX_HOME`, igual que `CLAUDE_CONFIG_DIR` en Claude.
  - El modelo `default` usa el de la cuenta. `ollama/<modelo>` usa el proveedor local de Codex.
  - `/compact` y `/review [instrucciones]` aparecen en el menú de comandos. Usan `thread/compact/start` y `review/start`, porque el app-server no los toma como texto del turno.
  - Detener manda `turn/interrupt`.
  - Probado por Legion con Codex real y un modelo local de Ollama: aprobar, rechazar, memoria del hilo, Detener, `/compact` y `/review`. Con una cuenta de ChatGPT no se probó, porque Codex no tenía sesión iniciada.
- **gemini: descartado.** Gemini CLI 0.64 rechaza `session/new` para cuentas personales con el mensaje "This client is no longer supported for Gemini Code Assist for individuals" y pide pasar a Antigravity, que ya está soportado.
- **Detener un turno.** `POST /api/sessions/:id/cancel` rechaza los pedidos en vivo pendientes y corta el turno: a Claude y a ACP se les cierra el proceso, y a Codex se le manda `turn/interrupt`. En la UI, el botón Enviar pasa a ser Detener mientras hay un turno en curso. Así, una pregunta sin responder ya no deja la sesión colgada.
- **Plan aprobado.** Al aprobar un plan, la sesión pasa de Solo lectura a Puede trabajar. Si el usuario rechazó algo y el CLI terminó sin texto, Legion lo dice y sugiere cómo seguir.
- **Base de datos v7.** `agents.provider` deja de tener CHECK. Zod ya valida los valores en la API, y así sumar un CLI no exige otra migración.
- **opencode: carpetas extra.** opencode no anuncia `additionalDirectories`, así que las carpetas extra se ignoran.

## Qué cambia en Legion

- Los adapters pasan de "lanzar, esperar y parsear" a un **proceso por turno con diálogo**. El adapter emite eventos (texto, herramienta, pedido de permiso, pregunta, plan) y recibe respuestas. Las diferencias por CLI siguen dentro de `src/adapters/`, como pide AGENTS.md: un adapter stream-json para Claude y un cliente ACP compartido para agy, opencode y gemini.
- `SessionService`: el turno queda "esperando al usuario" en vez de terminar. Hay que mandar el pedido por WebSocket y recibir la respuesta por HTTP. `answerApproval` deja de relanzar el turno y pasa a contestar el pedido pendiente.
- UI: el pedido de permiso se muestra en el momento, con diff o comando. También hacen falta una tarjeta de plan con Aprobar y una tarjeta de pregunta con opciones. Se puede mostrar el texto en streaming.
- Modos: con ACP, Legion puede leer los modos reales de cada CLI (`modes.availableModes`) en vez de mapearlos a mano, de acuerdo con el principio de no recortar nada. Lo mismo vale para modelos y comandos con barra.
- Hay que decidir qué pasa si el usuario no contesta: dejar el turno pausado indefinidamente o poner un timeout que rechace.

## Otros hallazgos de la prueba

- agy por `-p`: `--mode auto` no está disponible para esta cuenta. agy avisa por stderr y cae al modo default, y en esta cuenta igual permitió editar y correr comandos. Legion no muestra ese aviso. Por ACP, `auto` sí aparece en la lista de modos.
- El `--sandbox` de agy no limitó escrituras a disco: escribió en `C:\Users\<usuario>`.
- El adapter de opencode ignora `permissionMode` y las carpetas extra.
- Con Claude en modo auto no hay límite de carpeta: escribió fuera del proyecto sin preguntar.
