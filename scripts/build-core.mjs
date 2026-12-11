// Empaqueta el daemon de Legion (packages/core) en un solo archivo para el instalador:
// apps/desktop/resources/core/cli.mjs. Dentro de la app lo corre el Node de Electron (ELECTRON_RUN_AS_NODE=1),
// así el usuario no necesita Node instalado.
//
// Uso (PowerShell):  node scripts/build-core.mjs
// Necesita packages/shared y packages/core compilados (`pnpm build` o los build de cada uno).
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const entry = path.join(root, 'packages', 'core', 'dist', 'cli.js');
const outDir = path.join(root, 'apps', 'desktop', 'resources', 'core');
const outfile = path.join(outDir, 'cli.mjs');

if (!existsSync(entry)) {
  throw new Error(`Falta ${entry}: corré antes "pnpm --filter @legion/shared build" y "pnpm --filter @legion/core build".`);
}

mkdirSync(outDir, { recursive: true });
await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile,
  // `ws` usa estos módulos nativos solo si están instalados; sin ellos sigue andando.
  external: ['bufferutil', 'utf-8-validate'],
  // Algunas dependencias usan require() de CommonJS: en un bundle ESM hace falta crearlo.
  banner: { js: "import { createRequire as __legionCreateRequire } from 'node:module'; const require = __legionCreateRequire(import.meta.url);" },
  logLevel: 'warning',
});

console.log(`core -> ${path.relative(root, outfile)} (${Math.round(statSync(outfile).size / 1024)} KB)`);
