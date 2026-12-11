// Descarga Qwen Code (Apache-2.0) en packages/core/vendor/qwen. Legion lo usa para las cuentas de API y la cuenta
// Gratis (FreeLLMAPI); el instalador lo lleva en resources/qwen y lo corre con el Node de Electron.
//
// Uso (PowerShell):  node scripts/fetch-qwen.mjs
// Va aparte de pnpm a propósito: versión fija y sin opcionales nativos (audio, portapapeles, sharp, node-pty;
// regla de AGENTS.md §1). Sí se instala @qwen-code/native-win32-x64, que es solo rg.exe para buscar en archivos.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const QWEN_VERSION = '0.29.9';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const target = path.join(root, 'packages', 'core', 'vendor', 'qwen');
const pkgDir = path.join(target, 'node_modules', '@qwen-code', 'qwen-code');

function installedVersion() {
  try {
    return JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

if (installedVersion() === QWEN_VERSION && !process.argv.includes('--force')) {
  console.log(`qwen ${QWEN_VERSION} ya está en ${path.relative(root, target)}`);
  process.exit(0);
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
const dependencies = { '@qwen-code/qwen-code': QWEN_VERSION };
if (process.platform === 'win32' && process.arch === 'x64') dependencies['@qwen-code/native-win32-x64'] = QWEN_VERSION;
writeFileSync(
  path.join(target, 'package.json'),
  `${JSON.stringify({ name: 'legion-qwen-vendor', private: true, license: 'Apache-2.0', dependencies }, null, 2)}\n`
);

const res = spawnSync('npm', ['install', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], {
  cwd: target,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  windowsHide: true,
});
if (res.status !== 0) throw new Error(`npm install falló (código ${res.status}).`);

const version = installedVersion();
if (version !== QWEN_VERSION) throw new Error(`Se esperaba qwen ${QWEN_VERSION} y quedó ${version ?? 'nada'}.`);
for (const dir of ['@qwen-code/audio-capture', '@lydell/node-pty', '@teddyzhu/clipboard', 'sharp']) {
  if (existsSync(path.join(target, 'node_modules', dir))) throw new Error(`Se instaló ${dir}: Legion no lleva addons nativos.`);
}
console.log(`qwen ${version} -> ${path.relative(root, target)}`);
