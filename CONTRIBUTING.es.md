# Cómo contribuir a Legion

[English](CONTRIBUTING.md) | [Español](CONTRIBUTING.es.md)

¡Gracias por querer sumarte! Legion está en beta y toda ayuda sirve: probarlo, reportar bugs, proponer ideas, mejorar la documentación o mandar código.

Los issues, discusiones y pull requests se pueden escribir en **español o inglés**.

Al participar aceptás el [Código de Conducta](CODIGO_DE_CONDUCTA.md).

## Formas de ayudar

- **Probar y reportar bugs.** Bajá el instalador de [Releases](https://github.com/Jorge-Guli/Legion/releases) y abrí un [issue de bug](https://github.com/Jorge-Guli/Legion/issues/new/choose) con los pasos para reproducirlo.
- **Proponer mejoras.** Para ideas chicas y concretas, abrí un issue de mejora. Para ideas grandes o preguntas, usá [Discussions](https://github.com/Jorge-Guli/Legion/discussions) antes de escribir código.
- **Documentación.** Correcciones, ejemplos y traducciones del README o de `docs/`.
- **Código.** Mirá los issues con la etiqueta [`good first issue`](https://github.com/Jorge-Guli/Legion/labels/good%20first%20issue) o [`help wanted`](https://github.com/Jorge-Guli/Legion/labels/help%20wanted). Comentá en el issue que lo tomás para no duplicar trabajo.

**Vulnerabilidades de seguridad:** no abras un issue público. Seguí [SECURITY.es.md](SECURITY.es.md).

## Preparar el entorno

Requisitos:

- Windows 10/11 (Legion es una app de Windows; el daemon y los tests también corren en otros sistemas, pero la app y el instalador se prueban en Windows).
- **Node.js `>= 22.5.0`** (usa `node:sqlite`).
- **pnpm `>= 9`** (`npm install -g pnpm` o `corepack enable`).
- Git.

```powershell
git clone https://github.com/<tu-usuario>/Legion.git
cd Legion
pnpm install
pnpm qwen
pnpm dev
```

`pnpm qwen` baja Qwen Code a `packages/core/vendor/qwen` (una sola vez); hace falta para correr turnos reales con cuentas de API, no para los tests.

`pnpm dev` compila `@legion/shared` y el daemon (`@legion/core`) antes de abrir la app, y la primera vez baja el binario de Electron (Electron 45 ya no lo baja al instalar). Cada `pnpm dev` usa tu código del daemon recién compilado.

Si ya hay un Legion abierto (por ejemplo el instalado), `pnpm dev` usa **ese** daemon en el puerto 4780 en lugar del tuyo, y tus cambios del daemon no se ven. Para eso, y para no tocar tus datos, usá otro puerto y otra carpeta de datos:

```powershell
$env:LEGION_PORT = "4781"; $env:LEGION_DATA_DIR = "$env:TEMP\legion-dev"; pnpm dev
```

Si igual aparece `Error: Electron uninstall`, corré `node apps/desktop/node_modules/electron/install.js`.

## Antes de mandar un PR

Corré lo mismo que corre la CI:

```powershell
pnpm typecheck
pnpm test
pnpm build
```

> En Windows PowerShell 5.1 encadená comandos con `;`, no con `&&`.

## Reglas del proyecto

Las reglas completas están en [AGENTS.md](AGENTS.md) (valen igual para personas y para agentes de IA). Las más importantes:

- **Sin addons nativos.** Nada de `better-sqlite3`, `sqlite3`, `node-gyp` ni paquetes que compilen C++. SQLite va con `node:sqlite`.
- **Solo CLIs oficiales.** Nada de proxies OAuth, extracción de tokens ni APIs no documentadas. Los PRs que lo hagan se cierran.
- **Límites entre paquetes.** `@legion/shared` no depende de nada de Node, Electron ni DOM; `@legion/core` nunca importa Electron ni `@legion/desktop`; la app habla con el daemon solo por HTTP y WebSocket.
- **Diferencias entre CLIs solo en `packages/core/src/adapters/`.** El traspaso de contexto (`prompt-builder.ts`) es igual para todos.
- **Claves cifradas.** Nunca devolver claves de API por la API local (solo `hasApiKey`).
- **No editar a mano** `packages/core/vendor/freellmapi/server.mjs`: es un bundle generado (ver `docs/freellmapi.md`).
- **Licencias.** Toda dependencia nueva que termine en el instalador debe ser compatible con Apache-2.0 y figurar en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Flujo de trabajo

1. Hacé un fork y creá una rama desde `main` con un nombre descriptivo (`fix/carga-de-sesiones`, `feat/exportar-chat`).
2. Hacé cambios chicos y enfocados: un PR, un tema.
3. Sumá o actualizá tests (Vitest, en `packages/core/src/__tests__/`) cuando cambies lógica del daemon.
4. Actualizá la documentación (`README.md`, `README.es.md`, `docs/`) si cambia el comportamiento. Si solo podés escribir en un idioma, no pasa nada: avisalo en el PR y se actualiza la otra versión.
5. Abrí el PR contra `main` y completá la plantilla. La CI tiene que pasar.
6. Alguien del equipo lo revisa; puede pedir cambios. Una vez aprobado, se integra.

### Commits

Mensajes cortos, en español o inglés, que digan qué cambia y por qué. El estilo del repo es `Área: qué cambió` (por ejemplo `FreeLLMAPI: primero los proveedores con clave`) o `Fix: ...` / `Docs: ...`.

## Licencia de las contribuciones

Legion usa la [Licencia Apache 2.0](LICENSE). Al mandar un PR aceptás que tu contribución se publique bajo esa misma licencia (sección 5 de la licencia).
