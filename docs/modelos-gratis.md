# Agregadores, APIs y Modelos gratis

Legion puede usar modelos de agregadores y APIs compatibles con OpenAI (`/v1`): OpenRouter, Kilo, HuggingFace, Groq, Cerebras, Google AI Studio, GitHub Models, NVIDIA NIM, Mistral, DeepSeek, Ollama, OpenCode Zen o cualquier servidor propio. Estos modelos corren con opencode por detrás. Legion le pasa la conexión en memoria con `OPENCODE_CONFIG_CONTENT`, sin tocar `~/.config/opencode`. Por eso funcionan igual que con los otros CLI los permisos en vivo, las preguntas, el menú de comandos y el botón Detener.

> Legion también trae **FreeLLMAPI** integrado, que junta las capas gratis de todas tus cuentas (y de proveedores sin clave) en un solo `auto` y cambia de proveedor antes de llegar al límite. Ver [freellmapi.md](freellmapi.md). El pool de esta página sigue disponible mientras se decide si FreeLLMAPI lo reemplaza.

## Uso

1. **Agregar cuenta → Agregador o API (/v1).** Elegís el servicio, cargás tu clave y tocás "Detectar modelos". Legion muestra cuántos modelos hay y cuántos son gratis. Como modelo por defecto de la cuenta usa el primero gratis que admite herramientas.
2. **Elegir el modelo en la sesión.** El selector lista los modelos de esa cuenta y marca cuáles son gratis y cuáles no admiten herramientas. "Solo gratis" filtra la lista. Si el modelo elegido no admite herramientas, Legion avisa que no va a poder editar archivos ni correr comandos. Si el modelo ya no está en la lista del servicio, también avisa.
3. **Sumar a Modelos gratis.** El botón suma el modelo elegido al pool. La primera vez crea la cuenta "Modelos gratis".
4. **Usar la cuenta Modelos gratis.** Con el modelo `auto`, el pool prueba los modelos en orden: por prioridad, el más rápido o el menos usado, según la estrategia del panel. También se puede elegir un modelo puntual del pool.

## Cuándo un modelo es gratis

- El servicio informa precio 0 para la entrada y la salida (OpenRouter, Kilo). Si el servicio informa precio, manda el precio.
- El id termina en `:free` o `-free`.
- Si el servicio no informa precio: el proveedor tiene tier gratuito (Groq, Cerebras, Google AI Studio, GitHub Models, NVIDIA NIM, Mistral, Ollama Cloud), o el modelo es local (Ollama, `localhost`).

Si un modelo admite herramientas se toma de `supported_parameters` cuando el servicio lo informa. Si no lo informa, queda como desconocido.

## Pool y cambio automático

- Cada modelo del pool apunta a su cuenta (`router_providers.agent_id`, base v8). Usa la URL y la clave actuales de la cuenta: si cambiás la clave, el pool usa la nueva. Si borrás la cuenta, sus modelos salen del pool.
- **Sin cuota o con error:** 429, 401, 403, 5xx o un error de red. El modelo queda en pausa (con 429, lo que diga `Retry-After`) y se prueba el siguiente.
- **El modelo no sirve para ese pedido:** 404, o 400 por herramientas, como "No endpoints found that support tool use". Se prueba el siguiente sin poner en pausa el modelo.
- El pool corre en el mismo daemon (`/v1/chat/completions`). La cuenta usa siempre el puerto real del daemon.
- **Si no responde ninguno**, o todos están en pausa, el turno termina con un aviso en el chat (qué falló y a qué hora vuelve el primero).

## Errores del servicio: cortar, no colgarse

opencode reintenta para siempre un 429 o un 5xx, y también cualquier error cuyo texto diga "rate limit", "too many requests" u "overloaded". Con un modelo gratis saturado, el turno quedaba colgado sin aviso.

Por eso las cuentas de agregador no le pasan a opencode la URL del servicio sino el proxy de cuentas del daemon, `/v1/accounts/:id/chat/completions`:

- Legion reenvía el pedido con la clave real de la cuenta. opencode recibe una clave efímera que se genera al arrancar el daemon, así que la clave real no sale del daemon y nadie sin esa clave efímera puede usar la cuenta.
- Ante 429, 401, 403, 5xx o un error de red, Legion responde 400 con un mensaje propio en castellano, sin el texto del servicio. opencode no lo reintenta y el turno termina.
- Como opencode no cuenta por ACP por qué terminó, el chat muestra el motivo que guardó el proxy, por ejemplo: "el modelo X está saturado o sin cuota por ahora (HTTP 429). Elegí otro modelo, esperá un rato o usá la cuenta Modelos gratis".

El pool hace lo mismo cuando se queda sin modelos.

## Claves

Las claves de las cuentas se guardan cifradas con `SecretBox` (AES-256-GCM, `<dataDir>/.legion.key`), igual que las del pool. Las claves que versiones anteriores guardaron en texto plano se cifran al arrancar. La API nunca devuelve la clave: solo `hasApiKey`.

## Probado

- OpenRouter real sin clave: 474 modelos, 14 gratis, con la marca de herramientas.
- Ollama local por el pool, con opencode, en sesiones de Legion: crear archivos con `auto` y con el modelo explícito.
- Cambio automático real: OpenRouter sin clave dio 401, quedó en pausa y respondió Ollama.

- OpenRouter con clave real (límite de gasto $0): 435 modelos, 14 gratis. Turnos reales con `nvidia/nemotron-3.5-lightning:free`. En el pool, `gemma-4-31b-it:free` dio 429, quedó en pausa y respondió nemotron.
- Proxy de cuentas con opencode real: un modelo con 429 corta el turno en ~10 s con el aviso, en vez de colgarse. Lo mismo con el pool sin modelos que respondan, o con todos en pausa.

No se probó con claves reales de Kilo ni Groq.
