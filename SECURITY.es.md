# Política de seguridad

[English](SECURITY.md) | [Español](SECURITY.es.md)

Legion guarda claves de API y maneja sesiones de CLIs de IA, así que nos tomamos en serio la seguridad.

## Versiones con soporte

Mientras Legion esté en beta (`0.x`), solo la última versión publicada en [Releases](https://github.com/Jorge-Guli/Legion/releases) recibe arreglos de seguridad.

## Cómo reportar una vulnerabilidad

**No abras un issue público.** Usá el reporte privado de GitHub:

1. Entrá a la pestaña [Security](https://github.com/Jorge-Guli/Legion/security) del repositorio.
2. Hacé clic en **Report a vulnerability**.

Si no podés usar GitHub, escribí a jorgeguli@outlook.com con el asunto `[Legion security]`.

Los reportes pueden ser en español o inglés. Incluí, si podés:

- Versión de Legion y de Windows.
- Qué componente está afectado (daemon, app, proxy de cuentas, FreeLLMAPI, adaptador de algún CLI).
- Pasos para reproducirlo o una prueba de concepto.
- Qué puede lograr quien lo explote.

## Qué esperar

- Confirmación de recepción en menos de 7 días.
- Una evaluación y un plan en menos de 30 días.
- Te avisamos cuando salga el arreglo y, si querés, te damos crédito en las notas de la versión.

## Alcance

Nos interesan especialmente:

- Acceso a la API local (`127.0.0.1:4780`) o al proxy de cuentas sin el token correspondiente.
- Fugas de claves de API (en respuestas, logs o archivos sin cifrar).
- Ejecución de comandos sin la aprobación que corresponde al modo de permisos de la sesión.
- Problemas en el cifrado (`AES-256-GCM`, `<dataDir>/.legion.key`).

Fuera de alcance: vulnerabilidades de los CLIs oficiales (Claude Code, Codex, Antigravity), de Qwen Code o de FreeLLMAPI, que se reportan a sus propios proyectos, y ataques que requieren acceso previo a la cuenta de Windows de la persona.
