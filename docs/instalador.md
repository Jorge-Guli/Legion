# Instalador de Windows

Un solo instalador trae todo: la interfaz, el daemon, FreeLLMAPI y el Node que los corre. El usuario no instala Node, no corre comandos ni levanta servidores.

## Armarlo

```powershell
pnpm dist
```

El instalador queda en `apps/desktop/release/Legion-Setup-<versión>.exe` (~117 MB). La carpeta `apps/desktop/release/win-unpacked` tiene la app sin instalar, para probarla.

`pnpm dist` corre, en orden:

1. `pnpm --filter @legion/shared build` y `pnpm --filter @legion/core build`.
2. `node scripts/build-core.mjs`: empaqueta el daemon con esbuild en `apps/desktop/resources/core/cli.mjs` (~500 KB, con hono, ws, zod y `@legion/shared` adentro).
3. `pnpm --filter @legion/desktop dist`: `electron-vite build` y después `electron-builder --win` con `apps/desktop/electron-builder.yml`.

La primera vez, electron-builder baja sus herramientas (NSIS, 7-Zip) y el zip de Electron a su caché.

## Qué hay adentro

```mermaid
flowchart TB
  subgraph Inst["Legion-Setup.exe (NSIS)"]
    subgraph App["Legion.exe (Electron 45, Node 24)"]
      ASAR["app.asar<br/>main + preload + renderer (out/)"]
    end
    subgraph Res["resources/ (fuera del asar)"]
      CORE["core/cli.mjs<br/>daemon en un archivo"]
      FLA["freellmapi/server.mjs + VERSION.json + LICENSE"]
      QW["qwen/cli.js (Qwen Code)<br/>+ qwen/node_modules/@qwen-code/native-win32-x64 (rg.exe)"]
    end
  end
  App -- "spawn(process.execPath, [core/cli.mjs])<br/>ELECTRON_RUN_AS_NODE=1, LEGION_FREELLMAPI_PATH, LEGION_QWEN_PATH" --> CORE
  CORE -- "spawn(process.execPath, [freellmapi/server.mjs])<br/>ELECTRON_RUN_AS_NODE=1" --> FLA
  CORE -- "spawn(process.execPath, [qwen/cli.js, --acp])<br/>ELECTRON_RUN_AS_NODE=1 + QWEN_CODE_SCRUB_ELECTRON_RUN_AS_NODE=1" --> QW
  CORE -- "CLIs instalados por el usuario<br/>(sin ELECTRON_RUN_AS_NODE)" --> CLIs["claude · agy · codex"]
  Data["%APPDATA%\\Legion<br/>legion.db · .legion.key · freellmapi/ · logs/core.log · electron/"]
  CORE --- Data
```

- **Sin Node del sistema:** Electron trae Node 24 con `node:sqlite`. Con `ELECTRON_RUN_AS_NODE=1`, el mismo `Legion.exe` corre el daemon, y el daemon corre FreeLLMAPI.
- **La variable no llega a los CLIs:** `cli.ts` borra `ELECTRON_RUN_AS_NODE` al arrancar, así los CLIs no la heredan. `FreeLlmApiService` se la vuelve a poner solo a FreeLLMAPI.
- **Sin node_modules en la app:** la interfaz va entera en el bundle de electron-vite. Por eso `apps/desktop/package.json` tiene todo en `devDependencies`.
- **Datos:** quedan en `%APPDATA%\Legion` y no se borran al desinstalar.
  - Los archivos propios de Electron (caché, preferencias) van en la subcarpeta `electron/`, no mezclados con `legion.db`.
  - La salida del daemon y de FreeLLMAPI queda en `logs/core.log`.
- **Una sola instancia:** abrir Legion de nuevo enfoca la ventana que ya está.
- **Al cerrar se cierra todo el árbol:** en Windows, `kill()` solo termina el daemon y dejaría vivo a FreeLLMAPI. Por eso la app cierra con `taskkill /T`.

## Probar sin tocar el Legion de todos los días

`LEGION_PORT` y `LEGION_DATA_DIR` hacen que la app use otro puerto y otra carpeta de datos (la interfaz, el daemon y Electron):

```powershell
$env:LEGION_PORT='4781'; $env:LEGION_DATA_DIR="$env:TEMP\legion-prueba"; .\apps\desktop\release\win-unpacked\Legion.exe
```

Si ya hay un daemon respondiendo en ese puerto (por ejemplo, uno de desarrollo), la app lo usa en vez de arrancar el suyo.

## Lo que el instalador no resuelve

- **CLIs oficiales:**
  - Claude Code, agy y Codex los instala cada usuario y entra con su cuenta. Son de cada proveedor y no se pueden incluir.
  - La cuenta Gratis (FreeLLMAPI) y las de agregador corren con **Qwen Code** (Apache-2.0), que sí viene incluido (~140 MB en `resources/qwen`). `pnpm dist` lo baja con `scripts/fetch-qwen.mjs`.
- **Firma de código:**
  - Sin firmar, Windows muestra SmartScreen ("Windows protegió tu PC"), y Smart App Control puede bloquearlo.
  - Para uso propio alcanza con "Más información → Ejecutar de todas formas".
  - Los releases se arman y firman en GitHub Actions con SignPath: ver [Firma de código](firma-de-codigo.md). `pnpm dist` en una PC arma un instalador sin firmar.
- **Ícono:** usa el de Electron. Falta `apps/desktop/build/icon.ico`.
- **Actualizaciones automáticas:** queda para después (electron-updater con GitHub Releases).

## Probado

- `pnpm dist` arma el instalador. Se probó la app de `win-unpacked` con `LEGION_PORT=4781` y una copia de una base real v7:
  - **Migración:** la cuenta del pool pasó a ser la cuenta Gratis.
  - **FreeLLMAPI:** arranca desde `resources/` con el Node de Electron.
  - **Proveedores sin clave:** quedan apagados hasta activarlos desde el panel.
  - **Turno real:** un turno con opencode por la cuenta Gratis creó un archivo.
  - **Cierre:** cerrar la ventana cerró el daemon y FreeLLMAPI.
- No se probó correr el `.exe` de instalación (instalar y desinstalar).
