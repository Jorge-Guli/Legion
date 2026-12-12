# FreeLLMAPI dentro de Legion

[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) (licencia MIT) es un servidor compatible con OpenAI. Junta las capas gratis de decenas de servicios (OpenRouter, Groq, Google AI Studio, Kilo, NVIDIA, Mistral, OVH…) detrás de un solo `/v1`, con un modelo `auto` que elige y cambia de proveedor solo. Lleva la cuenta del uso de cada clave (por minuto y por día) para no pasarse de los límites, y actualiza su catálogo de modelos desde freellmapi.co.

Legion lo trae adentro y lo maneja solo. El usuario no instala nada: carga sus cuentas en Legion y usa la cuenta **Gratis (FreeLLMAPI)**.

> Estado: **integrado**.
>
> - Reemplazó al pool "Modelos gratis" (migración v9).
> - Viene en el instalador de Windows ([instalador.md](instalador.md)).
> - Probado de punta a punta con opencode real, también desde la app empaquetada.

## Cómo se usa

1. Agregá cuentas de "Agregador o API" con tus claves gratis (OpenRouter, Groq, Google AI Studio, Cerebras, Mistral, NVIDIA, Hugging Face, Kilo, OpenCode Zen). Cada una le pasa su clave a FreeLLMAPI automáticamente. Dónde sacar claves y qué parte del mapa de FreeLLMAPI llega desde Legion: [Mapa de proveedores](modelos-gratis.md#mapa-de-proveedores).
2. En una sesión, elegí la cuenta **Gratis (FreeLLMAPI)** con el modelo `auto`.
3. Su configuración está en **Configuración → FreeLLMAPI** (botón ⚙ del panel izquierdo, o **Modelos gratis** en el chat). Muestra:
   - el estado;
   - qué cuentas le pasan su clave;
   - la opción de proveedores sin clave, que se aplica con Guardar cambios;
   - la versión y un botón Reiniciar.

## Proveedores sin clave (opcional)

FreeLLMAPI trae proveedores que andan sin cuenta: AI Horde, AISense, Halx, Kilo, OVH, y Keenable y Parallel para búsquedas.

**Quien los corre ve los prompts.** AI Horde, por ejemplo, es una red de voluntarios. Por eso Legion los deja **apagados** hasta que el usuario marque "Sumar proveedores que no piden clave" en Configuración → FreeLLMAPI.

- **Dónde se guarda:** la elección queda en `<dataDir>/freellmapi/settings.json`.
- **Cómo se aplica:** por la API del panel de FreeLLMAPI (`PATCH /api/keys/:id`, `POST /api/keys/keyless-available/enable`).
  - Entra con la cuenta de administración que Legion le configura, sin tocar su base y sin reiniciar.
  - Se aplica antes de aceptar turnos cada vez que arranca.
- **Instalación nueva:** FreeLLMAPI suma esos proveedores solo, después de su primera sincronización de catálogo. Mientras su ajuste `keyless_defaults` siga en `pending`, Legion los vuelve a apagar cada 5 s.
- **Sin cuentas y con la opción apagada:** la cuenta Gratis no tiene modelos, y la sección FreeLLMAPI lo avisa.
- **Solo con proveedores sin clave:** anda, pero flojo. Los CLIs mandan pedidos largos (opencode mandaba ~38.000 tokens de entrada aun para un "hola"; Qwen Code, ~8.000), y estos proveedores suelen responder 429 (OVH) o tardar más de 60 s (Kilo). Cuando FreeLLMAPI se rinde (429 o 5xx), el chat dice que ningún proveedor gratis pudo responder y qué probó, por ejemplo "Probó: kilo/kilo-auto/free (no respondió a tiempo), ovh/Qwen3.6-27B (saturado o sin cuota)". Lo arma el proxy de cuentas con el recorrido de intentos de FreeLLMAPI (`Attempt trail`), sin la palabra "timeout": Qwen reemplaza cualquier error que la tenga por "Request timeout after Ns". Si el CLI falla, la sesión muestra ese aviso del proxy en vez de su propio texto ("límite de uso", "Internal error").
- **Primero los proveedores con clave:** al arrancar FreeLLMAPI y al cambiar esta opción, Legion pasa al final de su cadena de respaldo los modelos de los proveedores sin clave (`GET`/`PUT /api/fallback` del panel; con el perfil activo, se ordena ese perfil). Conserva el orden dentro de cada grupo y lo que está prendido. Así una cuenta con clave (OpenRouter, Groq…) se prueba antes que Kilo u OVH.

Si elegís un modelo puntual y sus claves están en pausa, el turno corta y el chat lo dice, por ejemplo: "para este modelo 2 clave(s) en pausa por los límites gratis; vuelve a las 11:43. Elegí el modelo "auto"…".

## Cómo funciona

```mermaid
sequenceDiagram
  autonumber
  participant UI as Renderer
  participant API as http-server
  participant SVC as FreeLlmApiService
  participant F as FreeLLMAPI (hijo)
  participant OC as Qwen Code
  participant PX as Proxy de cuentas

  Note over SVC,F: al arrancar el daemon
  SVC->>SVC: secretos (clave de cifrado, contraseña del panel) desde freellmapi/secrets.enc
  SVC->>F: spawn server.mjs con el mismo Node del daemon<br/>HOST=127.0.0.1, PORT=libre, FREEAPI_DB_PATH,<br/>ENCRYPTION_KEY, FREEAPI_CONFIG_JSON {admin, keys, customProviders}
  F-->>SVC: settings.unified_api_key en su base, /v1/models 200
  SVC->>F: login en su panel y proveedores sin clave según el usuario
  SVC->>API: crea la cuenta "Gratis (FreeLLMAPI)" si falta (se reconoce por el preset freellmapi)

  Note over UI,F: el usuario agrega una cuenta de Groq
  UI->>API: POST /api/agents {endpointPreset: groq, apiKey}
  API->>SVC: scheduleSync() (junta cambios 1,5 s)
  SVC->>F: reinicia con la clave nueva en FREEAPI_CONFIG_JSON

  Note over OC,F: un turno con la cuenta Gratis (FreeLLMAPI)
  OC->>PX: POST /v1/accounts/:id/chat/completions (clave efímera)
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
| Aviso de claves en pausa | `freeLlmApiPause()` en `services/account-proxy.ts` |
| Modelos no disponibles fuera de la lista | `available === false` en `model-catalog.ts` |
| REST | `GET /api/freellmapi` (estado), `POST /api/freellmapi/restart`, `POST /api/freellmapi/keyless` `{enabled}` |
| Ruta del bundle en el instalador | `LEGION_FREELLMAPI_PATH` (la pone la app: `resources/freellmapi/server.mjs`) |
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
- **Sin su panel web.** Todo se maneja desde Legion. La config declarativa crea igual la cuenta de su panel (`legion@legion.local`), con una contraseña aleatoria cifrada. Eso cierra la ventana en la que cualquiera de la máquina podría reclamarla, y Legion usa esa cuenta para la API del panel.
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

- **El bundle:** arranca con `node:sqlite` en Windows y Node 26, habilita los proveedores sin clave y aplica el catálogo mensual.
- **Dentro de Legion:**
  - Arranca con el daemon y crea la cuenta.
  - Al agregar una cuenta de OpenRouter se reinicia con la clave, y la cuenta lista 58 modelos disponibles.
- **Turnos reales con opencode y `auto`:** crearon archivos en 14 a 18 s.
- **Modelo puntual en pausa:** con `gpt-oss-120b` y sus claves en pausa, el turno cortó en 8 s con el aviso detallado.
- **App empaquetada** (`win-unpacked`, sobre una copia de una base v7 real con la cuenta del pool):
  - La migración la convirtió en la cuenta Gratis.
  - En la instalación nueva, FreeLLMAPI sumó solo 7 proveedores sin clave y Legion los apagó.
  - Con el interruptor prendido aparecieron 55 modelos, y un turno real creó un archivo (74 s). Apagado, quedan apagados de nuevo.
- **Al cerrar:** cerrar la app cierra el daemon y FreeLLMAPI (no quedan procesos).

## Pendiente

- **Reiniciar cuando cambian las claves corta los turnos en curso** de la cuenta FreeLLMAPI. Ahora que Legion usa la API del panel, las claves podrían ir por ahí (`POST /api/keys`) en vez de reiniciar.
- **Términos de uso:** el proyecto se declara para "experimentación personal", y algunos servicios limitan su capa gratis a prototipos. Su README trae una tabla con los términos de cada uno.
