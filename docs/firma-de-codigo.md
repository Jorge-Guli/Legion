# Firma de código

El instalador de Windows se firma para que SmartScreen y Smart App Control no lo traten como software de un editor desconocido.

## Política de firma de código

Firma de código gratuita provista por [SignPath.io](https://about.signpath.io/), certificado de [SignPath Foundation](https://signpath.org/).

*Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).*

- **Qué se firma:** solo los ejecutables que produce este repositorio: `Legion.exe`, el desinstalador (`Uninstall Legion.exe`) y el instalador `Legion-Setup-<versión>.exe`. Los binarios de terceros que vienen adentro (Electron, Qwen Code, `rg.exe`) no se firman con el certificado de Legion.
- **Dónde se arma:** solo en GitHub Actions ([`release.yml`](../.github/workflows/release.yml)), desde el código de este repositorio. Nada que se compile en una PC se firma.
- **Quién aprueba:** cada pedido de firma de un release lo aprueba a mano un aprobador en SignPath.

### Roles

| Rol | Personas |
| --- | --- |
| Committers y revisores | [Jorge-Guli](https://github.com/Jorge-Guli) |
| Aprobadores | [Jorge-Guli](https://github.com/Jorge-Guli) |

Todas las personas con estos roles usan autenticación de dos factores en GitHub y en SignPath. Los cambios de otras personas entran solo por pull request revisado.

### Privacidad

Legion no tiene telemetría ni servidores propios: no recolecta ni envía datos de uso. Solo se conecta a la red en estos casos:

- **Proveedores de IA que configura la persona que lo usa.** Los prompts, archivos de contexto y respuestas van a los CLIs oficiales (Claude Code, Codex, Antigravity) o a los endpoints de las cuentas de API que esa persona agregó, con sus propias claves. Cada proveedor aplica su propia política de privacidad.
- **Catálogo de modelos de los endpoints configurados.** Para listar modelos, Legion consulta `/models` del endpoint de cada cuenta (o `/api/tags` de Ollama).
- **Catálogo de FreeLLMAPI.** El FreeLLMAPI incluido descarga una vez por día el catálogo público de modelos gratis desde `api.freellmapi.co`. El pedido no lleva prompts, claves ni datos de la persona.
- **Proveedores sin clave de FreeLLMAPI** (AI Horde, OVH, Kilo…). Reciben los prompts, por eso vienen **apagados** y solo se usan si la persona los activa.

El chequeo de actualizaciones de FreeLLMAPI está apagado, y los de Qwen Code (estadísticas de uso y actualización automática) también. Los CLIs oficiales que instala cada persona se rigen por las políticas de sus proveedores. Ver [Seguridad y términos de uso](../README.es.md#seguridad-y-términos-de-uso).

## Cómo funciona el release

`release.yml` corre en `windows-latest` al subir un tag `vX.Y.Z` (o a mano desde la pestaña Actions):

1. Verifica que el tag coincida con `version` de `package.json`, instala, corre typecheck y tests.
2. Arma el daemon, baja Qwen Code y genera la app sin empaquetar (`electron-builder --dir`).
3. Hace una pasada de `electron-builder --prepackaged` solo para obtener el desinstalador NSIS: el hook [`sign-uninstaller.mjs`](../apps/desktop/scripts/sign-uninstaller.mjs) (modo `collect`) lo copia aparte.
4. **Firma 1:** sube `Legion.exe` y `Uninstall Legion.exe` en un mismo artifact y pide la firma a SignPath; reemplaza `Legion.exe` por el firmado.
5. Arma el instalador NSIS con esa app; el mismo hook (modo `apply`) mete el desinstalador firmado y deja una marca que el workflow verifica.
6. **Firma 2:** firma el instalador.
7. Verifica las firmas con `Get-AuthenticodeSignature`, calcula el SHA-256 y crea un **release en borrador** con el instalador y su `.sha256`. Lo publicás vos desde GitHub después de revisarlo.

Si el secreto `SIGNPATH_API_TOKEN` no existe, el workflow hace lo mismo sin los pasos de firma y avisa que el instalador no está firmado.

## Configuración (una sola vez)

### 1. Postularse a SignPath Foundation

En [signpath.org/apply](https://signpath.org/apply) con el repositorio. Requisitos principales:

- Licencia OSI sin cláusulas comerciales (Legion: Apache-2.0).
- Proyecto activo, sin malware ni software no deseado, con releases públicos.
- El build firmado sale de CI (este workflow) y la política de firma está publicada (esta página, enlazada desde el README).
- 2FA en GitHub y SignPath para quienes tienen roles.

### 2. Configurar el proyecto en SignPath

Cuando aprueben, en SignPath:

1. **Trusted build system:** conectar GitHub.com a la organización y vincularlo al proyecto.
2. **Project:** slug `Legion` y repositorio `https://github.com/Jorge-Guli/Legion`.
3. **Artifact configuration:** pegar [`.signpath/artifact-configuration.xml`](../.signpath/artifact-configuration.xml) con slug `initial`.
4. **Signing policies:** `test-signing` (certificado de prueba) y `release-signing` (el de SignPath Foundation, con aprobación manual).
5. **CI user:** crear un usuario de CI con permiso de *submitter* en las dos políticas y generar su API token.

### 3. Configurar GitHub

En *Settings → Secrets and variables → Actions*:

| Tipo | Nombre | Valor |
| --- | --- | --- |
| Secret | `SIGNPATH_API_TOKEN` | API token del usuario de CI |
| Variable | `SIGNPATH_ORGANIZATION_ID` | ID de la organización en SignPath |
| Variable | `SIGNPATH_PROJECT_SLUG` | `Legion` (por defecto) |
| Variable | `SIGNPATH_SIGNING_POLICY_SLUG` | `test-signing` para probar, `release-signing` para releases |
| Variable | `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` | `initial` (por defecto) |

## Publicar una versión

1. Subir la versión en los `package.json` (raíz, `apps/desktop`, `packages/core`, `packages/shared`) y hacer merge a `main`.
2. Crear y subir el tag:

   ```powershell
   git tag v0.3.0; git push origin v0.3.0
   ```

3. Aprobar los dos pedidos de firma en SignPath (llega un mail).
4. Revisar el release en borrador en GitHub y publicarlo.

## SmartScreen después de firmar

La firma quita el "editor desconocido", pero SmartScreen igual puede avisar en las primeras descargas: la reputación del certificado se construye con el uso. Con el certificado de SignPath Foundation, compartido por muchos proyectos, suele ganarse rápido.
