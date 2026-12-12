// Hook de firma de electron-builder (`win.signtoolOptions.sign`) para firmar el desinstalador con SignPath.
// Solo lo usa .github/workflows/release.yml (por `-c.win.signtoolOptions.sign=...`); `pnpm dist` no lo carga.
//
// electron-builder arma el desinstalador NSIS, lo "firma" con este hook y lo mete adentro del instalador.
// SignPath firma desde un artifact de GitHub, no desde acá, así que el workflow arma el instalador dos veces:
//   LEGION_UNINSTALLER_MODE=collect: copia el desinstalador a LEGION_UNINSTALLER_FILE para mandarlo a firmar.
//   LEGION_UNINSTALLER_MODE=apply:   reemplaza el desinstalador por el ya firmado de LEGION_UNINSTALLER_FILE.
// Los demás archivos (Legion.exe, el instalador, binarios de terceros) no se tocan: se firman en otros pasos.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export async function sign(configuration) {
  const file = configuration.path;
  if (!path.basename(file).endsWith('__uninstaller.exe')) return;

  const mode = process.env.LEGION_UNINSTALLER_MODE;
  const target = process.env.LEGION_UNINSTALLER_FILE;
  if (!mode || !target) throw new Error('sign-uninstaller: faltan LEGION_UNINSTALLER_MODE o LEGION_UNINSTALLER_FILE');

  if (mode === 'collect') {
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(file, target);
    console.log(`sign-uninstaller: desinstalador copiado a ${target}`);
    return;
  }

  if (mode === 'apply') {
    if (!existsSync(target)) throw new Error(`sign-uninstaller: no existe el desinstalador firmado ${target}`);
    copyFileSync(target, file);
    const status = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `(Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}').Status`],
      { encoding: 'utf8' },
    ).trim();
    if (status !== 'Valid') throw new Error(`sign-uninstaller: el desinstalador no tiene una firma válida (${status})`);
    // electron-builder no corta el build si un hook de firma falla: el workflow verifica esta marca.
    writeFileSync(`${target}.applied`, file);
    console.log('sign-uninstaller: desinstalador firmado aplicado');
    return;
  }

  throw new Error(`sign-uninstaller: LEGION_UNINSTALLER_MODE desconocido: ${mode}`);
}
