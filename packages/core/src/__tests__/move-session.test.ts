import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHATS_WORKSPACE_ID } from '@legion/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunRequest } from '../adapters/types.js';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { startLegionCore } from '../index.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function boot(handler?: (req: RunRequest) => Promise<{ text: string }> | { text: string }) {
  const mock = new MockAdapter(handler);
  const core = await startLegionCore({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    dataDir: createTempDir('legion-data-'),
    seedDefaultAgents: false,
    adapters: new AdapterRegistry({ mock }),
  });
  core.repo.createAgent({ id: 'ag', name: 'Antigravity', provider: 'mock', model: 'gemini' });
  core.repo.createAgent({ id: 'cl', name: 'Claude', provider: 'mock', model: 'sonnet' });
  const p1 = core.sessions.createWorkspace({ path: createTempDir('legion-p1-'), name: 'P1' });
  const p2 = core.sessions.createWorkspace({ path: createTempDir('legion-p2-'), name: 'P2' });
  const post = (path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${core.port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { core, mock, p1, p2, post };
}

describe('Mover sesiones entre proyectos', () => {
  it('un chat suelto pasa a un proyecto, a otro y vuelve a Chats; el CLI retoma desde la conversación', async () => {
    const t = await boot();
    try {
      const chat = t.core.repo.createSession({ workspaceId: CHATS_WORKSPACE_ID, accountId: 'ag' });
      await t.core.sessions.send(chat.id, { message: 'Armemos la landing' });
      expect(t.core.repo.getCliSessionId(chat.id, 'ag')).not.toBeNull();

      const events: string[] = [];
      t.core.sessions.on('ws', (e) => {
        if (e.type === 'session:updated') events.push(e.session.workspaceId);
      });

      const res = await t.post(`/api/sessions/${chat.id}/move`, { workspaceId: t.p1.id });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { session: { workspaceId: string } }).session.workspaceId).toBe(t.p1.id);
      expect(events).toEqual([t.p1.id]);
      expect(t.core.repo.getCliSessionId(chat.id, 'ag')).toBeNull();

      // El próximo turno corre en la carpeta nueva, sin sesión del CLI, y recibe la conversación como texto.
      await t.core.sessions.send(chat.id, { message: 'Seguimos' });
      const last = t.mock.calls.at(-1)!;
      expect(last.cwd).toBe(t.p1.path);
      expect(last.externalSessionId ?? null).toBeNull();
      expect(last.prompt).toContain('Armemos la landing');

      expect(t.core.sessions.moveSession(chat.id, t.p2.id)?.workspaceId).toBe(t.p2.id);
      expect(t.core.sessions.moveSession(chat.id, CHATS_WORKSPACE_ID)?.workspaceId).toBe(CHATS_WORKSPACE_ID);
      expect(t.core.repo.listMessages(chat.id).filter((m) => m.role === 'user')).toHaveLength(2);
    } finally {
      await t.core.close();
    }
  });

  it('mover al mismo proyecto no cambia nada; destino o sesión inexistentes dan 404; sin destino, 400', async () => {
    const t = await boot();
    try {
      const s = t.core.repo.createSession({ workspaceId: t.p1.id, accountId: 'ag' });
      t.core.repo.setCliSessionId(s.id, 'ag', 'cli-1');
      expect(t.core.sessions.moveSession(s.id, t.p1.id)?.workspaceId).toBe(t.p1.id);
      expect(t.core.repo.getCliSessionId(s.id, 'ag')).toBe('cli-1');
      expect((await t.post(`/api/sessions/${s.id}/move`, { workspaceId: 'nope' })).status).toBe(404);
      expect((await t.post('/api/sessions/nope/move', { workspaceId: t.p2.id })).status).toBe(404);
      expect((await t.post(`/api/sessions/${s.id}/move`, {})).status).toBe(400);
    } finally {
      await t.core.close();
    }
  });

  it('no mueve una sesión con un turno en curso', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const t = await boot(async () => {
      await gate;
      return { text: 'ok' };
    });
    try {
      const s = t.core.repo.createSession({ workspaceId: t.p1.id, accountId: 'ag' });
      const turn = t.core.sessions.send(s.id, { message: 'hola' });
      await vi.waitFor(() => expect(t.mock.calls).toHaveLength(1));
      const res = await t.post(`/api/sessions/${s.id}/move`, { workspaceId: t.p2.id });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toContain('turno en curso');
      release();
      await turn;
      expect(t.core.sessions.moveSession(s.id, t.p2.id)?.workspaceId).toBe(t.p2.id);
    } finally {
      await t.core.close();
    }
  });

  it('una hija no se mueve sola; la principal se lleva sus hijas, salvo que alguna esté trabajando', async () => {
    const t = await boot();
    try {
      const parent = t.core.repo.createSession({ workspaceId: t.p1.id, accountId: 'ag' });
      const child = t.core.repo.createSession({
        workspaceId: t.p1.id,
        accountId: 'cl',
        parentSessionId: parent.id,
        childTask: 'Revisá',
        childStatus: 'terminada',
      });
      expect(() => t.core.sessions.moveSession(child.id, t.p2.id)).toThrow('mové la principal');

      t.core.repo.setChildStatus(child.id, 'corriendo');
      expect(() => t.core.sessions.moveSession(parent.id, t.p2.id)).toThrow('sesiones hijas trabajando');
      expect(t.core.repo.getSession(parent.id)?.workspaceId).toBe(t.p1.id);

      t.core.repo.setChildStatus(child.id, 'terminada');
      t.core.repo.setCliSessionId(child.id, 'cl', 'cli-hija');
      expect(t.core.sessions.moveSession(parent.id, t.p2.id)?.workspaceId).toBe(t.p2.id);
      expect(t.core.repo.getSession(child.id)?.workspaceId).toBe(t.p2.id);
      expect(t.core.repo.getCliSessionId(child.id, 'cl')).toBeNull();
    } finally {
      await t.core.close();
    }
  });
});
