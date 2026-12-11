// Empaqueta el servidor de FreeLLMAPI (MIT, github.com/tashfeenahmed/freellmapi) en un solo archivo
// que Legion incluye y arranca: packages/core/vendor/freellmapi/server.mjs.
//
// Uso (PowerShell):  node scripts/build-freellmapi.mjs [ruta al clon de freellmapi]
// Por defecto usa ..\freellmapi. El clon necesita `npm install` (de ahí sale esbuild y las dependencias).
//
// Dos cambios respecto del servidor original, hechos al empaquetar (el código de FreeLLMAPI no se toca):
// - Base de datos con `node:sqlite` en todas las plataformas: el original usa `better-sqlite3` (nativo)
//   salvo en Android, y Legion no admite módulos nativos (AGENTS.md §1).
// - `sharp` queda afuera: solo se usa para imágenes, siempre con `import()` dinámico y con manejo de error.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const src = path.resolve(process.argv[2] ?? path.join(root, '..', 'freellmapi'));
const outDir = path.join(root, 'packages', 'core', 'vendor', 'freellmapi');
const outfile = path.join(outDir, 'server.mjs');

const require = createRequire(path.join(src, 'package.json'));
const { build } = require('esbuild');

const DB_INDEX = path.join('server', 'src', 'db', 'index.ts');
const FACTORY_RE = /return platform === 'android' \? nodeSqliteFactory : betterSqliteFactory;/;

const nodeSqliteEverywhere = {
  name: 'legion-node-sqlite',
  setup(b) {
    b.onLoad({ filter: /[\\/]server[\\/]src[\\/]db[\\/]index\.ts$/ }, (args) => {
      const code = readFileSync(args.path, 'utf8');
      if (!FACTORY_RE.test(code)) {
        throw new Error(`No encontré la elección de driver en ${DB_INDEX}: revisá el parche contra esta versión de FreeLLMAPI.`);
      }
      return { contents: code.replace(FACTORY_RE, 'return nodeSqliteFactory;'), loader: 'ts' };
    });
  },
};

const commit = execFileSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const version = JSON.parse(readFileSync(path.join(src, 'server', 'package.json'), 'utf8')).version;

mkdirSync(outDir, { recursive: true });
await build({
  entryPoints: [path.join(src, 'server', 'src', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile,
  external: ['better-sqlite3', 'sharp'],
  plugins: [nodeSqliteEverywhere],
  define: {
    'process.env.FREELLMAPI_COMMIT_SHA': JSON.stringify(commit),
    'process.env.FREELLMAPI_INSTALL_METHOD': JSON.stringify('legion'),
  },
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  legalComments: 'eof',
  logLevel: 'warning',
});

writeFileSync(
  path.join(outDir, 'VERSION.json'),
  JSON.stringify({ source: 'https://github.com/tashfeenahmed/freellmapi', version, commit, builtAt: new Date().toISOString() }, null, 2) + '\n'
);
writeFileSync(path.join(outDir, 'LICENSE'), readFileSync(path.join(src, 'LICENSE')));
console.log(`FreeLLMAPI ${version} (${commit.slice(0, 7)}) -> ${path.relative(root, outfile)} (${Math.round(statSync(outfile).size / 1024)} KB)`);
