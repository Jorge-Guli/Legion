// Revisa el bundle de la interfaz (out/renderer) después de `electron-vite build`.
// Uso: node scripts/check-renderer-bundle.mjs   (desde apps/desktop; lo corre la CI)
//
// Falla si React quedó empaquetado más de una vez. Con dos copias, cualquier librería que use hooks contra
// "su" React rompe la interfaz con "Cannot read properties of null (reading 'useContext')" y la app queda en
// blanco, aunque typecheck, tests y build pasen. Pasó con lucide-react 1.89 (Vite 8 / Rolldown empaqueta
// react/cjs/react.production.js dos veces cuando un paquete ESM con sideEffects:false lo importa con nombres).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const assets = path.resolve(here, '..', 'out', 'renderer', 'assets');

let files;
try {
  files = readdirSync(assets).filter((f) => f.endsWith('.js'));
} catch {
  console.error(`No existe ${assets}: corré antes "electron-vite build".`);
  process.exit(1);
}

let copies = 0;
for (const file of files) {
  const code = readFileSync(path.join(assets, file), 'utf8');
  // Rolldown marca cada módulo con un comentario de su ruta; React CJS aparece una vez por copia
  // (la copia de más puede venir recortada, sin `exports.version`, así que no sirve contar eso).
  copies += code.match(/^\/\/ .*\/react\/cjs\/react\.(production|development)\.js$/gm)?.length ?? 0;
}

if (copies !== 1) {
  console.error(`El bundle de la interfaz tiene ${copies} copias de React (tiene que haber 1). La app quedaría en blanco.`);
  process.exit(1);
}
console.log('Bundle de la interfaz: una sola copia de React.');
