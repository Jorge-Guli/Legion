# Grafo del código (graphify)

`graphify-out/` tiene un grafo de conocimiento de Legion generado con [graphify](https://github.com/safishamsi/graphify). Sirve para ubicarse rápido en el código y para que un agente (Claude, Codex…) responda "qué llama a X" o "cómo llega un turno al CLI" sin recorrer todos los archivos.

| Archivo | Qué es |
| --- | --- |
| `graphify-out/graph.html` | Grafo interactivo: se abre en el navegador. |
| `graphify-out/GRAPH_REPORT.md` | Informe: nodos centrales, comunidades (áreas del código), conexiones que sorprenden y preguntas sugeridas. |
| `graphify-out/graph.json` | El grafo completo, para consultas. |

## Qué entra

- **Código** (`packages/`, `apps/`, `scripts/`): se extrae del árbol sintáctico, sin modelo de lenguaje. Cada relación es real (import, llamada, definición).
- **Documentos** (`README.md`, `README.es.md`, `AGENTS.md`, `docs/`): conceptos y relaciones extraídos por un modelo de lenguaje, marcados como `EXTRACTED`, `INFERRED` o `AMBIGUOUS` con su confianza.
- **Fuera:** lo que dice `.gitignore`, más `.graphifyignore` (el bundle generado de FreeLLMAPI en `packages/core/vendor/` y el lockfile).

## Consultar

Con graphify instalado (`uv tool install graphifyy`):

```powershell
graphify query "¿cómo llega un mensaje del chat al CLI?"
```

```powershell
graphify path "SessionService" "FreeLlmApiService"
```

```powershell
graphify explain "proxyAccountChat"
```

En Claude Code también sirve `/graphify query "<pregunta>"`.

## Actualizar

Después de cambios en el código (rápido, sin modelo de lenguaje):

```powershell
graphify update .
```

Si cambiaron los documentos, en Claude Code: `/graphify . --update` (vuelve a extraer solo lo que cambió). Para rehacerlo de cero: `/graphify .`.
