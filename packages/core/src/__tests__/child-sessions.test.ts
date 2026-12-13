import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WsEvent } from '@legion/shared';
import type { RunRequest, RunResult } from '../adapters/types.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { startLegionCore } from '../index.js';
import { clampPermission, resolveAccount } from '../services/child-sessions.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const SUMMARY = 'Al terminar, cerrá con un resumen de lo que hiciste y lo que quedó pendiente.';

/** Promesa que el test abre cuando quiere que el mock siga. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => (open = r));
  return { promise, open };
}

/** Lo que el CLI recibió como mensaje (sin el contexto). */
const messageOf = (req: RunRequest) => req.prompt.split('[MENSAJE]\n').pop()!;

type Handler = (req: RunRequest) => Promise<Partial<RunResult>> | Partial<RunResult>;

async function boot(handler: Handler) {
  const mock = new MockAdapter(handler);
  const core = await startLegionCore({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    dataDir: createTempDir('legion-data-'),
    seedDefaultAgents: false,
    adapters: new AdapterRegistry({ mock }),
  });
  const ws = core.sessions.createWorkspace({ path: createTempDir('legion-ws-'), name: 'P1' });
  core.repo.createAgent({ id: 'ag', name: 'Antigravity', provider: 'mock', model: 'gemini' });
  core.repo.createAgent({ id: 'cl', name: 'Claude', provider: 'mock', model: 'sonnet' });
  core.repo.createAgent({ id: 'cx', name: 'Codex', provider: 'mock', model: 'gpt' });
  const parent = core.repo.createSession({ workspaceId: ws.id, accountId: 'ag', permissionMode: 'auto' });
  const children = core.children;
  const reports = () => core.repo.listMessages(parent.id).filter((m) => m.origin === 'child_report');
  const status = (id: string) => core.repo.getSession(id)?.childStatus;
  const idle = (id: string) => vi.waitFor(() => expect(core.sessions.isQueuedOrRunning(id)).toBe(false));
  return { core, mock, ws, parent, children, reports, status, idle };
}

describe('Sesiones hijas', () => {
  it('abre la hija y avisa a la principal al terminar', async () => {
    const t = await boot((req) =>
      req.agent.id === 'cl' ? { text: 'Hecho: landing lista' } : { text: `ok de ${req.agent.name}` }
    );
    try {
      await t.core.sessions.send(t.parent.id, { message: 'Quiero una landing' });
      const opened = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Implementá la landing' });
      expect(opened).toMatchObject({
        title: 'Claude: Implementá la landing',
        account: 'Claude',
        model: 'sonnet',
        status: 'corriendo',
        permissionMode: 'auto',
        permissionLowered: false,
      });
      const child = t.core.repo.getSession(opened.id)!;
      expect(child).toMatchObject({ parentSessionId: t.parent.id, workspaceId: t.ws.id, accountId: 'cl', childTask: 'Implementá la landing' });

      await vi.waitFor(() => expect(t.reports()).toHaveLength(1));
      await t.idle(t.parent.id);
      expect(t.status(opened.id)).toBe('terminada');
      const report = t.reports()[0];
      expect(report.content).toContain(opened.title);
      expect(report.content).toContain('Claude');
      expect(report.content).toContain('Hecho: landing lista');
      expect(report.content).toBe(
        `[Legion] La sesión hija "${opened.title}" (Claude · sonnet) terminó.\nResultado:\nHecho: landing lista`
      );

      const childCall = t.mock.calls.find((c) => c.agent.id === 'cl')!;
      expect(childCall.prompt).toContain('ok de Antigravity');
      expect(childCall.prompt).toContain('Implementá la landing');
      expect(childCall.prompt).toContain(SUMMARY);
      expect(messageOf(childCall)).toBe(`Implementá la landing\n\n${SUMMARY}`);
      const childMessages = t.core.repo.listMessages(opened.id);
      expect(childMessages[0].origin).toBe('parent_task');
    } finally {
      await t.core.close();
    }
  });

  it('rechaza la misma cuenta, nietas y más de 5 activas', async () => {
    const g = gate();
    const t = await boot(async (req) => {
      if (req.agent.id === 'cl') await g.promise;
      return { text: 'ok' };
    });
    try {
      expect(() => t.children.open({ parentSessionId: t.parent.id, account: 'antigravity', task: 'x' })).toThrow(
        'Es tu misma cuenta: para otro modelo de tu cuenta usá tus propios subagentes.'
      );
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        ids.push(t.children.open({ parentSessionId: t.parent.id, account: 'cl', task: `T${i}`, permissionMode: 'plan' }).id);
      }
      expect(() => t.children.open({ parentSessionId: ids[0], account: 'Codex', task: 'nieta' })).toThrow(
        'Las sesiones hijas no pueden abrir hijas.'
      );
      expect(() => t.children.open({ parentSessionId: t.parent.id, account: 'Codex', task: 'sexta' })).toThrow(
        'Ya hay 5 sesiones hijas activas en esta sesión.'
      );
      g.open();
      await vi.waitFor(() => expect(ids.every((id) => t.status(id) === 'terminada')).toBe(true));
      await t.idle(t.parent.id);
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('clampPermission y resolveAccount', () => {
    expect(clampPermission(undefined, 'auto')).toEqual({ mode: 'auto', lowered: false });
    expect(clampPermission('bypass', 'auto')).toEqual({ mode: 'auto', lowered: true });
    expect(clampPermission('plan', 'bypass')).toEqual({ mode: 'plan', lowered: false });

    const base = { provider: 'mock' as const, model: null, configDir: null, baseUrl: null, hasApiKey: false };
    const accounts = [
      { ...base, id: 'a1', name: 'Claude' },
      { ...base, id: 'a2', name: 'Claude' },
      { ...base, id: 'a3', name: 'Codex' },
    ] as unknown as Parameters<typeof resolveAccount>[0];
    expect(resolveAccount(accounts, 'a2').id).toBe('a2');
    expect(resolveAccount(accounts, 'CODEX').id).toBe('a3');
    expect(() => resolveAccount(accounts, 'claude')).toThrow('"claude" coincide con varias cuentas:');
    expect(() => resolveAccount(accounts, 'Qwen')).toThrow('No hay una cuenta "Qwen". Opciones:');
  });

  it('dos hijas que escriben en el mismo proyecto van de a una; plan no espera', async () => {
    const g = gate();
    const order: string[] = [];
    const t = await boot(async (req) => {
      const msg = messageOf(req);
      if (req.agent.id !== 'cl') return { text: 'ok' };
      order.push(`start ${msg.split('\n')[0]}`);
      if (msg.startsWith('TAREA-1')) await g.promise;
      order.push(`end ${msg.split('\n')[0]}`);
      return { text: 'listo' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-1' });
      const b = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-2' });
      const c = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-3', permissionMode: 'plan' });
      expect([a.status, b.status, c.status]).toEqual(['corriendo', 'en_cola', 'corriendo']);
      await vi.waitFor(() => expect(order).toContain('end TAREA-3'));
      expect(t.status(b.id)).toBe('en_cola');
      expect(order).not.toContain('start TAREA-2');

      g.open();
      await vi.waitFor(() => expect(t.status(b.id)).toBe('terminada'));
      expect(order.indexOf('start TAREA-2')).toBeGreaterThan(order.indexOf('end TAREA-1'));
      await vi.waitFor(() => expect(t.reports().map((r) => r.content).join('\n')).toContain('TAREA-2'));
      await t.idle(t.parent.id);
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('avisos agrupados: dos hijas que terminan con la principal ocupada dan un solo turno', async () => {
    const g = gate();
    const t = await boot(async (req) => {
      if (req.agent.id === 'ag' && messageOf(req) === 'larga') await g.promise;
      return { text: `resp ${req.agent.name}` };
    });
    try {
      const busy = t.core.sessions.send(t.parent.id, { message: 'larga' });
      await vi.waitFor(() => expect(t.mock.calls).toHaveLength(1));
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Uno', permissionMode: 'plan' });
      const b = t.children.open({ parentSessionId: t.parent.id, account: 'Codex', task: 'Dos', permissionMode: 'plan' });
      await vi.waitFor(() => expect([t.status(a.id), t.status(b.id)]).toEqual(['terminada', 'terminada']));
      g.open();
      await busy;
      await vi.waitFor(() => expect(t.reports()).toHaveLength(1));
      await t.idle(t.parent.id);
      expect(t.reports()).toHaveLength(1);
      expect(t.reports()[0].content).toContain(a.title);
      expect(t.reports()[0].content).toContain(b.title);
      expect(t.mock.calls.filter((c) => c.agent.id === 'ag')).toHaveLength(2);
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('el aviso usa la cuenta actual de la principal', async () => {
    const g = gate();
    const t = await boot(async (req) => {
      if (req.agent.id === 'cl') await g.promise;
      return { text: 'ok' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Algo' });
      t.core.sessions.updateSession(t.parent.id, { accountId: 'cx' });
      g.open();
      await vi.waitFor(() => expect(t.reports()).toHaveLength(1));
      await t.idle(t.parent.id);
      expect(t.status(a.id)).toBe('terminada');
      expect(t.reports()[0].accountId).toBe('cx');
      expect(t.mock.calls[t.mock.calls.length - 1].agent.id).toBe('cx');
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('esperando no avisa; el turno que lo resuelve sí; un turno manual posterior no', async () => {
    const t = await boot((req) => {
      if (req.agent.id !== 'cl') return { text: 'ok' };
      if (req.grant?.length) return { text: 'Listo con permiso' };
      if (messageOf(req) === 'manual') return { text: 'manual ok' };
      return { text: '', deniedActions: ['Edit'], deniedDetails: ['Edit (index.html)'] };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Editá' });
      await vi.waitFor(() => expect(t.status(a.id)).toBe('esperando'));
      await t.idle(a.id);
      expect(t.reports()).toHaveLength(0);

      const approval = t.core.repo.listMessages(a.id).find((m) => m.approval?.status === 'pending')!;
      await t.core.sessions.answerApproval(approval.id, true);
      await vi.waitFor(() => expect(t.reports()).toHaveLength(1));
      expect(t.reports()[0].content).toContain('Listo con permiso');
      expect(t.status(a.id)).toBe('terminada');
      await t.idle(t.parent.id);

      await t.core.sessions.send(a.id, { message: 'manual' });
      await t.idle(a.id);
      await t.idle(t.parent.id);
      expect(t.reports()).toHaveLength(1);
      expect(t.status(a.id)).toBe('terminada');
    } finally {
      await t.core.close();
    }
  });

  it('permiso en vivo marca esperando y al responder vuelve a corriendo', async () => {
    const g = gate();
    const t = await boot(async (req) => {
      if (req.agent.id !== 'cl') return { text: 'ok' };
      await req.onPermissionRequest!({ kind: 'tool', toolName: 'Bash', details: ['Bash (npm test)'] });
      await g.promise;
      return { text: 'tests ok' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Corré los tests' });
      await vi.waitFor(() => expect(t.status(a.id)).toBe('esperando'));
      const live = t.core.repo.listMessages(a.id).find((m) => m.approval?.live && m.approval.status === 'pending')!;
      void t.core.sessions.answerApproval(live.id, true);
      expect(t.status(a.id)).toBe('corriendo');
      expect(t.reports()).toHaveLength(0);
      g.open();
      await vi.waitFor(() => expect(t.reports()).toHaveLength(1));
      expect(t.reports()[0].content).toContain('tests ok');
      await t.idle(t.parent.id);
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('detener una hija en cola la saca de la cola y avisa', async () => {
    const g = gate();
    const t = await boot(async (req) => {
      if (req.agent.id === 'cl') await g.promise;
      return { text: 'ok' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-1' });
      const b = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-2' });
      expect(b.status).toBe('en_cola');
      expect(t.children.cancelQueued(a.id)).toBe(false);
      expect(t.children.cancelQueued(b.id)).toBe(true);
      expect(t.status(b.id)).toBe('detenida');
      await vi.waitFor(() => expect(t.reports()).toHaveLength(1));
      expect(t.reports()[0].content).toContain(`"${b.title}"`);
      expect(t.reports()[0].content).toContain('fue detenida');
      await t.idle(t.parent.id);

      g.open();
      await vi.waitFor(() => expect(t.status(a.id)).toBe('terminada'));
      await vi.waitFor(() => expect(t.reports()).toHaveLength(2));
      await t.idle(t.parent.id);
      expect(t.mock.calls.some((c) => messageOf(c).startsWith('TAREA-2'))).toBe(false);
      expect(t.status(b.id)).toBe('detenida');
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('una hija que escribe conserva su lugar mientras espera un permiso; la siguiente arranca cuando termina', async () => {
    const g = gate();
    const order: string[] = [];
    const t = await boot(async (req) => {
      if (req.agent.id !== 'cl') return { text: 'ok' };
      if (req.grant?.length) {
        order.push('start A-grant');
        await g.promise;
        order.push('end A-grant');
        return { text: 'A listo' };
      }
      const msg = messageOf(req);
      if (msg.startsWith('TAREA-A')) return { text: '', deniedActions: ['Edit'], deniedDetails: ['Edit (a.ts)'] };
      order.push('start B');
      return { text: 'B listo' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-A' });
      const b = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-B' });
      await vi.waitFor(() => expect(t.status(a.id)).toBe('esperando'));
      await t.idle(a.id);
      expect(t.status(b.id)).toBe('en_cola');
      expect(order).not.toContain('start B');

      const approval = t.core.repo.listMessages(a.id).find((m) => m.approval?.status === 'pending')!;
      void t.core.sessions.answerApproval(approval.id, true);
      await vi.waitFor(() => expect(order).toContain('start A-grant'));
      expect(t.status(a.id)).toBe('corriendo');
      expect(t.status(b.id)).toBe('en_cola');

      g.open();
      await vi.waitFor(() => expect(t.status(b.id)).toBe('terminada'));
      expect(t.status(a.id)).toBe('terminada');
      expect(order).toEqual(['start A-grant', 'end A-grant', 'start B']);
      await vi.waitFor(() => expect(t.reports().map((r) => r.content).join('\n')).toContain('B listo'));
      await t.idle(t.parent.id);
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('detener una hija que quedó esperando un permiso: vence el pedido, avisa y libera el lugar', async () => {
    const t = await boot((req) => {
      if (req.agent.id !== 'cl') return { text: 'ok' };
      if (messageOf(req).startsWith('TAREA-A')) return { text: '', deniedActions: ['Edit'], deniedDetails: ['Edit (a.ts)'] };
      return { text: 'B listo' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-A' });
      const b = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-B' });
      await vi.waitFor(() => expect(t.status(a.id)).toBe('esperando'));
      await t.idle(a.id);
      expect(t.children.cancelQueued(a.id)).toBe(true);
      expect(t.status(a.id)).toBe('detenida');
      const approval = t.core.repo.listMessages(a.id).find((m) => m.approval)!;
      expect(approval.approval?.status).toBe('expired');
      await vi.waitFor(() => expect(t.status(b.id)).toBe('terminada'));
      await vi.waitFor(() => expect(t.reports().map((r) => r.content).join('\n')).toContain('B listo'));
      const all = t.reports().map((r) => r.content).join('\n');
      expect(all).toContain(`"${a.title}" (Claude · sonnet) fue detenida.`);
      await t.idle(t.parent.id);
      expect(t.children.cancelQueued(a.id)).toBe(false);
    } finally {
      await t.core.close();
    }
  });

  it('rechazar el permiso de una hija la detiene, avisa y libera el lugar', async () => {
    const t = await boot((req) => {
      if (req.agent.id !== 'cl') return { text: 'ok' };
      if (messageOf(req).startsWith('TAREA-A')) return { text: '', deniedActions: ['Edit'], deniedDetails: ['Edit (a.ts)'] };
      return { text: 'B listo' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-A' });
      const b = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-B' });
      await vi.waitFor(() => expect(t.status(a.id)).toBe('esperando'));
      await t.idle(a.id);
      expect(t.status(b.id)).toBe('en_cola');
      const approval = t.core.repo.listMessages(a.id).find((m) => m.approval?.status === 'pending')!;
      await t.core.sessions.answerApproval(approval.id, false);
      expect(t.status(a.id)).toBe('detenida');
      await vi.waitFor(() => expect(t.status(b.id)).toBe('terminada'));
      await vi.waitFor(() => expect(t.reports().map((r) => r.content).join('\n')).toContain('B listo'));
      const all = t.reports().map((r) => r.content).join('\n');
      expect(all).toContain(`"${a.title}" (Claude · sonnet) fue detenida.\nResultado:\nSe rechazó el permiso para: Edit (a.ts).`);
      await t.idle(t.parent.id);
    } finally {
      await t.core.close();
    }
  });

  it('si una hija en cola no puede arrancar, queda con error y la cola sigue', async () => {
    const g = gate();
    const t = await boot(async (req) => {
      if (req.agent.id === 'cl' && messageOf(req).startsWith('TAREA-A')) await g.promise;
      return { text: `listo ${messageOf(req).split('\n')[0]}` };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-A' });
      const b = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-B' });
      const c = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-C' });
      const original = t.core.repo.setChildStatus.bind(t.core.repo);
      vi.spyOn(t.core.repo, 'setChildStatus').mockImplementation((id, status) => {
        if (id === b.id && status === 'corriendo') throw new Error('falla al arrancar');
        return original(id, status);
      });
      g.open();
      await vi.waitFor(() => expect(t.status(c.id)).toBe('terminada'));
      expect(t.status(a.id)).toBe('terminada');
      expect(t.status(b.id)).toBe('error');
      expect(t.mock.calls.some((call) => messageOf(call).startsWith('TAREA-B'))).toBe(false);
      await vi.waitFor(() => expect(t.reports().map((r) => r.content).join('\n')).toContain('listo TAREA-C'));
      expect(t.reports().map((r) => r.content).join('\n')).toContain(`"${b.title}" (Claude · sonnet) falló.\nResultado:\nfalla al arrancar`);
      await t.idle(t.parent.id);
    } finally {
      g.open();
      vi.restoreAllMocks();
      await t.core.close();
    }
  });

  it('borrar la principal con una hija activa falla; con la hija terminada la deja suelta', async () => {
    const g = gate();
    const t = await boot(async (req) => {
      if (req.agent.id === 'cl') await g.promise;
      return { text: 'ok' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Algo' });
      expect(() => t.core.sessions.deleteSession(t.parent.id)).toThrow('sesiones hijas trabajando');
      g.open();
      await vi.waitFor(() => expect(t.reports()).toHaveLength(1));
      await t.idle(t.parent.id);
      const updates: WsEvent[] = [];
      t.core.sessions.on('ws', (e: WsEvent) => updates.push(e));
      expect(t.core.sessions.deleteSession(t.parent.id)).toBe(true);
      expect(t.core.repo.getSession(a.id)).toMatchObject({ parentSessionId: null, childStatus: 'terminada' });
      // La UI se entera de que la hija quedó suelta.
      const released = updates.find((e) => e.type === 'session:updated' && e.session.id === a.id);
      expect(released).toMatchObject({ type: 'session:updated', session: { id: a.id, parentSessionId: null } });
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('recoverOnBoot: las hijas activas pasan a interrumpida con un aviso de sistema, sin turno', async () => {
    const t = await boot(() => ({ text: 'ok' }));
    try {
      const mk = (title: string, childStatus: 'corriendo' | 'esperando' | 'en_cola' | 'terminada') =>
        t.core.repo.createSession({
          workspaceId: t.ws.id,
          title,
          accountId: 'cl',
          parentSessionId: t.parent.id,
          childTask: title,
          childStatus,
        });
      const running = mk('Corre', 'corriendo');
      const waiting = mk('Espera', 'esperando');
      const queued = mk('Cola', 'en_cola');
      const done = mk('Listo', 'terminada');
      t.children.recoverOnBoot();
      expect([running, waiting, queued, done].map((s) => t.status(s.id))).toEqual([
        'interrumpida',
        'interrumpida',
        'interrumpida',
        'terminada',
      ]);
      const system = t.core.repo.listMessages(t.parent.id).filter((m) => m.role === 'system').map((m) => m.content);
      expect(system).toEqual([
        'La sesión hija "Corre" se interrumpió al reiniciar Legion.',
        'La sesión hija "Espera" se interrumpió al reiniciar Legion.',
        'La sesión hija "Cola" se interrumpió al reiniciar Legion.',
      ]);
      expect(t.core.sessions.isQueuedOrRunning(t.parent.id)).toBe(false);
      expect(t.mock.calls).toHaveLength(0);
    } finally {
      await t.core.close();
    }
  });

  it('list devuelve las hijas con el resultado solo si no están activas', async () => {
    const g = gate();
    const t = await boot(async (req) => {
      if (messageOf(req).startsWith('Lenta')) await g.promise;
      return { text: `resultado ${messageOf(req).split('\n')[0]}` };
    });
    try {
      const fast = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Rápida', permissionMode: 'plan' });
      const slow = t.children.open({ parentSessionId: t.parent.id, account: 'Codex', task: 'Lenta', permissionMode: 'plan' });
      await vi.waitFor(() => expect(t.status(fast.id)).toBe('terminada'));
      expect(t.children.list(t.parent.id)).toEqual([
        { id: fast.id, title: fast.title, account: 'Claude', model: 'sonnet', status: 'terminada', result: 'resultado Rápida' },
        { id: slow.id, title: slow.title, account: 'Codex', model: 'gpt', status: 'corriendo', result: null },
      ]);
      g.open();
      await vi.waitFor(() => expect(t.status(slow.id)).toBe('terminada'));
      await t.idle(t.parent.id);
    } finally {
      g.open();
      await t.core.close();
    }
  });

  it('borrar una hija activa falla; detenida se puede borrar y la cola de escritura sigue', async () => {
    const t = await boot((req) => {
      if (req.agent.id !== 'cl') return { text: 'ok' };
      if (messageOf(req).startsWith('TAREA-A')) return { text: '', deniedActions: ['Edit'], deniedDetails: ['Edit (a.ts)'] };
      return { text: 'B listo' };
    });
    try {
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-A' });
      const b = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'TAREA-B' });
      await vi.waitFor(() => expect(t.status(a.id)).toBe('esperando'));
      await t.idle(a.id);
      expect(t.status(b.id)).toBe('en_cola');
      const refused = 'La sesión hija está trabajando; detenela antes de borrarla.';
      expect(() => t.core.sessions.deleteSession(a.id)).toThrow(refused);
      expect(() => t.core.sessions.deleteSession(b.id)).toThrow(refused);
      expect(t.core.repo.getSession(a.id)).not.toBeNull();

      expect(t.children.cancelQueued(a.id)).toBe(true);
      expect(t.core.sessions.deleteSession(a.id)).toBe(true);
      await vi.waitFor(() => expect(t.status(b.id)).toBe('terminada'));
      await vi.waitFor(() => expect(t.reports().map((r) => r.content).join('\n')).toContain('B listo'));
      await t.idle(t.parent.id);
    } finally {
      await t.core.close();
    }
  });

  it('un adapter que rechaza al detenerlo termina el turno como detenida, no error', async () => {
    const ends: { sessionId: string; outcome: string }[] = [];
    const t = await boot(async (req) => {
      if (req.agent.id !== 'cl') return { text: 'ok' };
      await new Promise<void>((resolve) => req.signal!.addEventListener('abort', () => resolve()));
      throw new Error('proceso terminado');
    });
    try {
      t.core.sessions.on('turn:end', (e: { sessionId: string; outcome: string }) => ends.push(e));
      const a = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Larga', permissionMode: 'plan' });
      await vi.waitFor(() => expect(t.mock.calls.some((c) => c.agent.id === 'cl')).toBe(true));
      expect(t.core.sessions.cancelTurn(a.id)).toBe(true);
      await vi.waitFor(() => expect(ends.find((e) => e.sessionId === a.id)?.outcome).toBe('detenida'));
      expect(t.status(a.id)).toBe('detenida');
      await vi.waitFor(() => expect(t.reports()).toHaveLength(1));
      expect(t.reports()[0].content).toContain('fue detenida');
      await t.idle(t.parent.id);
    } finally {
      await t.core.close();
    }
  });

  it('tras 10 turnos de aviso seguidos sin mensaje del usuario, guarda el aviso pero no corre otro turno', async () => {
    const PAUSED = 'Legion pausó los avisos automáticos: escribí algo para seguir.';
    const t = await boot(() => ({ text: 'ok' }));
    try {
      // Nueve turnos de aviso ya pasaron (se cuentan desde la base, no desde memoria).
      for (let i = 0; i < 9; i++) {
        t.core.repo.createMessage({ sessionId: t.parent.id, role: 'user', content: `aviso ${i}`, origin: 'child_report' });
        t.core.repo.createMessage({ sessionId: t.parent.id, role: 'assistant', content: 'visto', accountId: 'ag' });
      }
      const parentCalls = () => t.mock.calls.filter((c) => c.agent.id === 'ag').length;
      const paused = () =>
        t.core.repo.listMessages(t.parent.id).filter((m) => m.role === 'system' && m.content === PAUSED);
      const finish = async (task: string) => {
        const child = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task, permissionMode: 'plan' });
        await vi.waitFor(() => expect(t.status(child.id)).toBe('terminada'));
        await vi.waitFor(() => expect(t.reports().some((r) => r.content.includes(child.title))).toBe(true));
        await t.idle(t.parent.id);
      };

      await finish('Décima');
      expect(parentCalls()).toBe(1);
      expect(paused()).toHaveLength(0);

      await finish('Undécima');
      expect(parentCalls()).toBe(1);
      expect(paused()).toHaveLength(1);
      await finish('Duodécima');
      expect(parentCalls()).toBe(1);
      expect(paused()).toHaveLength(1);
      expect(t.reports()).toHaveLength(12);

      // Un mensaje del usuario reinicia la cuenta.
      await t.core.sessions.send(t.parent.id, { message: 'sigo' });
      expect(parentCalls()).toBe(2);
      await finish('Después');
      expect(parentCalls()).toBe(3);
      expect(paused()).toHaveLength(1);
    } finally {
      await t.core.close();
    }
  });

  it('un aviso pausado mientras la principal responde se guarda después de esa respuesta y el modelo lo ve', async () => {
    const PAUSED = 'Legion pausó los avisos automáticos: escribí algo para seguir.';
    const g = gate();
    const t = await boot(async (req) => {
      if (req.agent.id === 'ag' && messageOf(req).includes('Tarea diez')) {
        await g.promise;
        return { text: 'visto diez' };
      }
      return { text: 'ok' };
    });
    try {
      for (let i = 0; i < 9; i++) {
        t.core.repo.createMessage({ sessionId: t.parent.id, role: 'user', content: `aviso ${i}`, origin: 'child_report' });
        t.core.repo.createMessage({ sessionId: t.parent.id, role: 'assistant', content: 'visto', accountId: 'ag' });
      }
      const parentCalls = () => t.mock.calls.filter((c) => c.agent.id === 'ag');

      // El décimo turno de aviso queda corriendo.
      const ten = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Tarea diez', permissionMode: 'plan' });
      await vi.waitFor(() => expect(t.status(ten.id)).toBe('terminada'));
      await vi.waitFor(() => expect(parentCalls()).toHaveLength(1));

      // Otra hija termina mientras tanto: su aviso se pausa, pero no antes de la respuesta en curso.
      const eleven = t.children.open({ parentSessionId: t.parent.id, account: 'Claude', task: 'Tarea once', permissionMode: 'plan' });
      await vi.waitFor(() => expect(t.status(eleven.id)).toBe('terminada'));
      expect(t.reports().some((r) => r.content.includes('Tarea once'))).toBe(false);

      g.open();
      await vi.waitFor(() => expect(t.reports().some((r) => r.content.includes('Tarea once'))).toBe(true));
      await t.idle(t.parent.id);
      expect(parentCalls()).toHaveLength(1);

      const messages = t.core.repo.listMessages(t.parent.id);
      const reply = messages.findIndex((m) => m.role === 'assistant' && m.content === 'visto diez');
      const report = messages.findIndex((m) => m.origin === 'child_report' && m.content.includes('Tarea once'));
      expect(reply).toBeGreaterThan(-1);
      expect(report).toBeGreaterThan(reply);
      expect(messages.filter((m) => m.role === 'system' && m.content === PAUSED)).toHaveLength(1);

      // Cuando el usuario escribe, el aviso pausado llega al modelo.
      await t.core.sessions.send(t.parent.id, { message: 'sigo' });
      expect(parentCalls()).toHaveLength(2);
      expect(parentCalls()[1].prompt).toContain('Tarea once');
    } finally {
      await t.core.close();
    }
  });
});
