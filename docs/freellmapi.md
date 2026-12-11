# FreeLLMAPI dentro de Legion

[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) (licencia MIT) es un servidor compatible con OpenAI. Junta las capas gratis de decenas de servicios (OpenRouter, Groq, Google AI Studio, Kilo, NVIDIA, Mistral, OVH…) detrás de un solo `/v1`, con un modelo `auto` que elige y cambia de proveedor solo. Lleva la cuenta del uso de cada clave (por minuto y por día) para no pasarse de los límites, y actualiza su catálogo de modelos desde freellmapi.co.

Legion lo trae adentro y lo maneja solo. El usuario no instala nada: carga sus cuentas en Legion y usa la cuenta **Gratis (FreeLLMAPI)**.

> Estado: **prototipo**. Probado de punta a punta con opencode real y una clave de OpenRouter. Falta decidir si reemplaza al pool "Modelos gratis" y cómo se empaqueta en el instalador.

## Cómo se usa

1. Agregá cuentas de "Agregador o API" con tus claves gratis (OpenRouter, Groq, Google AI Studio, Cerebras, Mistral, NVIDIA, Hugging Face, Kilo, OpenCode Zen). Cada una le pasa su clave a FreeLLMAPI automáticamente.
2. En una sesión, elegí la cuenta **Gratis (FreeLLMAPI)** con el modelo `auto`. Aunque no cargues ninguna clave, usa proveedores que no la piden (OVH, Kilo y otros).
3. El panel **Modelos gratis** muestra arriba la tarjeta **FreeLLMAPI**: estado, de qué servicios hay claves, versión y un botón Reiniciar.

Si elegís un modelo puntual y sus claves están en pausa, el turno corta y el chat lo dice, por ejemplo: "para este modelo 2 clave(s) en pausa por los límites gratis; vuelve a las 11:43. Elegí el modelo "auto"…".

## Cómo funciona

```mermaid
sequenceDiagram
  autonumber
  participant UI as Renderer
  participant API as http-server
  participant SVC as FreeLlmApiService
  participant F as FreeLLMAPI (hijo)
  participant OC as opencode
  participant PX as Proxy de cuentas

  Note over SVC,F: al arrancar el daemon
  SVC->>SVC: secretos (clave de cifrado, contraseña del panel) desde freellmapi/secrets.enc
  SVC->>F: spawn node server.mjs<br/>HOST=127.0.0.1, PORT=libre, FREEAPI_DB_PATH,<br/>ENCRYPTION_KEY, FREEAPI_CONFIG_JSON {admin, keys, customProviders}
  F-->>SVC: settings.unified_api_key en su base, /v1/models 200
  SVC->>API: crea la cuenta "Gratis (FreeLLMAPI)" si falta

  Note over UI,F: el usuario agrega una cuenta de Groq
  UI->>API: POST /api/agents {endpointPreset: groq, apiKey}
  API->>SVC: scheduleSync() (junta cambios 1,5 s)
  SVC->>F: reinicia con la clave nueva en FREEAPI_CONFIG_JSON

  Note over OC,F: un turno con la cuenta Gratis (FreeLLMAPI)
  OC->>PX: POST /v1/accounts/legion-freellmapi/chat/completions (clave efímera)
  PX->>SVC: resolveEndpoint → endpoint() = {127.0.0.1:puerto/v1, clave única}
  PX->>F: reenvía el pedido
  F-->>PX: respuesta (o 429 con retryAtMs)
  PX-->>OC: respuesta, o 400 con el aviso en castellano
```

### Piezas

| Pieza | Dónde |
| --- | --- |
| Bundle del servidor | `packages/core/vendor/freellmapi/server.mjs`, con `VERSION.json` (versión y commit de origen) y `LICENSE` |
| Script que lo arma | `scripts/build-freellmapi.mjs` |
| Proceso hijo, claves, cuenta | `packages/core/src/services/freellmapi-service.ts` (`FreeLlmApiService`) |
| URL y clave al día por cuenta | `resolveEndpoint` en `packages/core/src/index.ts` |
| Aviso de claves en pausa | `freeLlmApiPause()` en `free-router-service.ts` |
| Modelos no disponibles fuera de la lista | `available === false` en `model-catalog.ts` |
| REST | `GET /api/freellmapi` (estado), `POST /api/freellmapi/restart` |
| Interfaz | `apps/desktop/src/renderer/src/components/FreeLlmApiCard.tsx` |
| Test | `packages/core/src/__tests__/freellmapi.test.ts` (con un FreeLLMAPI falso, sin red) |

### Qué cuenta le pasa qué a FreeLLMAPI

| Preset de la cuenta en Legion | Plataforma en FreeLLMAPI |
| --- | --- |
| `openrouter` | `openrouter` |
| `groq` | `groq` |
| `cerebras` | `cerebras` |
| `google_ai_studio` | `google` |
| `nvidia_nim` | `nvidia` |
| `mistral` | `mistral` |
| `huggingface` | `huggingface` |
| `kilocode` | `kilo` |
| `opencode_zen` | `opencode` |
| `ollama`, `custom` | endpoint propio (`customProviders`) |

`deepseek`, `github_models` y `ollama_cloud` no se pasan: no tienen plataforma equivalente clara, o su capa gratis no es para este uso.

La config declarativa de FreeLLMAPI agrega y actualiza claves, pero no las borra. Por eso Legion guarda (cifradas, en `freellmapi/pushed.enc`) las claves que ya le pasó. Cuando una deja de estar (cuenta borrada o clave cambiada), la manda con `enabled: false`.

## Decisiones

- **No se reescribe ni se modifica FreeLLMAPI.** Se empaqueta tal cual con esbuild. El proyecto cambia todas las semanas; actualizarlo es volver a correr el script.
- **`node:sqlite` en vez de `better-sqlite3`.** FreeLLMAPI usa `better-sqlite3` (módulo nativo) salvo en Android, donde ya trae un adaptador para `node:sqlite`. Legion no admite módulos nativos (AGENTS.md §1), así que el script cambia esa elección al empaquetar. Si el código de FreeLLMAPI cambia en ese punto, el script falla con un mensaje claro en vez de empaquetar algo roto. Lo ideal es proponerle al proyecto una variable para elegir el driver.
- **Sin `sharp`.** Solo se usa para imágenes, siempre con `import()` dinámico y manejo de error. El chat de texto y las herramientas no lo necesitan.
- **Sin su panel web.** Todo se maneja desde Legion. La config declarativa crea igual la cuenta de su panel, con una contraseña aleatoria cifrada, para cerrar la ventana en la que cualquiera de la máquina podría reclamarla.
- **La clave única se lee de su base** (`settings.unified_api_key`), porque FreeLLMAPI solo la muestra en su panel. Es un detalle interno: revisarlo al actualizar el bundle.
- **Solo en 127.0.0.1.** Por defecto FreeLLMAPI escucha en toda la red (`::`); Legion le fuerza `HOST=127.0.0.1`.

## Actualizar el bundle

```powershell
git -C ..\freellmapi pull
```

```powershell
npm --prefix ..\freellmapi install
```

```powershell
node scripts/build-freellmapi.mjs ..\freellmapi
```

Después: `pnpm test` y una prueba real (ver abajo). El commit de origen queda en `packages/core/vendor/freellmapi/VERSION.json`.

## Probar sin tocar el Legion real

```powershell
$env:LEGION_PORT='4781'; $env:LEGION_DATA_DIR="$env:TEMP\legion-prueba"; node packages/core/dist/cli.js
```

```powershell
Invoke-RestMethod http://127.0.0.1:4781/api/freellmapi
```

## Probado

- El bundle arranca con `node:sqlite` en Windows y Node 26, habilita los proveedores sin clave y aplica el catálogo mensual.
- Dentro de Legion: arranca con el daemon y crea la cuenta. Al agregar una cuenta de OpenRouter se reinicia con la clave, y la cuenta lista 58 modelos disponibles.
- Turnos reales con opencode y `auto`: crearon archivos en 14 a 18 s.
- Con un modelo puntual (`gpt-oss-120b`) con claves en pausa, el turno cortó en 8 s con el aviso detallado.
- Al cerrar el daemon, FreeLLMAPI se cierra con él.

## Pendiente

- **Empaquetado en el instalador de Electron:** hoy el daemon corre desde `packages/core/dist` con el `node` del sistema, y el bundle va en `packages/core/vendor`.
- **Reiniciar cuando cambian las claves corta los turnos en curso** de la cuenta FreeLLMAPI. Mejor sería esperar a que no haya turnos, o usar su API de claves en vez de reiniciar.
- **Decidir qué hacer con "Modelos gratis":** con FreeLLMAPI queda repetido.
- **Términos de uso:** el proyecto se declara para "experimentación personal", y algunos servicios limitan su capa gratis a prototipos. Su README trae una tabla con los términos de cada uno.
