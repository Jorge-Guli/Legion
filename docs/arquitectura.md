# Arquitectura de Legion

Legion es una capa sobre los CLIs oficiales de IA (agy/Antigravity, Claude Code, Codex) y de Qwen Code, que viene incluido para las cuentas de API. Sirve para cambiar de cuenta sin perder la conversación. Guarda **cuentas** y **sesiones**. Los agentes, las herramientas y los subagentes son de cada CLI: Legion no los reimplementa.

Principio: Legion expone todo lo que ofrece el CLI elegido (comandos, permisos, preguntas) sin recortar nada.

Documentos relacionados:

- [permisos-en-vivo.md](permisos-en-vivo.md): cómo cada CLI pide permiso y cómo Legion lo muestra.
- [modelos-gratis.md](modelos-gratis.md): agregadores, catálogo de modelos gratis y proxy de cuentas.
- [freellmapi.md](freellmapi.md): el FreeLLMAPI que Legion trae adentro ("Modelos gratis").
- [instalador.md](instalador.md): cómo se arma el instalador de Windows.
- [`AGENTS.md`](../AGENTS.md): reglas de ingeniería que no se negocian.

## 1. Piezas

```mermaid
flowchart LR
  subgraph Desktop["apps/desktop (Electron)"]
    Main["main/index.ts<br/>arranca el daemon si /api/health no responde"]
    UI["renderer (React + Zustand)<br/>trabajo: Sidebar · SessionChat · AccountPicker<br/>Configuración: Cuentas · FreeLLMAPI · Skills"]
  end

  subgraph Core["packages/core (daemon Node, 127.0.0.1:4780)"]
    HTTP["server/http-server.ts<br/>Hono REST + WebSocket /ws"]
    Sessions["services/session-service.ts<br/>cola por sesión, handoff de contexto"]
    Prompt["services/prompt-builder.ts<br/>contexto en texto plano, igual para todos los CLIs"]
    Adapters["adapters/<br/>claude · antigravity · codex · qwen · opencode (legado) · mock"]
    Router["services/account-proxy.ts<br/>proxy de cuentas /v1/accounts/:id"]
    Catalog["services/model-catalog.ts<br/>gratis / herramientas / disponibles"]
    FLA["services/freellmapi-service.ts<br/>proceso hijo FreeLLMAPI"]
    DB[("SQLite (node:sqlite)<br/>legion.db")]
    Box["security/crypto.ts<br/>SecretBox AES-256-GCM"]
  end

  subgraph CLIs["CLIs oficiales (procesos hijos)"]
    Claude["claude (stream-json)"]
    Agy["agy (ACP)"]
    Codex["codex app-server (JSON-RPC)"]
    Qwen["Qwen Code --acp (ACP)<br/>incluido en Legion"]
  end

  Vendor["vendor/freellmapi/server.mjs<br/>FreeLLMAPI empaquetado"]
  Providers["Servicios de modelos<br/>OpenRouter · Groq · Google · Kilo · OVH…"]

  Main -- "spawn Legion.exe core/cli.mjs<br/>(ELECTRON_RUN_AS_NODE)" --> Core
  UI -- "HTTP /api/*" --> HTTP
  HTTP -- "WS: message:*, session:*, agent:*" --> UI
  HTTP --> Sessions --> Prompt
  Sessions --> Adapters
  Adapters --> Claude & Agy & Codex & Qwen
  Qwen -- "OPENAI_BASE_URL = proxy de Legion<br/>OPENAI_API_KEY = clave efímera" --> Router
  Router -- "clave real de la cuenta" --> Providers
  Router -- "clave única" --> Vendor
  FLA -- "spawn, FREEAPI_CONFIG_JSON" --> Vendor
  Vendor --> Providers
  Sessions & FLA --> DB
  DB --- Box
```

Dependencias entre paquetes (AGENTS.md §5): `@legion/shared` es la base de `@legion/core` y de `@legion/desktop`. El escritorio nunca importa el core: le habla por HTTP y WebSocket.

| Paquete | Qué tiene |
| --- | --- |
| `packages/shared` | Tipos (`types.ts`), validación Zod (`schemas.ts`), presets de cuentas y endpoints (`presets.ts`). Sin Node ni DOM. |
| `packages/core` | El daemon: servidor HTTP/WS, base SQLite, cifrado, adaptadores de CLIs, servicios, FreeLLMAPI empaquetado (`vendor/`). |
| `apps/desktop` | Electron: `main` arranca el daemon; `renderer` es la interfaz. |
| `scripts/build-freellmapi.mjs` | Arma `packages/core/vendor/freellmapi/server.mjs` desde un clon de FreeLLMAPI. |

## 2. Modelo de datos

```mermaid
erDiagram
  workspaces ||--o{ chat_sessions : "tiene"
  agents |o--o{ chat_sessions : "cuenta actual"
  chat_sessions ||--o{ chat_messages : "tiene"
  chat_sessions ||--o{ cli_sessions : "id del CLI por cuenta"
  agents ||--o{ cli_sessions : ""

  workspaces {
    text id PK
    text path UK
    text mode "git | folder"
    text default_branch
    text extra_dirs "JSON"
  }
  agents {
    text id PK
    text provider "claude | antigravity | codex | qwen | opencode | mock"
    text model
    text config_dir "CLAUDE_CONFIG_DIR, perfiles"
    text base_url "solo cuentas /v1"
    text api_key "cifrada v1:iv:tag:ct"
    text endpoint_preset "openrouter, groq, freellmapi..."
    text status "ready | working | rate_limited | error"
    int favorite "★ arriba en el selector del chat"
  }
  chat_sessions {
    text id PK
    text workspace_id FK
    text account_id FK
    text model
    text permission_mode "plan | auto | bypass"
  }
  cli_sessions {
    text session_id PK
    text account_id PK
    text external_session_id "para retomar"
  }
  chat_messages {
    text id PK
    text session_id FK
    text role "user | assistant | system"
    text approval "JSON: pedido de permiso, plan o pregunta"
  }
```

`agents` es la tabla de **cuentas**; el nombre viene de una versión anterior. La versión de esquema está en `PRAGMA user_version` (hoy 11; la v11 agregó `favorite`). Las migraciones que mueven datos corren dentro de `BEGIN IMMEDIATE … COMMIT` (AGENTS.md §1).

FreeLLMAPI tiene su propia base, aparte: `<dataDir>/freellmapi/freeapi.db`.

## 3. Un turno

```mermaid
sequenceDiagram
  autonumber
  participant UI as Renderer
  participant API as http-server
  participant S as SessionService
  participant P as prompt-builder
  participant A as Adaptador del CLI
  participant CLI as CLI oficial

  UI->>API: POST /api/sessions/:id/messages {message, accountId?, model?, permissionMode?}
  API->>S: send()
  S->>S: enqueue (un turno a la vez por sesión)
  S-->>UI: WS message:created (mensaje del usuario)
  S->>P: buildSessionContext: lo que esta cuenta no vio
  S->>A: run({agent, prompt, cwd, externalSessionId, apiKey, permissionMode, onPermissionRequest})
  A->>CLI: spawn + protocolo (stream-json / ACP / app-server)
  CLI-->>A: pedido de permiso, plan o pregunta (en vivo)
  A-->>S: onPermissionRequest
  S-->>UI: WS message:created {approval: pending, live: true}
  UI->>API: POST /api/messages/:id/approval {approve, answers}
  API->>S: answerApproval → el CLI sigue en el mismo turno
  CLI-->>A: texto final + id de sesión del CLI
  A-->>S: {text, externalSessionId}
  S->>S: guarda cli_sessions (para retomar al volver)
  S-->>UI: WS message:created (respuesta o aviso del sistema)
```

- **Cambiar de cuenta** no pierde nada. La cuenta nueva recibe en texto plano la parte de la conversación que no vio (`buildSessionContext`), igual para cualquier CLI. Cada cuenta retoma su propia sesión del CLI con `cli_sessions`.
- **Sesiones en paralelo:** sesiones distintas corren a la vez; los turnos de una misma sesión van en cola. Una sesión con un turno en curso no se puede borrar.
- **Detener:** `POST /api/sessions/:id/cancel` aborta el proceso del CLI.

### Sesiones hijas

El modelo de una sesión puede delegar una tarea a **otra** cuenta conectada. Para otro modelo de su misma cuenta usa los subagentes de su propio CLI; Legion no los reimplementa. Diseño completo: [sesiones hijas](superpowers/specs/2026-12-13-sesiones-hijas-design.md).

1. En cada turno de una sesión principal, `SessionService` emite un token (`McpTokens`) atado a `{sessionId, accountId}` y el adaptador le pasa al CLI el servidor MCP `legion` (`http://127.0.0.1:<puerto>/mcp`, `Authorization: Bearer <token>`). El token vence al terminar el turno. Las hijas y las cuentas opencode no lo reciben.
2. `/mcp` (`server/mcp-server.ts`) es JSON-RPC 2.0 sobre POST, sin estado, hecho a mano: `initialize`, `ping`, `tools/list`, `tools/call`. Tiene tres herramientas: `legion_listar_cuentas` (las otras cuentas —ni la del turno ni la actual de la sesión—, con estado, modelo por defecto, cantidad de modelos y hasta 20 ids de `listAccountModels`; con `cuenta`, esa sola con todos sus modelos, y `buscar` filtra por id; cada catálogo tiene un tope de 3 s; JSON compacto para no pasar el tope de salida de los CLIs; nunca claves), `legion_abrir_sesion_hija` y `legion_estado_hijas`. La sesión que llama sale del token, nunca de los argumentos.
3. `ChildSessionService` crea la hija en el mismo proyecto, con permisos que nunca superan a los de la principal. Las hijas que escriben van de a una por proyecto (`en_cola`); las `plan` corren enseguida. Tope: 5 activas por principal; las hijas no abren hijas.
4. Al terminar el turno de la tarea delegada, Legion le manda a la principal un turno con el resultado (último mensaje de la hija, recortado). Los avisos que llegan mientras la principal está ocupada van juntos.
5. `POST /api/sessions/:id/cancel` también detiene una hija en cola o esperando un permiso. Al arrancar, el daemon marca `interrumpida` las hijas que quedaron activas.

## 4. Adaptadores (lo único que cambia por CLI)

| CLI | Adaptador | Protocolo | Permisos en vivo | Aislamiento de cuentas |
| --- | --- | --- | --- | --- |
| Claude Code | `claude.ts` | `--output-format stream-json`, `can_use_tool` | sí | `CLAUDE_CONFIG_DIR` por cuenta |
| agy (Antigravity) | `antigravity.ts` + `acp-client.ts` | ACP (JSON-RPC por stdio) | sí | la sesión de agy de la máquina (una cuenta) |
| Codex | `codex.ts` | `codex app-server` (JSON-RPC) | sí | `CODEX_HOME` por cuenta |
| Qwen Code (incluido) | `qwen.ts` + `acp-client.ts` | `cli.js --acp` | sí | endpoint por env, `QWEN_HOME=<dataDir>/qwen` |
| opencode (legado) | `opencode.ts` + `acp-client.ts` | `opencode acp` | sí | config efímera `OPENCODE_CONFIG_CONTENT` |

Las diferencias entre CLIs viven solo en `src/adapters/`. `prompt-builder.ts` no sabe qué CLI corre (AGENTS.md §3).

## 5. Cuentas de agregador y FreeLLMAPI

Una cuenta "Agregador o API" (OpenRouter, Groq, Kilo, Ollama…) corre con **Qwen Code**, que viene dentro de Legion (`scripts/fetch-qwen.mjs`, AGENTS.md §11). Qwen no recibe la URL del servicio sino la del **proxy de cuentas** de Legion, junto con una clave efímera generada al arrancar el daemon. La clave real nunca sale del daemon.

```mermaid
flowchart TB
  OC["Qwen Code --acp<br/>(OPENAI_BASE_URL = 127.0.0.1:4780/v1/accounts/:id,<br/>OPENAI_API_KEY = clave efímera)"]
  subgraph Daemon["daemon de Legion"]
    PX["Proxy de cuentas<br/>proxyAccountChat()"]
    RES["resolveEndpoint(cuenta)"]
    ERR["finalError(): 400 que el CLI no reintenta<br/>+ takeError() para el chat"]
  end
  FLA["FreeLLMAPI (hijo, 127.0.0.1:puerto libre)"]
  SVC["Servicio de la cuenta<br/>(OpenRouter, Groq…)"]

  OC --> PX
  PX --> RES
  RES -- "cuenta Gratis (FreeLLMAPI)" --> FLA
  RES -- "otras cuentas" --> SVC
  PX -- "429 / 5xx / 401 / 403 / red" --> ERR
```

- **Por qué el proxy:** la clave real no sale del daemon, la URL de FreeLLMAPI cambia con su puerto, y los cortes del servicio terminan el turno con un motivo claro. opencode (el CLI de antes) reintentaba para siempre un 429/5xx y cualquier texto con "rate limit", "too many requests" u "overloaded". Sin el proxy, un modelo gratis saturado colgaba el turno sin aviso. Ahora el turno corta en unos segundos y el chat explica el motivo.
- **FreeLLMAPI ("Modelos gratis"):** junta las capas gratis de las cuentas en un solo `auto` y lleva la cuenta del uso de cada clave. Los proveedores sin clave (ven los prompts) son opcionales y vienen apagados. Reemplazó al pool de versiones anteriores (migración v9). Ver [freellmapi.md](freellmapi.md).

### Interfaz

Una sola ventana con dos vistas (`view` en el store):

- **Trabajo:** a la izquierda (`Sidebar`) el botón **Nueva sesión**, **Chats** (sesiones sin proyecto) y los proyectos, cada uno plegable con sus sesiones (la más reciente primero, con indicador de trabajo y de respuesta pendiente); a la derecha el chat de la sesión (`SessionChat`), sin pestañas. La cuenta se elige con `AccountPicker`: favoritas ★, recientes y el resto agrupado (CLI, Gratis, Agregadores y APIs, Custom), con búsqueda sin mayúsculas ni acentos y manejo por teclado. No oculta ninguna cuenta.
- **Configuración** (botón ⚙): `SettingsView` con Cuentas (tabla con búsqueda, filtros, "Alimenta a Gratis" y detalle), FreeLLMAPI (lo que era el modal de la cuenta Gratis) y Skills del proyecto. Volver o `Esc` regresa a la misma sesión; la vista de trabajo queda montada para no perder el borrador.

Chats es un workspace interno (`legion-chats`, `CHATS_WORKSPACE_ID` en `@legion/shared`) que el daemon asegura al arrancar en `<dataDir>/chats`; no se puede borrar. El renderer carga todas las sesiones con `GET /api/sessions`; listar sesiones nunca crea una. `POST /api/sessions/:id/move` pasa una sesión (con sus hijas) a otro proyecto o a Chats y borra sus `cli_sessions`: cada CLI guarda las suyas por carpeta, así que en la nueva arranca de cero y recibe la conversación por el traspaso de contexto. No mueve hijas solas ni sesiones con un turno o una hija activa (409).

La lógica de agrupar, ordenar y buscar cuentas, y qué cuenta alimenta a Gratis (`PLATFORM_BY_PRESET`), vive en `@legion/shared` (`accounts.ts`), así el core y la UI usan la misma regla.

## 6. Seguridad

- El daemon y FreeLLMAPI escuchan solo en `127.0.0.1`.
- **Claves de las cuentas:** cifradas con `SecretBox` (AES-256-GCM, `<dataDir>/.legion.key`). La API devuelve solo `hasApiKey`.
- **Secretos de FreeLLMAPI** (su clave de cifrado, la contraseña de su panel, las claves que ya se le pasaron): cifrados con la misma `SecretBox`, en `<dataDir>/freellmapi/*.enc`.
- **Proxy de cuentas:** exige la clave efímera del daemon. Un navegador no puede mandar `Authorization` (CORS lo bloquea), así que una página web no puede usar las claves.
- **MCP de Legion (`/mcp`):** exige el token de un turno vivo; sin él o vencido responde 401. Solo expone id, nombre, proveedor, modelos y estado de las cuentas.
- **Sin OAuth falso ni clientes no documentados:** todo pasa por los CLIs oficiales (AGENTS.md §6).

## 7. Arranque

```mermaid
sequenceDiagram
  participant E as Electron main
  participant D as daemon (cli.ts → startLegionCore)
  participant F as FreeLLMAPI
  E->>D: GET /api/health
  alt no responde
    E->>D: spawn Legion.exe resources/core/cli.mjs (ELECTRON_RUN_AS_NODE=1)<br/>en desarrollo: packages/core/dist/cli.js
  end
  D->>D: openDatabase (migraciones), SecretBox, encryptPlainApiKeys
  D->>D: HTTP + WS en 127.0.0.1:4780, siembra cuentas si no hay
  D->>F: spawn freellmapi/server.mjs con el mismo Node (en segundo plano)
  F-->>D: base creada, clave única en settings, /v1/models responde
  D->>F: proveedores sin clave según el usuario (API del panel)
  D->>D: crea la cuenta "Gratis (FreeLLMAPI)" si falta
```

Variables útiles:

| Variable | Para qué |
| --- | --- |
| `LEGION_PORT`, `LEGION_HOST` | Puerto y host del daemon. Para probar sin tocar el Legion real: `LEGION_PORT=4781`. |
| `LEGION_DATA_DIR` | Carpeta de datos (por defecto `%APPDATA%\Legion`). |
| `LEGION_FREELLMAPI=0` | No arrancar FreeLLMAPI (los tests lo usan). |
| `LEGION_FREELLMAPI_PATH` | Dónde está `server.mjs` (la app instalada lo pone en `resources/freellmapi`). |

## 8. Mapa del código

Hay un grafo de conocimiento del código generado con graphify en `graphify-out/` (ver [graphify.md](graphify.md)). Sirve para ubicarse rápido y para preguntas como "qué llama a X" sin recorrer todos los archivos.
