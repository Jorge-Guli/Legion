# Legion

[English](README.md) | [Español](README.es.md)

[![CI](https://github.com/Jorge-Guli/Legion/actions/workflows/ci.yml/badge.svg)](https://github.com/Jorge-Guli/Legion/actions/workflows/ci.yml)
[![Licencia: Apache 2.0](https://img.shields.io/badge/licencia-Apache%202.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Jorge-Guli/Legion?include_prereleases&label=versi%C3%B3n)](https://github.com/Jorge-Guli/Legion/releases)

> **Estado: beta.** Funciona en el día a día, pero puede tener bugs. Probalo y [contanos](https://github.com/Jorge-Guli/Legion/issues/new/choose).

**Legion** es una app de escritorio para Windows que junta tus cuentas de IA (Claude Code, Codex, Antigravity y cualquier API compatible con OpenAI) y tus conversaciones por proyecto. En cada sesión elegís la cuenta y el modelo, y los cambiás cuando quieras: si una cuenta se queda sin cupo, pasás a otra y la conversación sigue donde quedó, sin copiar y pegar resúmenes.

Legion no reemplaza a los CLIs: los agentes, tools, subagentes y comandos los pone cada CLI oficial, y Legion los expone tal cual.

---

## Qué hace

- **Proyectos y sesiones.** Cada proyecto es una carpeta; cada sesión, una conversación con su historial. Un proyecto puede tener varias sesiones, y sesiones distintas corren en paralelo. Las sesiones se listan bajo cada proyecto en el panel izquierdo; **Nueva sesión** abre un chat sin proyecto (en *Chats*, carpeta `<dataDir>/chats`). Con **Mover a…** (el ícono de carpeta al pasar el mouse) una sesión pasa a otro proyecto o queda como chat suelto: el historial viaja entero y cada CLI retoma desde la conversación en la carpeta nueva; los archivos que tocó en la carpeta vieja no se mueven.
- **Cambio de cuenta sin perder el hilo.** La cuenta que entra recibe lo que no vio de la conversación (en texto plano, igual para cualquier CLI). Cada cuenta retoma su propia sesión del CLI cuando vuelve.
- **Varias cuentas del mismo CLI.** Perfiles aislados de Claude Code (`CLAUDE_CONFIG_DIR`) y de Codex (`CODEX_HOME`), con el login y el consumo de cada una a la vista.
- **Sesiones hijas con otra cuenta.** En una sesión podés pedir en lenguaje natural que una tarea la haga otra cuenta ("en una sesión hija usá la cuenta Gratis para implementar la landing"). El modelo abre la hija, que corre en segundo plano en el mismo proyecto; cuando termina, Legion le avisa a la principal y ella te resume el resultado. Las hijas aparecen anidadas bajo su principal. Otro modelo de la misma cuenta no es una hija: eso lo resuelve el propio CLI con sus subagentes.
- **Permisos por sesión.** Solo lectura, Puede editar o Sin preguntar, y aprobación en vivo cuando el CLI pide permiso.
- **Modelos gratis.** Trae [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) adentro: la cuenta **Gratis (FreeLLMAPI)** con el modelo `auto` junta las capas gratis de tus cuentas de agregador (OpenRouter, Groq, Cerebras, Google AI Studio…) y cambia de proveedor antes del límite.
- **APIs y agregadores.** Cualquier endpoint compatible con OpenAI (OpenRouter, Groq, DeepSeek, Mistral, Ollama local o cloud, `/v1` propio…) corre con [Qwen Code](https://github.com/QwenLM/qwen-code) (Apache-2.0), que viene incluido en Legion.

---

## Instalar

Bajá `Legion-Setup-<versión>.exe` de [Releases](https://github.com/Jorge-Guli/Legion/releases) y ejecutalo. Las versiones viejas no están firmadas: Windows SmartScreen avisa (*Más información → Ejecutar de todas formas*). Los releases nuevos se firman con SignPath (ver [Firma de código](docs/firma-de-codigo.md)). Trae la interfaz, el daemon local, FreeLLMAPI y Qwen Code; no hace falta Node instalado. Los datos quedan en `%APPDATA%\Legion` y se conservan al desinstalar.

Las cuentas de API y la cuenta Gratis andan sin instalar nada más. Para usar tus suscripciones, instalá el CLI oficial e iniciá sesión:

| CLI | Para qué |
| --- | --- |
| `claude` | Claude Code (suscripción de Anthropic) |
| `codex` | Codex (suscripción de OpenAI) |
| `agy` | Antigravity (Google) |

Legion detecta solo qué CLIs están instalados (en el `PATH` y en las rutas estándar de Windows) y lo muestra en **Configuración → Cuentas**. Eso no crea cuentas: instalar un CLI o iniciar sesión en él no lo suma a Legion. Cada cuenta se agrega una vez, a mano (paso 2 de abajo).

> La primera vez que abrís Legion, sin ninguna cuenta, se crean algunas de ejemplo (Antigravity y dos perfiles de Claude Code). Después, Legion no agrega cuentas solo: si más adelante instalás Codex o iniciás sesión en otro CLI, agregá la cuenta vos.

### Primeros pasos

1. **Agregá un proyecto** (una carpeta).
2. **Agregá una cuenta** en **Configuración → Cuentas → Agregar cuenta**: un perfil de Claude Code o Codex, Antigravity, o una cuenta de API con su clave.
   - **Codex:** dejá vacío el directorio (`CODEX_HOME`) para usar el login que ya tenés en `~/.codex`. Con un directorio propio es un perfil aparte: el botón **Iniciar sesión OAuth** abre una terminal con `codex login` para ese perfil.
   - **Claude Code:** el directorio (`CLAUDE_CONFIG_DIR`) elige el perfil: `~/.claude` es el de siempre; otro directorio es otra cuenta.
3. **Abrí una sesión**, elegí cuenta, modelo y permisos, y escribí.

Para modelos gratis no hay nada que configurar adentro de FreeLLMAPI: sumá cuentas de agregador con su clave (le llegan solas) y usá la cuenta **Gratis (FreeLLMAPI)** con `auto`. Los proveedores que no piden clave (AI Horde, OVH, Kilo…) son opcionales y vienen apagados, porque ven tus prompts; se prenden en **Configuración → FreeLLMAPI** (botón ⚙, o **Modelos gratis** en el chat).

---

## Seguridad y términos de uso

- Solo se usan los **CLIs oficiales**, como procesos locales. Nada de proxies OAuth, extracción de tokens ni APIs privadas.
- Los perfiles se aíslan con las variables oficiales de cada CLI (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`).
- Qwen Code recibe el endpoint por variables de entorno de cada proceso y guarda lo suyo en `%APPDATA%\Legion\qwen`, sin tocar `~/.qwen/`.
- Las claves se guardan cifradas con AES-256-GCM y nunca salen por la API local (solo `hasApiKey`). Qwen Code tampoco las ve: pasa por un proxy local con una clave efímera.
- Todo escucha solo en `127.0.0.1`.

---

## Contribuir

Legion es abierto y se construye con la comunidad. Podés:

- **Probarlo y reportar bugs** en [Issues](https://github.com/Jorge-Guli/Legion/issues/new/choose).
- **Proponer ideas o hacer preguntas** en [Discussions](https://github.com/Jorge-Guli/Legion/discussions).
- **Mandar código o documentación**: empezá por los issues [`good first issue`](https://github.com/Jorge-Guli/Legion/labels/good%20first%20issue).

Leé la [guía para contribuir](CONTRIBUTING.es.md) y el [Código de Conducta](CODIGO_DE_CONDUCTA.md). Las vulnerabilidades se reportan en privado: ver [SECURITY.es.md](SECURITY.es.md).

---

## Desarrollo

Requisitos: **Node.js `>= 22.5.0`** (por `node:sqlite`; no se usan addons nativos) y **pnpm `>= 9`**.

> En Windows PowerShell 5.1 encadená comandos con `;`, no con `&&`.

```powershell
pnpm install
pnpm qwen       # baja Qwen Code a packages/core/vendor/qwen (una vez)
pnpm test        # Vitest en @legion/core
pnpm typecheck
pnpm build       # shared -> core -> desktop
pnpm dev         # compila shared y core, y abre la app (levanta el daemon si no corre)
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
- [FreeLLMAPI integrado](docs/freellmapi.md) y [Agregadores y Modelos gratis](docs/modelos-gratis.md), con el [mapa de proveedores gratis](docs/modelos-gratis.md#mapa-de-proveedores) de FreeLLMAPI.
- [Instalador de Windows](docs/instalador.md) y [firma de código](docs/firma-de-codigo.md) (política de firma y releases).
- [Permisos en vivo](docs/permisos-en-vivo.md).
- [CLI candidatos para las cuentas de API](docs/cli-candidatos.md): requisitos y evaluaciones (DeepSeek Harness).
- [Grafo del código (graphify)](docs/graphify.md).

### Solución de problemas

- **`Error: Electron uninstall` al correr `pnpm dev`:** falta el binario de Electron (Electron 45 lo baja al primer uso y `pnpm dev` lo pide antes de arrancar). Si igual aparece, corré:

```powershell
node apps/desktop/node_modules/electron/install.js
```

---

## Licencia

Legion se distribuye bajo la [Licencia Apache 2.0](LICENSE). Incluye software de terceros con sus propias licencias (FreeLLMAPI, MIT; Qwen Code, Apache-2.0; y otros): ver [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
