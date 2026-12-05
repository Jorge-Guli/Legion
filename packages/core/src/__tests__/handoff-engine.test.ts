import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';
import { FileLockService } from '../services/file-lock-service.js';
import { HandoffEngine } from '../services/handoff-engine.js';
import { TeamOrchestrator } from '../services/team-orchestrator.js';
import { WorkspaceManager } from '../services/workspace-manager.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('HandoffEngine & TeamOrchestrator', () => {
  it('swaps Architect from Gemini to Claude 1 while preserving Dev session_ids and resuming Devs cleanly', async () => {
    const wsDir = mkdtempSync(join(tmpdir(), 'legion-handoff-'));
    const dataDir = mkdtempSync(join(tmpdir(), 'legion-data-'));
    tempDirs.push(wsDir, dataDir);

    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const mock = new MockAdapter();
    const registry = new AdapterRegistry({
      antigravity: mock,
      claude: mock,
      opencode: mock,
      mock,
    });
    const wsManager = new WorkspaceManager();
    const fileLocks = new FileLockService(repo);
    const handoff = new HandoffEngine(repo, wsManager);
    const orchestrator = new TeamOrchestrator(repo, registry, wsManager, fileLocks, handoff, {
      dataDir,
      mcpUrl: 'http://127.0.0.1:4780/mcp',
    });

    const ws = orchestrator.createWorkspace({ path: wsDir, name: 'project-x', mode: 'folder' });
    const gemini = repo.createAgent({
      id: 'gemini-arch',
      name: 'Gemini One',
      provider: 'antigravity',
      model: 'gemini-3-pro',
      role: 'architect',
    });
    const claude1 = repo.createAgent({
      id: 'claude-1',
      name: 'Claude 1',
      provider: 'claude',
      model: 'sonnet',
      role: 'dev',
    });
    const claude2 = repo.createAgent({
      id: 'claude-2',
      name: 'Claude 2',
      provider: 'claude',
      model: 'sonnet',
      role: 'dev',
    });

    // 1. Human chats with Gemini Architect
    await orchestrator.sendHumanMessage(ws.id, 'Diseñemos módulo de pagos');
    expect(repo.getSession(ws.id, gemini.id)?.externalSessionId).toBeTruthy();

    // 2. Architect dispatches Dev 1 and Dev 2 (each gets a persistent externalSessionId)
    const d1 = await orchestrator.dispatchDev({
      workspaceId: ws.id,
      agentId: claude1.id,
      prompt: 'Implementa backend API',
      taskTitle: 'Backend API',
    });
    const d2 = await orchestrator.dispatchDev({
      workspaceId: ws.id,
      agentId: claude2.id,
      prompt: 'Implementa frontend UI',
      taskTitle: 'Frontend UI',
    });
    expect(d1.externalSessionId).toBeTruthy();
    expect(d2.externalSessionId).toBeTruthy();
    const dev2OriginalSessionId = d2.externalSessionId!;

    // 3. Gemini hits quota -> 1-click Handoff to Claude 1 (injecting briefing)
    const handoffRes = await orchestrator.triggerHandoff({
      workspaceId: ws.id,
      toAgentId: claude1.id,
      reason: 'Gemini sin cuota',
      injectBriefing: true,
      markFromRateLimited: true,
    });

    // Verify role swap and packet content
    expect(repo.getActiveArchitect()?.id).toBe(claude1.id);
    expect(repo.getAgent(gemini.id)?.role).toBe('idle');
    expect(repo.getAgent(gemini.id)?.status).toBe('rate_limited');
    expect(handoffRes.packet.devSessions.some((s) => s.agentId === claude2.id && s.externalSessionId === dev2OriginalSessionId)).toBe(true);
    expect(handoffRes.message.type).toBe('handoff');

    // 4. Dev 2 session_id remained 100% preserved and is passed as externalSessionId (--resume) on next dispatch
    const callsBefore = mock.calls.length;
    await orchestrator.dispatchDev({
      workspaceId: ws.id,
      agentId: claude2.id,
      prompt: 'Agregá validación de errores al form',
    });
    const lastCall = mock.calls[callsBefore];
    expect(lastCall.agent.id).toBe(claude2.id);
    expect(lastCall.externalSessionId).toBe(dev2OriginalSessionId);

    db.close();
  });
});
