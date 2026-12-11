# Agregadores, APIs y Modelos gratis

Legion puede usar modelos de agregadores y APIs compatibles con OpenAI (`/v1`): OpenRouter, Kilo, HuggingFace, Groq, Cerebras, Google AI Studio, GitHub Models, NVIDIA NIM, Mistral, DeepSeek, Ollama, OpenCode Zen o cualquier servidor propio.

Estos modelos corren con [Qwen Code](https://github.com/QwenLM/qwen-code) (Apache-2.0), que viene dentro de Legion. Legion le pasa la conexión por variables de entorno de cada proceso (`OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`) y le da una carpeta propia (`<dataDir>/qwen`), sin tocar `~/.qwen`. Versiones anteriores usaban opencode: la base v10 pasó esas cuentas a Qwen, y cada conversación sigue con el historial como contexto. Por eso los permisos en vivo, las preguntas, el menú de comandos y el botón Detener funcionan igual que con los otros CLI.

**Modelos gratis** es el FreeLLMAPI que viene dentro de Legion. Junta las capas gratis de todas tus cuentas en un solo `auto` y cambia de proveedor antes de llegar al límite. Ver [freellmapi.md](freellmapi.md).

> FreeLLMAPI reemplazó al pool "Modelos gratis" de versiones anteriores (base v9).
>
> - La cuenta del pool pasó a ser la cuenta **Gratis (FreeLLMAPI)**, y sus sesiones siguen, con el modelo `auto`.
> - Se fueron el botón "Sumar a Modelos gratis", la estrategia y las prioridades: FreeLLMAPI rota solo.

## Uso

1. **Agregar cuenta → Agregador o API (/v1).**
   - Elegís el servicio, cargás tu clave y tocás "Detectar modelos".
   - Legion muestra cuántos modelos hay y cuántos son gratis.
   - Como modelo por defecto de la cuenta usa el primero gratis que admite herramientas.
2. **Elegir el modelo en la sesión.**
   - El selector lista los modelos de esa cuenta y marca cuáles son gratis y cuáles no admiten herramientas. "Solo gratis" filtra la lista.
   - Si el modelo elegido no admite herramientas, Legion avisa que no va a poder editar archivos ni correr comandos.
   - Si el modelo ya no está en la lista del servicio, también avisa.
3. **O usar la cuenta Gratis (FreeLLMAPI) con `auto`.**
   - La clave de cada cuenta de agregador le llega sola a FreeLLMAPI.
   - Si un servicio se queda sin cuota, pasa a otro.

## Cuándo un modelo es gratis

- El servicio informa precio 0 para la entrada y la salida (OpenRouter, Kilo). Si el servicio informa precio, manda el precio.
- El id termina en `:free` o `-free`.
- Si el servicio no informa precio:
  - el proveedor tiene tier gratuito (FreeLLMAPI, Groq, Cerebras, Google AI Studio, GitHub Models, NVIDIA NIM, Mistral, Ollama Cloud);
  - o el modelo es local (Ollama, `localhost`).

## Tamaño de cada pedido

Los modelos gratis tienen poca cuota, así que Legion achica lo que Qwen manda en cada pedido (`QWEN_SETTINGS` en `adapters/qwen.ts`):

- **Sin las skills del usuario** (`~/.claude`, `~/.agents`…): solo su lista eran ~25.000 tokens por pedido. Quedan las del proyecto.
- **Sin memoria automática:** sumaba un segundo pedido al modelo en cada turno.
- **Modo "Puede editar" = `auto-edit`:** el modo `auto` de Qwen consulta al modelo para decidir cada permiso (más pedidos).

Medido con un "hola": ~8.000 tokens y un solo pedido, contra ~34.000 de opencode.

Si un modelo admite herramientas se toma de `supported_parameters` cuando el servicio lo informa. Si no lo informa, queda como desconocido.

## Errores del servicio: cortar, no colgarse

opencode, el CLI de versiones anteriores, reintentaba para siempre un 429 o un 5xx, y cualquier error que dijera "rate limit", "too many requests" u "overloaded". Con un modelo gratis saturado, el turno quedaba colgado sin aviso.

Por eso al CLI no se le pasa la URL del servicio. Las cuentas con endpoint, incluida la de FreeLLMAPI, le pasan el proxy de cuentas del daemon, `/v1/accounts/:id/chat/completions` (`services/account-proxy.ts`):

- **La clave real no sale del daemon:**
  - Legion reenvía el pedido con la clave real de la cuenta.
  - Qwen Code recibe una clave efímera que se genera al arrancar el daemon. Nadie sin esa clave efímera puede usar la cuenta.
  - En la cuenta de FreeLLMAPI, la URL real cambia con el puerto en que arrancó, y el proxy la resuelve en cada pedido.
- **Los cortes no se reintentan:** ante 429, 401, 403, 5xx o un error de red, Legion responde 400 con un mensaje propio en castellano, sin el texto del servicio. Qwen no lo reintenta (un solo pedido, corta en ~1 s) y el turno termina.
- **El chat muestra el motivo:** el CLI no cuenta por ACP por qué terminó, así que el chat muestra el que guardó el proxy. Por ejemplo:
  - "el modelo X está saturado o sin cuota por ahora (HTTP 429). Elegí otro modelo, esperá un rato o usá la cuenta "Gratis (FreeLLMAPI)"".
  - Con FreeLLMAPI: "para este modelo 2 clave(s) en pausa por los límites gratis; vuelve a las 11:43".

## Claves

- Las claves de las cuentas se guardan cifradas con `SecretBox` (AES-256-GCM, `<dataDir>/.legion.key`).
- Las que versiones anteriores guardaron en texto plano se cifran al arrancar.
- La API nunca devuelve la clave: solo `hasApiKey`.

## Probado

- **Catálogo:** OpenRouter real sin clave listó 474 modelos, 14 gratis, con la marca de herramientas.
- **Turnos con clave:** OpenRouter con clave real (límite de gasto $0) listó 435 modelos, 14 gratis. Hubo turnos reales con `nvidia/nemotron-3.5-lightning:free`.
- **Proxy de cuentas con opencode real:** un modelo con 429 corta el turno en ~10 s con el aviso, en vez de colgarse.
- **Qwen Code real con Ollama local** (`gemma4:12b`): crea archivos sin preguntar en "Puede editar", pide permiso por Legion para los comandos y retoma la conversación en el turno siguiente. Ante un 400 del proxy hace un solo pedido y corta.

No se probó con claves reales de Kilo ni Groq.

Otros CLI evaluados para reemplazar a Qwen, y cuándo revisarlos: [CLI candidatos](cli-candidatos.md).
