# CLI candidatos para las cuentas de API

Las cuentas con endpoint (agregadores, Ollama, FreeLLMAPI) corren con un CLI que viene dentro de Legion. Hoy es [Qwen Code](modelos-gratis.md). Este documento registra los CLI evaluados como reemplazo, con qué versión, qué se midió y qué tendría que cambiar para reconsiderarlos.

## Requisitos para entrar en Legion

Un CLI candidato tiene que cumplir todo esto:

1. **Licencia abierta** que permita redistribuirlo dentro del instalador.
2. **Sin addons nativos** que compilar o cargar (AGENTS.md §1). Se acepta un ejecutable suelto, como `rg.exe`.
3. **Corre con el Node de Electron** de Legion (`process.execPath` + `ELECTRON_RUN_AS_NODE=1`, AGENTS.md §8), sin un Node aparte.
4. **ACP por stdio**, con:
   - permisos en vivo (`session/request_permission`);
   - retomar la sesión (`session/load` o `session/resume`);
   - modos para plan, auto y bypass, o algo equivalente.
5. **Endpoint por variables de entorno del proceso** (o por un archivo propio en `<dataDir>`), sin tocar la configuración global del usuario.
6. **Pedidos chicos:** se mide un "hola" con un solo pedido. Referencia actual: ~31,6k caracteres (~8k tokens) con Qwen.
7. **No reintenta los errores:** ante un 400 del proxy de cuentas hace un solo pedido y corta.
8. **Tamaño razonable** dentro del instalador. Qwen suma ~140 MB.

## Comparación

Medido con `gemma4:12b` en Ollama local, pasando por un proxy que registra cada pedido.

| | Qwen Code 0.29.9 (elegido) | DeepSeek Harness 0.2.2-rc.5 | opencode (anterior) |
|---|---|---|---|
| Licencia | Apache-2.0 | MIT | MIT |
| Pedido por "hola" | 31,6k caracteres (~8k tokens) | 26,9k caracteres (~6,7k tokens), con las skills de usuario apagadas | ~137k caracteres (~34k tokens) |
| Error 400 del proxy | 1 pedido, ~1,1 s | 1 pedido, ~0,2 s, con el mensaje del proxy | reintentaba |
| Retomar sesión | `session/load` (cwd exacto) | `session/resume` | ✅ |
| Permisos en vivo | por herramienta (`auto-edit`) | solo para salir del sandbox | por herramienta |
| Modos por ACP | plan, default, auto-edit, yolo | ninguno (`session/set_mode` → -32601) | ✅ |
| Addons nativos | ninguno (solo `rg.exe`) | varios (ver abajo) | — |
| Node de Electron 45.6.1 | ✅ | ❌ | ✅ |
| Tamaño instalado | ~140 MB | ~1,1 GB (670 paquetes) | — |

## DeepSeek Harness (`@deepseek-ai/dsh`)

- **Evaluado:** 2026-12-11, versión `0.2.2-rc.5` (dist-tag `latest`; también hay `0.3.0-alpha.1`).
- **Repo oficial:** [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness), MIT. Todavía es versión preliminar.
- **Veredicto:** no sirve por ahora. Es el pedido más chico medido y su ACP funciona bien, pero no corre dentro de Legion.

### Lo que lo descarta

1. **No arranca con el Node de Electron.** `node-addon-require-builtin` (lo usa `dsh-app-boot`) solo acepta ciertas versiones de Electron. Con Electron 45.6.1 (Node 24.23.0) falla así:
   ```
   dsh: host preparation failed: node-addon-require-builtin unsupported: Unsupported/no-context
   (unsupported Electron runtime fingerprint: Node 24.23.0, V8 15.6.75.95-electron...
   (supported Electron versions: 43.0.0, 44.0.0, 44.7.0, 44.11.5, 45.0.0-alpha.6))
   ```
   Pide además Node `>=24.9.0`. Usarlo obligaría a meter un Node aparte en el instalador (rompe AGENTS.md §8) o a fijar Electron en una versión que acepte.
2. **Addons nativos** (rompe AGENTS.md §1). Vienen precompilados, sin compilar:
   - `node-addon-require-builtin` (N-API, accede a módulos internos de Node);
   - `node-pty`, `sharp`, `koffi`, `sherpa-onnx`;
   - LibreOffice (`dsoffice.exe`).
3. **Cambia los permisos de Windows de la carpeta del proyecto y no los deshace.** Su sandbox (`dsh-sandbox-windows-acl`) agrega a la raíz del proyecto:
   - una etiqueta de integridad baja;
   - una denegación de borrar hijos para "Todos";
   - un SID propio con permiso de escritura.

   `dispose()` los deja puestos a propósito, como caché entre sesiones. Se ve con `icacls <carpeta>`.
4. **Tamaño:** ~1,1 GB instalado, contra ~140 MB de Qwen.

### Lo que anda bien

- **ACP estándar.** El perfil se arranca con `dsh --profile acp`. Ofrece `session/new`, `session/resume`, `session/list`, `session/close` y `session/set_config_option` (modelo y esfuerzo de razonamiento). El `acp-client.ts` de Legion ya usa `session/resume` cuando el CLI lo anuncia.
- **Pedido chico:** ~26,9k caracteres por "hola", apagando las skills de usuario.
  - `skill-filesystem.agentsHome` (o `DSH_AGENTS_HOME`) en una carpeta vacía apaga las de `~/.agents`. Con ellas el pedido pesa ~46,5k.
  - Lleva 23 herramientas (~21,6k caracteres): goal, subagent, workflow, pwsh, etc.
- **Errores:** un 400 del proxy termina el turno con `-32603` y el texto del proxy, con un solo pedido.
- **Sandbox como el de Codex.** Escribe libre dentro del proyecto y pide `session/request_permission` para salir de él. El pedido llega solo con `toolCallId`: el título sale del `tool_call` previo, que Legion ya guarda.
- **Niveles de permiso** por la variable `DSH_PERMISSION_MODE`. Equivalencias posibles en Legion:
  - plan → `read-only`;
  - auto → `workspace-write`;
  - bypass → `danger-full-access`.
- **Sesión:** retomó la conversación y recordó el archivo creado en el turno anterior.
- **Telemetría:** `DSH_TELEMETRY_MODE` (por defecto `FEEDBACK_ONLY`).

### Cómo apuntarlo a un endpoint

DeepSeek Harness no lee `OPENAI_BASE_URL`. El endpoint se declara con un parche de configuración (`--patch`). La clave sale de la variable que nombra `apiKeyEnv`.

```yaml
- id: llm-pi-ai
  config:
    providers:
      legion:
        displayName: Legion
        api: openai-completions
        baseURL: http://127.0.0.1:4780/v1/accounts/<id>
        apiKeyEnv: LEGION_KEY
        models:
          - id: <modelo>
            contextWindow: 131072
            maxTokens: 8192
            reasoningEfforts: false
- id: agent-default-model
  config: { provider: legion, model: <modelo> }
- id: acp
  config: { provider: legion, model: <modelo> }
- id: skill-filesystem
  config:
    agentsHome: <dataDir>/dsh/agents   # carpeta vacía: sin skills de ~/.agents
```

Se arranca con `DSH_HOME=<dataDir>/dsh`, `LEGION_KEY=<proxyToken>` y `dsh --profile acp --patch <archivo>`.

### Cuándo volver a evaluarlo

Vale la pena repetir la prueba si una versión nueva cumple esto:

- arranca con el Electron que usa Legion, o `node-addon-require-builtin` pasa a ser opcional;
- deja afuera los addons nativos con `--omit=optional` (como Qwen), o se puede armar un perfil mínimo sin ellos;
- hay una versión estable, no `rc` ni `alpha`.

Los cambios de permisos en la carpeta (punto 3) son de diseño y no van a desaparecer. Antes de adoptarlo hay que decidir si se aceptan o si se corre siempre con `danger-full-access` y se deja el control a los permisos en vivo de Legion.

### Cómo repetir la prueba

Usar siempre una carpeta temporal, nunca un proyecto real: el sandbox le cambia los permisos.

```powershell
New-Item -ItemType Directory C:\temp\dsh; Set-Location C:\temp\dsh
'{"name":"dstest","private":true}' | Set-Content package.json
npm install @deepseek-ai/dsh@<versión> --ignore-scripts --no-audit --no-fund
node node_modules/@deepseek-ai/dsh/lib/bin.js --profile acp --help
```

Después:

1. **Electron:** correrlo con `ELECTRON_RUN_AS_NODE=1` y `apps/desktop/node_modules/electron/dist/electron.exe` en lugar de `node`. Es el primer filtro.
2. **Medición:** conectarlo por ACP con el parche de arriba apuntando a un proxy que registre los pedidos, delante de Ollama. Medir un "hola", un turno con un archivo y un comando, la sesión retomada, una escritura fuera del proyecto y un servidor que siempre responde 400.
3. **Revisar:** `npm view @deepseek-ai/dsh engines dependencies` y los `.node` / `.exe` que quedan en `node_modules`.

## Otros CLI comunitarios (no evaluados)

- [DeepSeek-TUI](https://knightli.com/en/2026/05/08/deepseek-tui-terminal-coding-agent/): agente de terminal en Rust (`cargo install deepseek-tui-cli`). Es un binario nativo por plataforma y no tiene ACP documentado.
- [Deep Code CLI](https://www.verdent.ai/guides/deep-code-cli-review) (`@vegamo/deepcode-cli`): CLI de npm que se configura en `~/.deepcode/settings.json`. Es comunitario, no de DeepSeek.
