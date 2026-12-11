# Arquitectura de Legion

Legion es una capa sobre los CLIs oficiales de IA (agy/Antigravity, Claude Code, Codex, opencode). Sirve para cambiar de cuenta sin perder la conversación. Guarda **cuentas** y **sesiones**. Los agentes, las herramientas y los subagentes son de cada CLI: Legion no los reimplementa.

Principio: Legion expone todo lo que ofrece el CLI elegido (comandos, permisos, preguntas) sin recortar nada.

Documentos relacionados:

- [permisos-en-vivo.md](permisos-en-vivo.md): cómo cada CLI pide permiso y cómo Legion lo muestra.
- [modelos-gratis.md](modelos-gratis.md): agregadores, catálogo de modelos gratis, pool y proxy de cuentas.
- [freellmapi.md](freellmapi.md): el FreeLLMAPI que Legion trae adentro.
- [`AGENTS.md`](../AGENTS.md): reglas de ingeniería que no se negocian.

## 1. Piezas

```mermaid
flowchart LR
  subgraph Desktop["apps/desktop (Electron)"]
    Main["main/index.ts<br/>arranca el daemon si /api/health no responde"]
    UI["renderer (React + Zustand)<br/>SessionChat · Sidebar · AddAgentModal<br/>FreePoolPanel · FreeLlmApiCard"]
  end

  subgraph Core["packages/core (daemon Node, 127.0.0.1:4780)"]
    HTTP["server/http-server.ts<br/>Hono REST + WebSocket /ws"]
    Sessions["services/session-service.ts<br/>cola por sesión, handoff de contexto"]
    Prompt["services/prompt-builder.ts<br/>contexto en texto plano, igual para todos los CLIs"]
    Adapters["adapters/<br/>claude · antigravity · codex · opencode · mock"]
    Router["services/free-router-service.ts<br/>pool /v1 + proxy de cuentas /v1/accounts/:id"]
    Catalog["services/model-catalog.ts<br/>gratis / herramientas / disponibles"]
    FLA["services/freellmapi-service.ts<br/>proceso hijo FreeLLMAPI"]
    DB[("SQLite (node:sqlite)<br/>legion.db")]
    Box["security/crypto.ts<br/>SecretBox AES-256-GCM"]
  end

  subgraph CLIs["CLIs oficiales (procesos hijos)"]
    Claude["claude (stream-json)"]
    Agy["agy (ACP)"]
    Codex["codex app-server (JSON-RPC)"]
    OpenCode["opencode acp (ACP)"]
  end

  Vendor["vendor/freellmapi/server.mjs<br/>FreeLLMAPI empaquetado"]
  Providers["Servicios de modelos<br/>OpenRouter · Groq · Google · Kilo · OVH…"]

  Main -- "spawn node dist/cli.js" --> Core
  UI -- "HTTP /api/*" --> HTTP
  HTTP -- "WS: message:*, session:*, agent:*" --> UI
  HTTP --> Sessions --> Prompt
  Sessions --> Adapters
  Adapters --> Claude & Agy & Codex & OpenCode
  OpenCode -- "OPENCODE_CONFIG_CONTENT<br/>baseURL = proxy de Legion" --> Router
  Router -- "clave real de la cuenta" --> Providers
  Router -- "clave única" --> Vendor
  FLA -- "spawn, FREEAPI_CONFIG_JSON" --> Vendor
  Vendor --> Providers
  Sessions & Router & FLA --> DB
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
  agents |o--o{ router_providers : "modelos del pool (agent_id)"

  workspaces {
    text id PK
    text path UK
    text mode "git | folder"
    text default_branch
    text extra_dirs "JSON"
  }
  agents {
    text id PK
    text provider "claude | antigravity | codex | opencode | mock"
    text model
    text config_dir "CLAUDE_CONFIG_DIR, perfiles"
    text base_url "solo cuentas /v1"
    text api_key "cifrada v1:iv:tag:ct"
    text endpoint_preset "openrouter, groq, freellmapi..."
    text status "ready | working | rate_limited | error"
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
  router_providers {
    text id PK
    text agent_id "cuenta de la que sale"
    text model
    int priority
    text cooldown_until
  }
```

`agents` es la tabla de **cuentas**; el nombre viene de una versión anterior. La versión de esquema está en `PRAGMA user_version` (hoy 8). Las migraciones que mueven datos corren dentro de `BEGIN IMMEDIATE … COMMIT` (AGENTS.md §1).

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

## 4. Adaptadores (lo único que cambia por CLI)

| CLI | Adaptador | Protocolo | Permisos en vivo | Aislamiento de cuentas |
| --- | --- | --- | --- | --- |
| Claude Code | `claude.ts` | `--output-format stream-json`, `can_use_tool` | sí | `CLAUDE_CONFIG_DIR` por cuenta |
| agy (Antigravity) | `antigravity.ts` + `acp-client.ts` | ACP (JSON-RPC por stdio) | sí | la sesión de agy de la máquina (una cuenta) |
| Codex | `codex.ts` | `codex app-server` (JSON-RPC) | sí | `CODEX_HOME` por cuenta |
| opencode | `opencode.ts` + `acp-client.ts` | `opencode acp` | sí | config efímera `OPENCODE_CONFIG_CONTENT` |

Las diferencias entre CLIs viven solo en `src/adapters/`. `prompt-builder.ts` no sabe qué CLI corre (AGENTS.md §3).

## 5. Cuentas de agregador, pool y FreeLLMAPI

Una cuenta "Agregador o API" (OpenRouter, Groq, Kilo, Ollama…) corre con **opencode** por debajo. opencode no recibe la URL del servicio sino la del **proxy de cuentas** de Legion, junto con una clave efímera generada al arrancar el daemon. La clave real nunca sale del daemon.

```mermaid
flowchart TB
  OC["opencode acp<br/>(baseURL = 127.0.0.1:4780/v1/accounts/:id,<br/>apiKey = clave efímera)"]
  subgraph Daemon["daemon de Legion"]
    PX["Proxy de cuentas<br/>proxyAccountChat()"]
    POOL["Pool 'Modelos gratis'<br/>/v1/chat/completions"]
    RES["resolveEndpoint(cuenta)"]
    ERR["finalError(): 400 que opencode no reintenta<br/>+ takeError() para el chat"]
  end
  FLA["FreeLLMAPI (hijo, 127.0.0.1:puerto libre)"]
  SVC["Servicio de la cuenta<br/>(OpenRouter, Groq…)"]

  OC --> PX
  OC -- "cuenta Modelos gratis" --> POOL
  PX --> RES
  RES -- "cuenta Gratis (FreeLLMAPI)" --> FLA
  RES -- "otras cuentas" --> SVC
  POOL -- "por prioridad, con pausa" --> SVC
  PX -- "429 / 5xx / 401 / 403 / red" --> ERR
  POOL -- "ninguno respondió / todos en pausa" --> ERR
```

- **Por qué el proxy:** opencode reintenta para siempre un 429/5xx y cualquier texto con "rate limit", "too many requests" u "overloaded". Sin el proxy, un modelo gratis saturado colgaba el turno sin aviso. Ahora el turno corta en unos segundos y el chat explica el motivo.
- **Modelos gratis (pool):** reparte entre modelos elegidos a mano, pone en pausa los que fallan y pasa al siguiente. Ver [modelos-gratis.md](modelos-gratis.md).
- **FreeLLMAPI:** junta las capas gratis de las cuentas y de proveedores sin clave en un solo `auto`, y lleva la cuenta del uso de cada clave. Ver [freellmapi.md](freellmapi.md).

## 6. Seguridad

- El daemon y FreeLLMAPI escuchan solo en `127.0.0.1`.
- **Claves de cuentas y del pool:** cifradas con `SecretBox` (AES-256-GCM, `<dataDir>/.legion.key`). La API devuelve solo `hasApiKey`.
- **Secretos de FreeLLMAPI** (su clave de cifrado, la contraseña de su panel, las claves que ya se le pasaron): cifrados con la misma `SecretBox`, en `<dataDir>/freellmapi/*.enc`.
- **Proxy de cuentas:** exige la clave efímera del daemon. Un navegador no puede mandar `Authorization` (CORS lo bloquea), así que una página web no puede usar las claves.
- **Sin OAuth falso ni clientes no documentados:** todo pasa por los CLIs oficiales (AGENTS.md §6).

## 7. Arranque

```mermaid
sequenceDiagram
  participant E as Electron main
  participant D as daemon (cli.ts → startLegionCore)
  participant F as FreeLLMAPI
  E->>D: GET /api/health
  alt no responde
    E->>D: spawn node packages/core/dist/cli.js (LEGION_PORT=4780)
  end
  D->>D: openDatabase (migraciones), SecretBox, encryptPlainApiKeys
  D->>D: HTTP + WS en 127.0.0.1:4780, siembra cuentas si no hay
  D->>F: spawn vendor/freellmapi/server.mjs (en segundo plano)
  F-->>D: base creada, clave única en settings, /v1/models responde
  D->>D: crea la cuenta "Gratis (FreeLLMAPI)" si falta
```

Variables útiles:

| Variable | Para qué |
| --- | --- |
| `LEGION_PORT`, `LEGION_HOST` | Puerto y host del daemon. Para probar sin tocar el Legion real: `LEGION_PORT=4781`. |
| `LEGION_DATA_DIR` | Carpeta de datos (por defecto `%APPDATA%\Legion`). |
| `LEGION_FREELLMAPI=0` | No arrancar FreeLLMAPI (los tests lo usan). |

## 8. Mapa del código

Hay un grafo de conocimiento del código generado con graphify en `graphify-out/` (ver [graphify.md](graphify.md)). Sirve para ubicarse rápido y para preguntas como "qué llama a X" sin recorrer todos los archivos.
