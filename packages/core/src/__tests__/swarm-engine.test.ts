import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BoardMessage, Swarm, SwarmChannel, SwarmMember, Workspace, WsEvent } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';
import { SwarmRepository } from '../db/swarm-repository.js';
import { startLegionCore } from '../index.js';
import { parseMentions, SwarmEngine } from '../services/swarm-engine.js';
import { WorkspaceManager } from '../services/workspace-manager.js';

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
  const dir = createTempDir('legion-swarm-git-');
  execFileSync('git', ['init'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@legion.local'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Legion Test'], { cwd: dir });
  writeFileSync(join(dir, 'README.md'), '# Legion Swarm Test\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
  return dir;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

describe('Swarm Board Engine (v0.2)', () => {
  it('parses @name, @all, @#channel, [done], [stall] and guarantees monotonic #seq', () => {
    const parsed = parseMentions('Hey @backend, @#api-team and @all (ignore dev@example.com) [done] [stall]');
    expect(parsed.mentions).toEqual(['backend', '#api-team', 'all']);
    expect(parsed.isDone).toBe(true);
    expect(parsed.isStall).toBe(true);

    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const swarmRepo = new SwarmRepository(db);
    const wsDir = createTempDir('legion-seq-ws-');
    const ws = repo.createWorkspace({ name: 'SeqWS', path: wsDir, mode: 'folder' });
    const swarm = swarmRepo.createSwarm({ workspaceId: ws.id, title: 'Seq Test' });

    const m1 = swarmRepo.appendBoardMessage({
      swarmId: swarm.id,
      authorName: 'coordinator',
      text: 'first',
      mentions: [],
      isDone: false,
      isStall: false,
    });
    const m2 = swarmRepo.appendBoardMessage({
      swarmId: swarm.id,
      authorName: 'backend',
      text: 'second',
      mentions: [],
      isDone: false,
      isStall: false,
    });
    const m3 = swarmRepo.appendBoardMessage({
      swarmId: swarm.id,
      authorName: 'verifier',
      text: 'third',
      mentions: [],
      isDone: true,
      isStall: false,
    });

    expect([m1.seq, m2.seq, m3.seq]).toEqual([1, 2, 3]);
    expect(swarmRepo.listBoardMessages(swarm.id, { since: 1 }).map((m) => m.seq)).toEqual([2, 3]);
    expect(swarmRepo.listBoardMessages(swarm.id, { seqs: [1, 3] }).map((m) => m.seq)).toEqual([1, 3]);
    db.close();
  });

  it('executes an autonomous 3-hop loop coordinator -> @backend -> @verifier [done] -> @coordinator [done]', async () => {
    const wsDir = createTempDir('legion-3hop-ws-');
    const dataDir = createTempDir('legion-3hop-data-');

    const mock = new MockAdapter((req) => {
      if (req.prompt.includes('Identity: @coordinator')) {
        if (req.prompt.includes('@coordinator [done] Verificacion OK')) {
          return { text: '[done] Feature completada y verificada.' };
        }
        return { text: '@backend Implementa el endpoint /healthz' };
      }
      if (req.prompt.includes('Identity: @backend')) {
        return { text: '@verifier [done] Endpoint implementado' };
      }
      if (req.prompt.includes('Identity: @verifier')) {
        return { text: '@coordinator [done] Verificacion OK' };
      }
      return { text: 'noop' };
    });

    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const swarmRepo = new SwarmRepository(db);
    const adapters = new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock });
    const workspaceManager = new WorkspaceManager();
    const engine = new SwarmEngine(repo, swarmRepo, adapters, workspaceManager, {
      dataDir,
      mcpUrl: 'http://127.0.0.1:4780/mcp',
    });

    const ws = repo.createWorkspace({ name: 'ThreeHop', path: wsDir, mode: 'folder' });
    const agCoord = repo.createAgent({ name: 'Coord', provider: 'antigravity', model: 'gemini-2.5-pro', role: 'architect' });
    const agBack = repo.createAgent({ name: 'Back', provider: 'claude', model: 'claude-sonnet-4-6', role: 'dev' });
    const agVer = repo.createAgent({ name: 'Ver', provider: 'opencode', model: 'deepseek-r1', role: 'dev' });

    const events: WsEvent[] = [];
    engine.on('ws', (e: WsEvent) => events.push(e));

    const swarm = engine.createSwarm(ws.id, '3-Hop Feature');
    engine.addMember(swarm.id, {
      name: 'backend',
      agentId: agBack.id,
      role: 'worker',
      brief: 'Espera ordenes del coordinator',
    });
    engine.addMember(swarm.id, {
      name: 'verifier',
      agentId: agVer.id,
      role: 'verifier',
      brief: 'Verifica entregas de backend',
    });
    // Wait for initial worker briefs to finish before starting coordinator
    await engine.waitForSwarmIdle(swarm.id);

    engine.addMember(swarm.id, {
      name: 'coordinator',
      agentId: agCoord.id,
      role: 'coordinator',
      brief: 'Coordina la feature hasta [done]',
    });

    await engine.waitForSwarmIdle(swarm.id);

    const finalSnap = engine.getSwarmSnapshot(swarm.id)!;
    expect(finalSnap.swarm.status).toBe('done');
    expect(finalSnap.messages.some((m) => m.authorName === 'coordinator' && m.isDone && m.mentions.length === 0)).toBe(true);
    expect(finalSnap.messages.some((m) => m.authorName === 'backend' && m.text.includes('@verifier [done]'))).toBe(true);
    expect(finalSnap.messages.some((m) => m.authorName === 'verifier' && m.text.includes('@coordinator [done]'))).toBe(true);
    expect(events.some((e) => e.type === 'swarm:updated' && e.swarm.status === 'done')).toBe(true);

    // Verify generated MCP config includes swarmId and memberName
    const mcpCfgPath = join(dataDir, 'mcp-configs', `${ws.id}-${swarm.id}-backend.json`);
    expect(existsSync(mcpCfgPath)).toBe(true);
    const mcpCfg = JSON.parse(readFileSync(mcpCfgPath, 'utf8')) as { mcpServers: { legion: { url: string } } };
    expect(mcpCfg.mcpServers.legion.url).toContain(`swarmId=${swarm.id}`);
    expect(mcpCfg.mcpServers.legion.url).toContain('memberName=backend');

    db.close();
  });

  it('supports cross-vendor account failover mid-swarm preserving worktree & history', async () => {
    const gitRepo = createTempGitRepo();
    const dataDir = createTempDir('legion-failover-data-');

    const mock = new MockAdapter((req) => {
      if (req.agent.id === 'claude-1') {
        return {
          text: '',
          exitCode: 1,
          rateLimited: true,
          errorMessage: '429 usage limit reached',
          externalSessionId: 'sess-claude-1',
        };
      }
      if (req.agent.id === 'claude-2') {
        return {
          text: '@coordinator [done] Continuado y completado en el mismo worktree',
          exitCode: 0,
          rateLimited: false,
          externalSessionId: 'sess-claude-2',
        };
      }
      return { text: 'ok' };
    });

    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const swarmRepo = new SwarmRepository(db);
    const adapters = new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock });
    const workspaceManager = new WorkspaceManager();
    const engine = new SwarmEngine(repo, swarmRepo, adapters, workspaceManager, {
      dataDir,
      mcpUrl: 'http://127.0.0.1:4780/mcp',
    });

    const ws = repo.createWorkspace({ name: 'GitFailover', path: gitRepo, mode: 'git' });
    const claude1 = repo.createAgent({
      id: 'claude-1',
      name: 'Claude 1',
      provider: 'claude',
      model: 'claude-sonnet-4-6',
      configDir: 'C:\\temp\\.claude-1',
      role: 'dev',
    });
    const claude2 = repo.createAgent({
      id: 'claude-2',
      name: 'Claude 2',
      provider: 'claude',
      model: 'claude-opus-4-6',
      configDir: 'C:\\temp\\.claude-2',
      role: 'dev',
    });

    const swarm = engine.createSwarm(ws.id, 'Failover Swarm');
    const initialMember = engine.addMember(swarm.id, {
      name: 'backend',
      agentId: claude1.id,
      role: 'worker',
      brief: 'Implementa migracion DB',
      workspaceMode: 'worktree',
    });

    expect(initialMember.worktreePath).toBeTruthy();
    expect(initialMember.branchName).toContain(`swarm-${swarm.id.slice(0, 6)}-backend`);

    await engine.waitForSwarmIdle(swarm.id);

    const limitedMember = engine.getSwarmSnapshot(swarm.id)!.members.find((m) => m.name === 'backend')!;
    expect(limitedMember.state).toBe('rate_limited');
    expect(limitedMember.lastError).toContain('429');
    expect(engine.listMessages(swarm.id).some((m) => m.text.includes('[rate_limit] @backend'))).toBe(true);

    // Failover to Claude 2
    const switched = engine.switchMemberAccount(swarm.id, 'backend', claude2.id, 'Cuota agotada en Claude 1');
    expect(switched.agentId).toBe(claude2.id);
    expect(switched.externalSessionId).toBeNull();
    expect(switched.worktreePath).toBe(initialMember.worktreePath);
    expect(switched.branchName).toBe(initialMember.branchName);
    expect(switched.brief).toBe(initialMember.brief);

    await engine.waitForSwarmIdle(swarm.id);

    const afterMember = engine.getSwarmSnapshot(swarm.id)!.members.find((m) => m.name === 'backend')!;
    expect(afterMember.state).toBe('waiting');
    expect(afterMember.externalSessionId).toBe('sess-claude-2');
    expect(afterMember.worktreePath).toBe(initialMember.worktreePath);
    expect(mock.calls.at(-1)?.cwd).toBe(initialMember.worktreePath);
    expect(mock.calls.at(-1)?.agent.configDir).toBe('C:\\temp\\.claude-2');
    expect(engine.listMessages(swarm.id).some((m) => m.text.includes('Continuado y completado'))).toBe(true);

    db.close();
  });

  it('enforces channel isolation, pause/resume, maxTurns brake, concurrency guard, and checkStall', async () => {
    const wsDir = createTempDir('legion-controls-ws-');
    const dataDir = createTempDir('legion-controls-data-');

    const wokenByPrompt: Array<{ name: string; prompt: string }> = [];
    const mock = new MockAdapter(async (req) => {
      const nameMatch = req.prompt.match(/Identity: @([a-z0-9_-]+)/);
      const name = nameMatch ? nameMatch[1] : 'unknown';
      wokenByPrompt.push({ name, prompt: req.prompt });
      // Small async yield to exercise concurrency guard
      await new Promise((r) => setTimeout(r, 15));
      return { text: `ack from ${name}` };
    });

    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const swarmRepo = new SwarmRepository(db);
    const adapters = new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock });
    const engine = new SwarmEngine(repo, swarmRepo, adapters, new WorkspaceManager(), {
      dataDir,
      mcpUrl: 'http://127.0.0.1:4780/mcp',
    });

    const ws = repo.createWorkspace({ name: 'ControlsWS', path: wsDir, mode: 'folder' });
    const agent = repo.createAgent({ name: 'Worker', provider: 'claude', model: 'claude-sonnet-4-6' });

    const swarm = engine.createSwarm(ws.id, 'Controls Swarm', 5);
    const secretChan = engine.createChannel(swarm.id, 'secret', 'Private topic');
    expect(secretChan.name).toBe('secret');

    engine.addMember(swarm.id, {
      name: 'alpha',
      agentId: agent.id,
      brief: 'Only main',
      channels: ['main'],
    });
    engine.addMember(swarm.id, {
      name: 'beta',
      agentId: agent.id,
      brief: 'Main and secret',
      channels: ['main', 'secret'],
    });
    await engine.waitForSwarmIdle(swarm.id);
    wokenByPrompt.length = 0;

    // Channel isolation: @all in 'secret' wakes only beta, never alpha
    engine.postMessage(swarm.id, {
      authorName: 'human',
      text: '@all Secret payload XYZZY',
      channel: 'secret',
    });
    await engine.waitForSwarmIdle(swarm.id);

    expect(wokenByPrompt.map((w) => w.name)).toEqual(['beta']);
    expect(wokenByPrompt[0].prompt).toContain('Secret payload XYZZY');
    wokenByPrompt.length = 0;

    // Pause / Resume
    const paused = engine.pauseSwarm(swarm.id);
    expect(paused.status).toBe('paused');
    engine.postMessage(swarm.id, {
      authorName: 'human',
      text: '@alpha Wake after resume',
      channel: 'main',
    });
    await engine.waitForSwarmIdle(swarm.id);
    expect(wokenByPrompt).toHaveLength(0);

    const resumed = engine.resumeSwarm(swarm.id);
    expect(resumed.status).toBe('active');
    await engine.waitForSwarmIdle(swarm.id);
    expect(wokenByPrompt.map((w) => w.name)).toEqual(['alpha']);

    // Check stall when all active members are waiting
    const stall = engine.checkStall(swarm.id);
    expect(stall.stalled).toBe(true);
    expect(stall.message?.isStall).toBe(true);
    await engine.waitForSwarmIdle(swarm.id);

    // maxTurns brake (swarm maxTurns = 5; already used 4 turns: alpha brief, beta brief, secret beta, resumed alpha)
    engine.postMessage(swarm.id, { authorName: 'human', text: '@alpha turn 5' });
    await engine.waitForSwarmIdle(swarm.id);
    engine.postMessage(swarm.id, { authorName: 'human', text: '@alpha turn 6 exceeds maxTurns' });
    await engine.waitForSwarmIdle(swarm.id);

    const afterBrake = engine.getSwarmSnapshot(swarm.id)!;
    expect(afterBrake.swarm.status).toBe('paused');
    expect(afterBrake.swarm.turnCount).toBe(5);
    expect(afterBrake.messages.some((m) => m.text.includes('[paused] Límite de turnos alcanzado'))).toBe(true);

    db.close();
  });

  it('guards per-member concurrency with pendingWakeups and skips auto-post when board_post was called', async () => {
    const wsDir = createTempDir('legion-conc-ws-');
    const dataDir = createTempDir('legion-conc-data-');

    let inFlightForWorker = 0;
    let maxConcurrentForWorker = 0;
    let workerTurns = 0;
    let engineRef: SwarmEngine | null = null;
    let swarmIdRef = '';

    const mock = new MockAdapter(async (req) => {
      if (req.prompt.includes('Identity: @worker')) {
        inFlightForWorker += 1;
        maxConcurrentForWorker = Math.max(maxConcurrentForWorker, inFlightForWorker);
        workerTurns += 1;
        await new Promise((r) => setTimeout(r, 40));
        // Simulate calling board_post MCP tool during turn 1
        if (workerTurns === 1 && engineRef) {
          engineRef.postMessage(swarmIdRef, {
            authorName: 'worker',
            text: 'Posted explicitly via board_post',
            channel: 'main',
          });
          inFlightForWorker -= 1;
          return { text: 'Ignored duplicate return text when board_post used' };
        }
        inFlightForWorker -= 1;
        return { text: 'Turn 2 auto-posted reply' };
      }
      return { text: 'ok' };
    });

    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const swarmRepo = new SwarmRepository(db);
    const adapters = new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock });
    const engine = new SwarmEngine(repo, swarmRepo, adapters, new WorkspaceManager(), {
      dataDir,
      mcpUrl: 'http://127.0.0.1:4780/mcp',
    });
    engineRef = engine;

    const ws = repo.createWorkspace({ name: 'ConcWS', path: wsDir, mode: 'folder' });
    const agent = repo.createAgent({ name: 'Worker', provider: 'claude', model: 'claude-sonnet-4-6' });
    const swarm = engine.createSwarm(ws.id, 'Concurrency Swarm', 10);
    swarmIdRef = swarm.id;

    engine.addMember(swarm.id, {
      name: 'worker',
      agentId: agent.id,
      brief: 'First turn brief',
    });

    // Wait briefly so turn 1 is actively running, then send another mention while working
    await new Promise((r) => setTimeout(r, 15));
    engine.postMessage(swarm.id, {
      authorName: 'human',
      text: '@worker Second message while working',
      channel: 'main',
    });

    await engine.waitForSwarmIdle(swarm.id);

    expect(maxConcurrentForWorker).toBe(1);
    expect(workerTurns).toBe(2);

    const msgs = engine.listMessages(swarm.id);
    expect(msgs.some((m) => m.text === 'Posted explicitly via board_post')).toBe(true);
    expect(msgs.some((m) => m.text.includes('Ignored duplicate return text'))).toBe(false);
    expect(msgs.some((m) => m.text === 'Turn 2 auto-posted reply')).toBe(true);

    db.close();
  });

  it('exposes REST Swarm endpoints and registers 7 Swarm MCP tools', async () => {
    const wsDir = createTempDir('legion-rest-swarm-ws-');
    const dataDir = createTempDir('legion-rest-swarm-data-');

    const mock = new MockAdapter((req) => ({
      text: `[done] handled ${req.agent.name}`,
    }));

    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      dataDir,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
    });

    try {
      const base = `http://127.0.0.1:${core.port}`;

      const wsRes = await fetchJson<{ workspace: Workspace }>(`${base}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: wsDir, name: 'SwarmREST' }),
      });
      const wsId = wsRes.data.workspace.id;

      // Create swarm
      const createRes = await fetchJson<{ swarm: Swarm }>(`${base}/api/workspaces/${wsId}/swarms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'REST Swarm', maxTurns: 10 }),
      });
      expect(createRes.status).toBe(201);
      const swarmId = createRes.data.swarm.id;

      // List swarms
      const listRes = await fetchJson<{ swarms: Swarm[] }>(`${base}/api/workspaces/${wsId}/swarms`);
      expect(listRes.data.swarms.map((s) => s.id)).toContain(swarmId);

      // Create channel
      const chanRes = await fetchJson<{ channel: SwarmChannel }>(`${base}/api/swarms/${swarmId}/channels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'backend', topic: 'API tasks' }),
      });
      expect(chanRes.status).toBe(201);
      expect(chanRes.data.channel.name).toBe('backend');

      // Add member
      const memberRes = await fetchJson<{ member: SwarmMember }>(`${base}/api/swarms/${swarmId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'backend',
          agentId: 'claude-dev-1',
          role: 'worker',
          brief: 'Build REST routes',
          channels: ['main', 'backend'],
        }),
      });
      expect(memberRes.status).toBe(201);
      await core.swarmEngine.waitForSwarmIdle(swarmId);

      // Post message
      const postRes = await fetchJson<{ message: BoardMessage }>(`${base}/api/swarms/${swarmId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorName: 'human', text: '@backend status?' }),
      });
      expect(postRes.status).toBe(201);
      await core.swarmEngine.waitForSwarmIdle(swarmId);

      // Switch account
      const switchRes = await fetchJson<{ member: SwarmMember }>(
        `${base}/api/swarms/${swarmId}/members/backend/switch-account`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newAgentId: 'claude-dev-2', reason: 'REST failover' }),
        }
      );
      expect(switchRes.status).toBe(200);
      expect(switchRes.data.member.agentId).toBe('claude-dev-2');
      await core.swarmEngine.waitForSwarmIdle(swarmId);

      // Pause, Resume, Check-stall
      const pauseRes = await fetchJson<{ swarm: Swarm }>(`${base}/api/swarms/${swarmId}/pause`, { method: 'POST' });
      expect(pauseRes.data.swarm.status).toBe('paused');

      const resumeRes = await fetchJson<{ swarm: Swarm }>(`${base}/api/swarms/${swarmId}/resume`, { method: 'POST' });
      expect(resumeRes.data.swarm.status).toBe('active');

      const stallRes = await fetchJson<{ stalled: boolean; message: BoardMessage | null }>(
        `${base}/api/swarms/${swarmId}/check-stall`,
        { method: 'POST' }
      );
      expect(stallRes.data.stalled).toBe(true);

      // Kill member
      const killRes = await fetchJson<{ member: SwarmMember }>(`${base}/api/swarms/${swarmId}/members/backend`, {
        method: 'DELETE',
      });
      expect(killRes.data.member.state).toBe('killed');

      // Snapshot GET /api/swarms/:swarmId
      const snapRes = await fetchJson<{
        swarm: Swarm;
        channels: SwarmChannel[];
        members: SwarmMember[];
        messages: BoardMessage[];
      }>(`${base}/api/swarms/${swarmId}`);
      expect(snapRes.status).toBe(200);
      expect(snapRes.data.channels.length).toBeGreaterThanOrEqual(2);
      expect(snapRes.data.members.some((m) => m.name === 'backend' && m.state === 'killed')).toBe(true);
      expect(snapRes.data.messages.length).toBeGreaterThanOrEqual(3);

      // Verify MCP tools/list includes all 7 Swarm tools
      const mcpListRes = await fetch(`${base}/mcp?workspaceId=${wsId}&swarmId=${swarmId}&memberName=coordinator`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        }),
      });
      expect(mcpListRes.status).toBe(200);
      const mcpJson = (await mcpListRes.json()) as { result: { tools: Array<{ name: string }> } };
      const toolNames = mcpJson.result.tools.map((t) => t.name);
      expect(toolNames).toEqual(
        expect.arrayContaining([
          'board_post',
          'board_read',
          'swarm_status',
          'swarm_add_member',
          'swarm_switch_account',
          'swarm_kill_member',
          'swarm_create_channel',
        ])
      );
    } finally {
      await core.close();
    }
  });
});
