import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Message, Specialist } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { startLegionCore } from '../index.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createTempGitRepo(): string {
  const dir = createTempDir('legion-spec-git-');
  execFileSync('git', ['init'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@legion.local'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Legion Test'], { cwd: dir });
  writeFileSync(join(dir, 'README.md'), '# Legion Specialists Test\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
  return dir;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

describe('Hermes 2-Layer Specialists (v0.4)', () => {
  it('runs 3 specialists on 1 account (claude-dev-1) with isolated externalSessionIds and worktree isolation', async () => {
    const gitRepo = createTempGitRepo();
    const dataDir = createTempDir('legion-spec-data-');

    const mock = new MockAdapter((req) => {
      const slugMatch = req.prompt.match(/slug="([a-z0-9_-]+)"/);
      const slug = slugMatch ? slugMatch[1] : 'unknown';
      return {
        text: `Respuesta de @${slug}`,
        externalSessionId: `sess-${slug}-001`,
      };
    });

    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      dataDir,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
    });

    try {
      const ws = core.orchestrator.createWorkspace({ path: gitRepo, name: 'SpecGit' });

      // All 3 specialists (arquitecto, dev-backend, reviewer) share account 'claude-dev-1'
      const dArch = await core.orchestrator.delegateTask({
        workspaceId: ws.id,
        specialistSlug: 'arquitecto',
        prompt: 'Diseñá API REST',
      });
      const dBack = await core.orchestrator.delegateTask({
        workspaceId: ws.id,
        specialistSlug: 'dev-backend',
        prompt: 'Implementá endpoints',
        taskTitle: 'Endpoints API',
      });
      const dRev = await core.orchestrator.delegateTask({
        workspaceId: ws.id,
        specialistSlug: 'reviewer',
        prompt: 'Revisá seguridad',
      });

      expect(dArch.account.id).toBe('claude-dev-1');
      expect(dBack.account.id).toBe('claude-dev-1');
      expect(dRev.account.id).toBe('claude-dev-1');

      // 3 distinct isolated externalSessionIds in specialist_sessions
      expect(dArch.externalSessionId).toBe('sess-arquitecto-001');
      expect(dBack.externalSessionId).toBe('sess-dev-backend-001');
      expect(dRev.externalSessionId).toBe('sess-reviewer-001');

      // Only dev-backend has useWorktree: true
      expect(dArch.branchName).toBeNull();
      expect(dBack.branchName).toBe('legion/dev-backend');
      expect(dBack.worktreePath).toContain('dev-backend');
      expect(dRev.branchName).toBeNull();

      // Re-delegating to dev-backend resumes its own session, not arquitecto/reviewer
      const callsBefore = mock.calls.length;
      await core.orchestrator.delegateTask({
        workspaceId: ws.id,
        specialistSlug: 'dev-backend',
        prompt: 'Agregá tests',
      });
      expect(mock.calls[callsBefore].externalSessionId).toBe('sess-dev-backend-001');
      expect(mock.calls[callsBefore].cwd).toBe(dBack.worktreePath);
    } finally {
      await core.close();
    }
  });

  it('routes @principal chat, delegates to @investigador on shared Antigravity account, switches @principal account preserving Dev sessions, and enforces REST CRUD', async () => {
    const wsDir = createTempDir('legion-spec-ws-');
    const dataDir = createTempDir('legion-spec-rest-');

    let callCounter = 0;
    const mock: MockAdapter = new MockAdapter((req) => {
      callCounter += 1;
      const slugMatch = req.prompt.match(/slug="([a-z0-9_-]+)"/);
      const slug = slugMatch ? slugMatch[1] : 'unknown';
      return {
        text: `OK from @${slug}`,
        externalSessionId: `sess-${slug}-${callCounter}`,
      };
    });

    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      dataDir,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
    });

    try {
      const base = `http://127.0.0.1:${core.port}`;
      const ws = core.orchestrator.createWorkspace({ path: wsDir, name: 'HermesWS', mode: 'folder' });

      // 8 seeded specialists
      const listRes = await fetchJson<{ specialists: Specialist[] }>(`${base}/api/specialists`);
      expect(listRes.status).toBe(200);
      expect(listRes.data.specialists).toHaveLength(8);
      const legionPrimary = listRes.data.specialists.find((s) => s.slug === 'legion')!;
      expect(legionPrimary.isPrimary).toBe(true);

      // Cannot delete primary specialist -> 400
      const delPrimary = await fetchJson<{ error: string }>(`${base}/api/specialists/${legionPrimary.id}`, {
        method: 'DELETE',
      });
      expect(delPrimary.status).toBe(400);

      // Create custom specialist and verify it appears in Tier 2 catalog of @legion
      const customRes = await fetchJson<{ specialist: Specialist }>(`${base}/api/specialists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: 'seo-auditor',
          name: 'SEO Auditor',
          description: 'Audita metadatos y performance web',
          systemPrompt: 'Sos @seo-auditor.',
          accountId: 'legion-free-pool',
          permissionMode: 'plan',
          useWorktree: false,
        }),
      });
      expect(customRes.status).toBe(201);

      // Chat with @legion -> Tier 1 + Tier 2 dynamic catalog (includes @seo-auditor + @investigador)
      const chat1 = await fetchJson<{ replyMessage: Message }>(`${base}/api/workspaces/${ws.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Investigá el codebase y planificá SEO' }),
      });
      expect(chat1.data.replyMessage.fromId).toBe('legion');
      const legionPrompt = mock.calls.at(-1)!.prompt;
      expect(legionPrompt).toContain('<legion_specialist slug="legion"');
      expect(legionPrompt).toContain('delegate_task');
      expect(legionPrompt).toContain('@seo-auditor');

      // Delegate to @investigador (shares gemini-architect with @legion, isolated session) and @dev-frontend (claude-dev-2)
      const invRes = await fetchJson<{ externalSessionId: string }>(`${base}/api/workspaces/${ws.id}/delegate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          specialistSlug: 'investigador',
          prompt: 'Analizá estructura de archivos',
        }),
      });
      expect(invRes.status).toBe(200);
      const frontRes = await fetchJson<{ externalSessionId: string }>(`${base}/api/workspaces/${ws.id}/delegate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          specialistSlug: 'dev-frontend',
          prompt: 'Agregá meta tags',
        }),
      });
      expect(frontRes.status).toBe(200);

      const legionSessionBefore = core.specialistRepo.getSession(ws.id, legionPrimary.id)!.externalSessionId;
      expect(legionSessionBefore).toBeTruthy();
      expect(invRes.data.externalSessionId).not.toBe(legionSessionBefore);

      // Switch @legion's account from gemini-architect to claude-dev-1
      const switchRes = await fetchJson<{ specialist: Specialist; message: Message }>(
        `${base}/api/workspaces/${ws.id}/specialists/${legionPrimary.id}/switch-account`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountId: 'claude-dev-1', reason: 'Cuota Gemini agotada' }),
        }
      );
      expect(switchRes.status).toBe(200);
      expect(switchRes.data.specialist.accountId).toBe('claude-dev-1');
      expect(switchRes.data.message.type).toBe('handoff');

      // @legion externalSessionId cleared, while @investigador & @dev-frontend sessions remained untouched!
      expect(core.specialistRepo.getSession(ws.id, legionPrimary.id)?.externalSessionId).toBeNull();
      const invSpec = core.specialistRepo.getBySlug('investigador')!;
      const frontSpec = core.specialistRepo.getBySlug('dev-frontend')!;
      expect(core.specialistRepo.getSession(ws.id, invSpec.id)?.externalSessionId).toBe(invRes.data.externalSessionId);
      expect(core.specialistRepo.getSession(ws.id, frontSpec.id)?.externalSessionId).toBe(
        frontRes.data.externalSessionId
      );

      // Next chat to @principal runs on claude-dev-1 and injects [RELEVO DE CUENTA] briefing
      await fetchJson<{ replyMessage: Message }>(`${base}/api/workspaces/${ws.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Continuemos el plan' }),
      });
      const postSwitchCall = mock.calls.at(-1)!;
      expect(postSwitchCall.agent.id).toBe('claude-dev-1');
      expect(postSwitchCall.externalSessionId).toBeNull();
      expect(postSwitchCall.prompt).toContain('[RELEVO DE CUENTA]');

      // Update & Delete custom specialist
      const patchCustom = await fetchJson<{ specialist: Specialist }>(
        `${base}/api/specialists/${customRes.data.specialist.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: false }),
        }
      );
      expect(patchCustom.data.specialist.enabled).toBe(false);

      const delCustom = await fetchJson<{ deleted: boolean }>(
        `${base}/api/specialists/${customRes.data.specialist.id}`,
        { method: 'DELETE' }
      );
      expect(delCustom.status).toBe(200);
      expect(delCustom.data.deleted).toBe(true);

      // Verify MCP tools/list includes delegate_task and list_specialists
      const mcpListRes = await fetch(`${base}/mcp?workspaceId=${ws.id}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      const mcpJson = (await mcpListRes.json()) as { result: { tools: Array<{ name: string }> } };
      const toolNames = mcpJson.result.tools.map((t) => t.name);
      expect(toolNames).toEqual(expect.arrayContaining(['delegate_task', 'list_specialists']));
    } finally {
      await core.close();
    }
  });
});
