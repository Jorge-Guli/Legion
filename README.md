# Legion

**Legion** es una app de escritorio para Windows que junta tus cuentas de IA (Claude Code, Codex, Antigravity, OpenCode) y tus conversaciones por proyecto. En cada sesión elegís la cuenta y el modelo, y los cambiás cuando quieras: si una cuenta se queda sin cupo, pasás a otra y la conversación sigue donde quedó, sin copiar y pegar resúmenes.

Legion no reemplaza a los CLIs: los agentes, tools, subagentes y comandos los pone cada CLI oficial, y Legion los expone tal cual.

---

## Qué hace

- **Proyectos y sesiones.** Cada proyecto es una carpeta; cada sesión, una conversación con su historial. Un proyecto puede tener varias sesiones, y sesiones distintas corren en paralelo.
- **Cambio de cuenta sin perder el hilo.** La cuenta que entra recibe lo que no vio de la conversación (en texto plano, igual para cualquier CLI). Cada cuenta retoma su propia sesión del CLI cuando vuelve.
- **Varias cuentas del mismo CLI.** Perfiles aislados de Claude Code (`CLAUDE_CONFIG_DIR`) y de Codex (`CODEX_HOME`), con el login y el consumo de cada una a la vista.
- **Permisos por sesión.** Solo lectura, Puede editar o Sin preguntar, y aprobación en vivo cuando el CLI pide permiso.
- **Modelos gratis.** Trae [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) adentro: la cuenta **Gratis (FreeLLMAPI)** con el modelo `auto` junta las capas gratis de tus cuentas de agregador (OpenRouter, Groq, Cerebras, Google AI Studio…) y cambia de proveedor antes del límite.
- **APIs y agregadores.** Cualquier endpoint compatible con OpenAI (OpenRouter, Groq, DeepSeek, Mistral, Ollama local o cloud, `/v1` propio…) corre a través de OpenCode.

---

## Instalar

Bajá `Legion-Setup-<versión>.exe` de [Releases](https://github.com/Jorge-Guli/Legion/releases) y ejecutalo. Todavía no está firmado: Windows SmartScreen avisa (*Más información → Ejecutar de todas formas*). Trae la interfaz, el daemon local y FreeLLMAPI; no hace falta Node instalado. Los datos quedan en `%APPDATA%\Legion` y se conservan al desinstalar.

Necesitás al menos uno de los CLIs oficiales, instalado y con sesión iniciada:

| CLI | Para qué |
| --- | --- |
| `claude` | Claude Code (suscripción de Anthropic) |
| `codex` | Codex (suscripción de OpenAI) |
| `agy` | Antigravity (Google) |
| `opencode` | APIs, agregadores, modelos locales y la cuenta Gratis |

Legion los detecta solo (en el `PATH` y en las rutas estándar de Windows).

### Primeros pasos

1. **Agregá un proyecto** (una carpeta).
2. **Agregá una cuenta**: un perfil de Claude Code o Codex, Antigravity, o una cuenta de API con su clave.
3. **Abrí una sesión**, elegí cuenta, modelo y permisos, y escribí.

Para modelos gratis no hay nada que configurar adentro de FreeLLMAPI: sumá cuentas de agregador con su clave (le llegan solas) y usá la cuenta **Gratis (FreeLLMAPI)** con `auto`. Los proveedores que no piden clave (AI Horde, OVH, Kilo…) son opcionales y vienen apagados, porque ven tus prompts; se prenden con el lápiz de la cuenta Gratis (o el botón **Modelos gratis** del chat).

---

## Seguridad y términos de uso

- Solo se usan los **CLIs oficiales**, como procesos locales. Nada de proxies OAuth, extracción de tokens ni APIs privadas.
- Los perfiles se aíslan con las variables oficiales de cada CLI (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`).
- La configuración de OpenCode se inyecta por proceso (`OPENCODE_CONFIG_CONTENT`), sin tocar `~/.config/opencode/`.
- Las claves se guardan cifradas con AES-256-GCM y nunca salen por la API local (solo `hasApiKey`). OpenCode tampoco las ve: pasa por un proxy local con una clave efímera.
- Todo escucha solo en `127.0.0.1`.

---

## Desarrollo

Requisitos: **Node.js `>= 22.5.0`** (por `node:sqlite`; no se usan addons nativos) y **pnpm `>= 9`**.

> En Windows PowerShell 5.1 encadená comandos con `;`, no con `&&`.

```powershell
pnpm install
pnpm test        # Vitest en @legion/core
pnpm typecheck
pnpm build       # shared -> core -> desktop
pnpm dev         # app de escritorio (levanta el daemon si no corre)
pnpm dev:core    # solo el daemon: HTTP + WebSocket en http://127.0.0.1:4780
pnpm dist        # instalador: apps/desktop/release/Legion-Setup-<versión>.exe
```

Variables del daemon y la app: `LEGION_PORT` (4780), `LEGION_HOST` (127.0.0.1), `LEGION_DATA_DIR` (`%APPDATA%\Legion`). Para probar sin tocar tu instalación: `LEGION_PORT=4781` y `LEGION_DATA_DIR=<carpeta temporal>`.

### Estructura

- [`packages/shared`](packages/shared): tipos, esquemas Zod y presets de cuentas y endpoints.
- [`packages/core`](packages/core): daemon local (Hono + `ws`), SQLite con `node:sqlite`, cifrado, adaptadores de los CLIs (`adapters/`), sesiones y traspaso de contexto (`services/`), proxy de cuentas y FreeLLMAPI integrado.
- [`apps/desktop`](apps/desktop): Electron + React + Zustand + Tailwind. Habla con el daemon solo por HTTP y WebSocket.

Reglas de ingeniería en [AGENTS.md](AGENTS.md).

### Documentación

- [Arquitectura](docs/arquitectura.md): piezas, modelo de datos, un turno, adaptadores, seguridad y arranque.
- [FreeLLMAPI integrado](docs/freellmapi.md) y [Agregadores y Modelos gratis](docs/modelos-gratis.md).
- [Instalador de Windows](docs/instalador.md).
- [Permisos en vivo](docs/permisos-en-vivo.md).
- [Grafo del código (graphify)](docs/graphify.md).

### Solución de problemas

- **`Error: Electron uninstall` al correr `pnpm dev`:** pnpm salteó el postinstall de Electron. Corré:

```powershell
node apps/desktop/node_modules/electron/install.js
```
