/** Workspace interno de las sesiones sin proyecto ("Chats"). Lo crea el daemon en `<dataDir>/chats`. */
export const CHATS_WORKSPACE_ID = 'legion-chats';

export function isChatsWorkspace(ws: { id: string }): boolean {
  return ws.id === CHATS_WORKSPACE_ID;
}
