# Mover sesiones entre proyectos — diseño corto

**Intención.** Poder reordenar conversaciones: sumar un chat suelto a un proyecto, pasar una sesión de un proyecto a
otro, o sacarla de un proyecto y dejarla como chat suelto.

**Modelo.** "Sin proyecto" es el workspace interno *Chats* (`legion-chats`). Los tres casos son la misma operación:
cambiar `chat_sessions.workspace_id`.

**Enfoques considerados.**
- *Cambiar el proyecto y conservar las sesiones de los CLIs* — descartado: Claude Code guarda sus sesiones por carpeta
  y Qwen solo retoma con el cwd exacto; en otra carpeta el resume falla o retoma en el lugar equivocado.
- *Cambiar el proyecto y olvidar las sesiones de los CLIs* (elegido): se borran las filas de `cli_sessions` de la
  sesión. En el próximo turno cada cuenta arranca una sesión nueva del CLI en la carpeta nueva y recibe la
  conversación como texto (`buildSessionContext` sin sesión), el mismo mecanismo del cambio de cuenta.
- *Copiar la sesión al otro proyecto* — descartado: el pedido es mover, no duplicar.

**Reglas.**
- `POST /api/sessions/:id/move { workspaceId }`. Destino inexistente → 404. Mismo proyecto → sin cambios.
- No se mueve una sesión con un turno en curso o en cola (409, mismo criterio que borrar).
- Una sesión hija no se mueve sola (409: trabaja en el proyecto de su principal).
- Una principal se mueve con sus hijas; si alguna hija está activa (`en_cola|corriendo|esperando`) o tiene un turno,
  409 y hay que detenerla primero.
- Se emite `session:updated` por cada sesión movida.
- Los archivos que la sesión tocó en la carpeta vieja no se mueven.

**UI.** En la fila de la sesión (barra lateral), un ícono "Mover a…" junto al lápiz y la ✕ abre una lista con los
proyectos (menos el actual) y "Chats (sin proyecto)". Las hijas no muestran el ícono.

**Lo que queda al builder.** Textos de error exactos, estilo del menú.
