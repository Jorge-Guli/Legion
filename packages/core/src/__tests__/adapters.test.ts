import { describe, expect, it } from 'vitest';
import type { AgentProfile } from '@legion/shared';
import { AntigravityAdapter } from '../adapters/antigravity.js';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { runAcpTurn, toLivePermission } from '../adapters/acp-client.js';
import { buildAppServerArgs, CodexAdapter, codexPolicy, parseCodexModel } from '../adapters/codex.js';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ClaudeAdapter, toLiveRequest } from '../adapters/claude.js';
import { parseAgyModelsOutput, parseOpenCodeModelsOutput, resolveExecutable } from '../adapters/discovery.js';
import { OpenCodeAdapter } from '../adapters/opencode.js';
import { QWEN_SETTINGS, QwenAdapter, qwenMode } from '../adapters/qwen.js';
import { isLegionTool, isRateLimitText, LEGION_MCP_TOOLS } from '../adapters/types.js';

describe('Adapters', () => {
  it('runs Qwen Code with the endpoint only in env and its own QWEN_HOME', () => {
    const adapter = new QwenAdapter({ home: 'C:/legion-data/qwen', cliPath: 'C:/vendor/qwen/cli.js' });
    const spec = adapter.buildCommand({
      agent: {
        id: 'or-1',
        name: 'OpenRouter',
        provider: 'qwen',
        model: 'openrouter/free',
        configDir: null,
        baseUrl: 'http://127.0.0.1:4780/v1/accounts/or-1',
        hasApiKey: true,
        endpointPreset: 'openrouter',
        status: 'ready',
        lastError: null,
        favorite: false,
        createdAt: '',
        updatedAt: '',
      },
      prompt: 'hola',
      cwd: 'C:/repo',
      apiKey: 'proxy-token',
      extraDirs: ['C:/otra'],
    });
    expect(spec.command).toBe(process.execPath);
    expect(spec.args.slice(0, 4)).toEqual(['C:/vendor/qwen/cli.js', '--acp', '--auth-type', 'openai']);
    expect(spec.args).toContain('--include-directories');
    // La clave real nunca llega al CLI: solo la URL del proxy de Legion y su token.
    expect(spec.env).toMatchObject({
      QWEN_HOME: 'C:/legion-data/qwen',
      QWEN_CODE_NO_RELAUNCH: '1',
      OPENAI_BASE_URL: 'http://127.0.0.1:4780/v1/accounts/or-1',
      OPENAI_API_KEY: 'proxy-token',
      OPENAI_MODEL: 'openrouter/free',
    });
    expect(qwenMode('plan')).toBe('plan');
    expect(qwenMode('auto')).toBe('auto-edit');
    expect(qwenMode('bypass')).toBe('yolo');
    expect(QWEN_SETTINGS.skills.disabledLevels).toEqual(['user']);
    expect(QWEN_SETTINGS.memory.enableManagedAutoMemory).toBe(false);
  });


  it('builds ClaudeAdapter command with isolated CLAUDE_CONFIG_DIR, --resume and permission mode', () => {
    const adapter = new ClaudeAdapter('C:/fake/claude.exe');
    const spec = adapter.buildCommand({
      agent: {
        id: 'claude-2',
        name: 'Claude 2',
        provider: 'claude',
        model: 'sonnet',
        configDir: 'C:/Users/jorge/.claude-cuenta2',
        baseUrl: null,
        hasApiKey: false,
        endpointPreset: null,
        status: 'ready',
        lastError: null,
        favorite: false,
        createdAt: '',
        updatedAt: '',
      },
      prompt: 'Fix auth bug',
      cwd: 'C:/repo',
      externalSessionId: 'sess-xyz-123',
      permissionMode: 'auto',
    });

    expect(spec.command).toBe('C:/fake/claude.exe');
    expect(spec.args).toContain('--resume');
    expect(spec.args).toContain('sess-xyz-123');
    expect(spec.args).not.toContain('--mcp-config');
    expect(spec.args).toContain('--permission-mode');
    expect(spec.args).toEqual(expect.arrayContaining(['--permission-mode', 'auto']));
    expect(spec.env.CLAUDE_CONFIG_DIR).toBe('C:/Users/jorge/.claude-cuenta2');
  });

  it('builds AntigravityAdapter and OpenCodeAdapter commands with session resume flags', () => {
    const agy = new AntigravityAdapter('C:/fake/agy.exe');
    const agySpec = agy.buildCommand({
      agent: {
        id: 'gem-1',
        name: 'Gemini',
        provider: 'antigravity',
        model: 'gemini-3-pro',
        configDir: null,
        baseUrl: null,
        hasApiKey: false,
        endpointPreset: null,
        status: 'ready',
        lastError: null,
        favorite: false,
        createdAt: '',
        updatedAt: '',
      },
      prompt: 'Plan system',
      cwd: 'C:/repo',
      externalSessionId: 'conv-99',
      permissionMode: 'plan',
    });
    expect(agySpec.args).toContain('--conversation');
    expect(agySpec.args).toContain('conv-99');
    expect(agySpec.args).toContain('--mode');
    expect(agySpec.args).toContain('plan');

    const base = { agent: { ...agySpecAgent() }, prompt: 'x', cwd: 'C:/repo', extraDirs: ['C:/otra'] };
    expect(agy.buildCommand({ ...base, permissionMode: 'auto' }).args).toEqual(
      expect.arrayContaining(['--mode', 'auto', '--sandbox', '--add-dir', 'C:/otra'])
    );
    expect(agy.buildCommand({ ...base, permissionMode: 'bypass' }).args).toContain('--dangerously-skip-permissions');
    const claudeArgs = new ClaudeAdapter('C:/fake/claude.exe').buildCommand({
      ...base,
      agent: { ...base.agent, provider: 'claude' },
      permissionMode: 'bypass',
    }).args;
    expect(claudeArgs).toEqual(expect.arrayContaining(['--permission-mode', 'bypassPermissions', '--add-dir', 'C:/otra']));

    const oc = new OpenCodeAdapter('C:/fake/opencode.exe');
    const ocSpec = oc.buildCommand({
      agent: {
        id: 'ds-1',
        name: 'DeepSeek',
        provider: 'opencode',
        model: 'deepseek/deepseek-chat',
        configDir: null,
        baseUrl: null,
        hasApiKey: false,
        endpointPreset: null,
        status: 'ready',
        lastError: null,
        favorite: false,
        createdAt: '',
        updatedAt: '',
      },
      prompt: 'Write tests',
      cwd: 'C:/repo',
      externalSessionId: 'oc-sess-1',
    });
    expect(ocSpec.args[0]).toBe('run');
    expect(ocSpec.args).toContain('-s');
    expect(ocSpec.args).toContain('oc-sess-1');
    expect(ocSpec.args).toContain('-m');
    expect(ocSpec.args).toContain('deepseek/deepseek-chat');
  });

  it('injects OPENCODE_CONFIG_CONTENT with legion_endpoint provider', () => {
    const oc = new OpenCodeAdapter('C:/fake/opencode.exe');
    const spec = oc.buildCommand({
      agent: {
        id: 'oc-ollama',
        name: 'Ollama Qwen',
        provider: 'opencode',
        model: 'qwen2.5-coder:14b',
        configDir: null,
        baseUrl: 'http://localhost:11434/v1',
        hasApiKey: true,
        endpointPreset: 'ollama',
        status: 'ready',
        lastError: null,
        favorite: false,
        createdAt: '',
        updatedAt: '',
      },
      prompt: 'Implementa parser',
      cwd: 'C:/repo',
      apiKey: 'secret-token-123',
    });

    expect(spec.args).toContain('-m');
    expect(spec.args).toContain('legion_endpoint/qwen2.5-coder:14b');
    expect(spec.env.OPENCODE_CONFIG_CONTENT).toBeDefined();

    const parsed = JSON.parse(spec.env.OPENCODE_CONFIG_CONTENT!) as {
      model: string;
      provider: {
        legion_endpoint: {
          npm: string;
          name: string;
          options: { baseURL: string; apiKey: string };
          models: Record<string, { name: string }>;
        };
      };
      mcp?: unknown;
    };

    expect(parsed.model).toBe('legion_endpoint/qwen2.5-coder:14b');
    expect(parsed.provider.legion_endpoint.npm).toBe('@ai-sdk/openai-compatible');
    expect(parsed.provider.legion_endpoint.options.baseURL).toBe('http://localhost:11434/v1');
    expect(parsed.provider.legion_endpoint.options.apiKey).toBe('secret-token-123');
    expect(parsed.provider.legion_endpoint.models['qwen2.5-coder:14b']).toEqual({ name: 'qwen2.5-coder:14b' });
    expect(parsed.mcp).toBeUndefined();
  });

  it('detects rate limit messages cleanly', () => {
    expect(isRateLimitText('Error 429: Too Many Requests')).toBe(true);
    expect(isRateLimitText('You have hit your usage limit. Try again in 3 hours.')).toBe(true);
    expect(isRateLimitText('Quota exceeded for model')).toBe(true);
    expect(isRateLimitText('Build succeeded with 0 errors')).toBe(false);
  });

  it('parses agy models tab-separated output cleanly', () => {
    const sample = [
      'Fetching available models...',
      '',
      'gemini-4-neon-high\tGemini 4 Neon (High)',
      'gemini-4-carbon-medium\tGemini 4 Carbon (Medium)',
      'gemini-4-neon-high\tGemini 4 Neon (High)',
      'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
    ].join('\n');

    expect(parseAgyModelsOutput(sample)).toEqual([
      { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
      { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
      { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
    ]);
  });

  it('splits Claude model:effort syntax into --model and --effort flags', () => {
    const adapter = new ClaudeAdapter('C:/fake/claude.exe');
    const spec = adapter.buildCommand({
      agent: {
        id: 'claude-1',
        name: 'Claude 1',
        provider: 'claude',
        model: 'opus:max',
        configDir: null,
        baseUrl: null,
        hasApiKey: false,
        endpointPreset: null,
        status: 'ready',
        lastError: null,
        favorite: false,
        createdAt: '',
        updatedAt: '',
      },
      prompt: 'Audit security',
      cwd: 'C:/repo',
    });
    const modelIdx = spec.args.indexOf('--model');
    expect(spec.args[modelIdx + 1]).toBe('opus');
    const effortIdx = spec.args.indexOf('--effort');
    expect(spec.args[effortIdx + 1]).toBe('max');
  });

  it('extracts clean error messages from OpenCode NDJSON error events and parses opencode models', () => {
    const oc = new OpenCodeAdapter('C:/fake/opencode.exe');
    const raw = [
      JSON.stringify({
        type: 'error',
        timestamp: 1796481147436,
        sessionID: 'ses_abc',
        error: { name: 'UnknownError', data: { message: 'Model not found: deepseek/deepseek-chat.' } },
      }),
    ].join('\n');

    const parsed = oc.parseOutput(raw, '', 0, null);
    expect(parsed.exitCode).toBe(1);
    expect(parsed.externalSessionId).toBe('ses_abc');
    expect(parsed.errorMessage).toContain('Model not found: deepseek/deepseek-chat.');

    expect(
      parseOpenCodeModelsOutput('opencode/deepseek-v4-pro\nopencode/big-pickle\nFetching...\nopencode/deepseek-v4-pro\n')
    ).toEqual([
      { id: 'opencode/deepseek-v4-pro', label: 'opencode/deepseek-v4-pro' },
      { id: 'opencode/big-pickle', label: 'opencode/big-pickle' },
    ]);
  });
});

describe('Rate-limit detection (sin falsos positivos)', () => {
  const claude = new ClaudeAdapter('C:/fake/claude.exe');

  it('no marca rate limit en una respuesta exitosa que menciona "usage limit" / 429', () => {
    const stdout = JSON.stringify({
      type: 'result',
      is_error: false,
      duration_ms: 429,
      session_id: 'abc',
      result: 'Revisé el manejo de rate limit y el usage limit reached; el HTTP 429 se reintenta.',
    });
    const res = claude.parseOutput(stdout, '', 0);
    expect(res.rateLimited).toBe(false);
    expect(res.errorMessage).toBeNull();
  });

  it('marca rate limit cuando la ejecución falla con mensaje de límite', () => {
    const stdout = JSON.stringify({
      type: 'result',
      is_error: true,
      result: 'Claude AI usage limit reached|1765000000',
    });
    const res = claude.parseOutput(stdout, '', 1);
    expect(res.rateLimited).toBe(true);
  });

  it('Antigravity con response vacía y acciones denegadas: sin JSON crudo, con la lista de denegadas', () => {
    const out = JSON.stringify({
      conversation_id: 'f142f6db',
      status: 'SUCCESS',
      response: '',
      num_turns: 1,
      denied_actions: [{ action: 'command', display_name: 'Bash' }],
    });
    const res = new AntigravityAdapter('agy').parseOutput(out, '', 0, null);
    expect(res.text).toBe('');
    expect(res.externalSessionId).toBe('f142f6db');
    expect(res.deniedActions).toEqual(['Bash']);

    const ok = new AntigravityAdapter('agy').parseOutput(JSON.stringify({ conversation_id: 'c1', response: 'Listo' }), '', 0, null);
    expect(ok.text).toBe('Listo');

    const claude = new ClaudeAdapter('claude').parseOutput(
      JSON.stringify({ session_id: 's1', result: '', permission_denials: [{ tool_name: 'Bash' }] }),
      '',
      0,
      null
    );
    expect(claude.text).toBe('');
    expect(claude.deniedActions).toEqual(['Bash']);

    // Salida que no es JSON: se usa tal cual
    expect(new AntigravityAdapter('agy').parseOutput('hola', '', 0, null).text).toBe('hola');
  });
});

function agySpecAgent() {
  return {
    id: 'gem-1',
    name: 'Gemini',
    provider: 'antigravity' as const,
    model: '',
    configDir: null,
    baseUrl: null,
    hasApiKey: false,
    endpointPreset: null,
    status: 'ready' as const,
    lastError: null,
    favorite: false,
    createdAt: '',
    updatedAt: '',
  };
}

describe('extractDeniedDetails', () => {
  it('muestra herramienta y objetivo cuando el CLI lo informa', async () => {
    const { extractDeniedDetails } = await import('../adapters/cli-base.js');
    expect(
      extractDeniedDetails([
        { denied_actions: [{ display_name: 'Bash', target: 'npm test' }, { display_name: 'Edit' }] },
        { permission_denials: [{ tool_name: 'Write', tool_input: { file_path: 'index.html' } }] },
      ])
    ).toEqual(['Bash (npm test)', 'Edit', 'Write (index.html)']);
  });
});

describe('ClaudeAdapter en vivo (permission prompts por stdio)', () => {
  // CLI falso que habla el protocolo stream-json de Claude Code: pide permiso para Bash, después pregunta.
  const FAKE_CLI = `
import { createInterface } from 'node:readline';
const out = (o) => process.stdout.write(JSON.stringify(o) + String.fromCharCode(10));
const args = process.argv.slice(2).join(' ');
const waiting = new Map();
const ask = (id, tool_name, input) => new Promise((resolve) => {
  waiting.set(id, resolve);
  out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name, input } });
});
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_response') { waiting.get(m.response.request_id)?.(m.response.response); return; }
  if (m.type !== 'user') return;
  out({ type: 'system', subtype: 'init', session_id: 'fake-sess' });
  const bash = await ask('r1', 'Bash', { command: 'npm test' });
  const q = await ask('r2', 'AskUserQuestion', { questions: [{ question: 'Color?', options: [{ label: 'Rojo' }, { label: 'Azul' }] }] });
  out({ type: 'result', subtype: 'success', is_error: false, session_id: 'fake-sess',
    result: 'bash=' + bash.behavior + ' color=' + (q.updatedInput?.answers?.['Color?'] ?? '-') + ' live=' + args.includes('--permission-prompt-tool stdio'),
    permission_denials: bash.behavior === 'deny' ? [{ tool_name: 'Bash', tool_input: { command: 'npm test' } }] : [] });
});
`;

  function fakeClaude(): string {
    const dir = mkdtempSync(join(tmpdir(), 'legion-fake-claude-'));
    writeFileSync(join(dir, 'fake.mjs'), FAKE_CLI);
    if (process.platform === 'win32') {
      const cmd = join(dir, 'claude.cmd');
      writeFileSync(cmd, `@"${process.execPath}" "%~dp0fake.mjs" %*\r\n`);
      return cmd;
    }
    const sh = join(dir, 'claude');
    writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake.mjs" "$@"\n`);
    chmodSync(sh, 0o755);
    return sh;
  }

  const agent = {
    id: 'c1', name: 'Claude', provider: 'claude' as const, model: 'haiku', configDir: null, baseUrl: null,
    hasApiKey: false, endpointPreset: null, status: 'ready' as const, lastError: null, favorite: false, createdAt: '', updatedAt: '',
  };

  it('pausa el turno, pregunta a Legion y le contesta al CLI (permitir/rechazar/responder)', async () => {
    const adapter = new ClaudeAdapter(fakeClaude());
    const asked: string[] = [];
    const res = await adapter.run({
      agent,
      prompt: 'hacé algo',
      cwd: tmpdir(),
      permissionMode: 'auto',
      onPermissionRequest: async (r) => {
        asked.push(`${r.kind}:${r.details.join('|')}`);
        return r.kind === 'question' ? { approve: true, answers: { 'Color?': 'Azul' } } : { approve: false };
      },
    });
    expect(asked).toEqual(['tool:Bash (npm test)', 'question:Color?']);
    expect(res.text).toBe('bash=deny color=Azul live=true');
    expect(res.externalSessionId).toBe('fake-sess');
    expect(res.exitCode).toBe(0);
    // Lo que el usuario ya rechazó en vivo no se vuelve a preguntar al final.
    expect(res.deniedActions).toEqual([]);
  }, 20_000);

  it('traduce ExitPlanMode y AskUserQuestion a pedidos de Legion', () => {
    expect(toLiveRequest('ExitPlanMode', { plan: '1. hacer' })).toMatchObject({ kind: 'plan', plan: '1. hacer' });
    expect(toLiveRequest('Write', { file_path: 'a.txt', content: 'x' })).toEqual({ kind: 'tool', toolName: 'Write', details: ['Write (a.txt)'] });
    const q = toLiveRequest('AskUserQuestion', { questions: [{ question: '¿?', header: 'H', options: [{ label: 'A', description: 'd' }] }] });
    expect(q.questions).toEqual([{ question: '¿?', header: 'H', multiSelect: false, options: [{ label: 'A', description: 'd' }] }]);
  });
});

describe('Cliente ACP (agy / opencode en vivo)', () => {
  // Agente ACP falso: anuncia modos, pide permiso para un comando y le pide al cliente escribir un archivo.
  const FAKE_ACP = `
import { createInterface } from 'node:readline';
const NL = String.fromCharCode(10);
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + NL);
const waiting = new Map();
let next = 1000;
const ask = (method, params) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); out({ id, method, params }); });
const state = { mode: 'default', model: 'm-default', resumed: null, dirs: null };
const update = (sessionId, u) => out({ method: 'session/update', params: { sessionId, update: u } });
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) { waiting.get(m.id)?.(m.result ?? { error: m.error }); return; }
  const p = m.params ?? {};
  const reply = (result) => out({ id: m.id, result });
  const session = (id) => ({ sessionId: id, modes: { currentModeId: state.mode, availableModes: [{ id: 'default' }, { id: 'auto' }, { id: 'plan' }] }, models: { currentModelId: state.model } });
  switch (m.method) {
    case 'initialize': return reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, additionalDirectories: {} } } });
    case 'session/new': state.dirs = p.additionalDirectories ?? null; return reply(session('nuevo-1'));
    case 'session/resume': state.resumed = p.sessionId; return reply(session(p.sessionId));
    case 'session/set_mode': state.mode = p.modeId; return reply({});
    case 'session/set_model': state.model = p.modelId; return reply({});
    case 'session/prompt': {
      const sid = p.sessionId;
      update(sid, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'npm test', kind: 'execute', status: 'pending', rawInput: { command: 'npm test' } });
      const perm = await ask('session/request_permission', { sessionId: sid, toolCall: { toolCallId: 't1' }, options: [
        { optionId: 'si', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Deny', kind: 'reject_once' }] });
      const choice = perm.outcome?.optionId ?? 'cancelled';
      const w = await ask('fs/write_text_file', { sessionId: sid, path: p.prompt[0].text.split('|')[1], content: 'ESCRITO' });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'perm=' + choice } });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' mode=' + state.mode + ' model=' + state.model } });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' resumed=' + state.resumed + ' dirs=' + JSON.stringify(state.dirs) + ' write=' + (w && !w.error) } });
      reply({ stopReason: 'end_turn' });
      // Como opencode: el último fragmento llega después de responder el prompt.
      setTimeout(() => update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' fin' } }), 100);
      return;
    }
    default: out({ id: m.id, error: { code: -32601, message: 'no' } });
  }
});
`;

  const agyAgent = {
    id: 'a1', name: 'Agy', provider: 'antigravity' as const, model: 'm-elegido', configDir: null, baseUrl: null,
    hasApiKey: false, endpointPreset: null, status: 'ready' as const, lastError: null, favorite: false, createdAt: '', updatedAt: '',
  };

  it('pide permiso en vivo, escribe archivos por el CLI y aplica modo, modelo y carpetas extra', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'legion-acp-'));
    const target = join(dir, 'sub', 'salida.txt');
    const adapter = new AntigravityAdapter(writeFakeCli(FAKE_ACP, 'agy'));
    const asked: string[] = [];
    const res = await adapter.run({
      agent: agyAgent,
      prompt: `hacé algo|${target}`,
      cwd: dir,
      permissionMode: 'auto',
      extraDirs: ['C:/otra'],
      onPermissionRequest: async (r) => {
        asked.push(r.details.join('|'));
        return { approve: true };
      },
    });
    expect(res.errorMessage).toBeNull();
    expect(asked).toEqual(['Comando (npm test)']);
    expect(res.text).toBe('perm=si mode=auto model=m-elegido resumed=null dirs=["C:/otra"] write=true fin');
    expect(res.externalSessionId).toBe('nuevo-1');
    expect(readFileSync(target, 'utf8')).toBe('ESCRITO');
  }, 20_000);

  it('retoma la conversación del CLI; rechazar y "Sin preguntar" se contestan con la opción del CLI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'legion-acp-'));
    const adapter = new AntigravityAdapter(writeFakeCli(FAKE_ACP, 'agy'));
    const rejected = await adapter.run({
      agent: agyAgent,
      prompt: `x|${join(dir, 'a.txt')}`,
      cwd: dir,
      permissionMode: 'plan',
      externalSessionId: 'conv-7',
      onPermissionRequest: async () => ({ approve: false }),
    });
    expect(rejected.text).toContain('perm=no mode=plan');
    expect(rejected.text).toContain('resumed=conv-7');
    expect(rejected.externalSessionId).toBe('conv-7');

    let asked = 0;
    const bypass = await adapter.run({
      agent: agyAgent,
      prompt: `x|${join(dir, 'b.txt')}`,
      cwd: dir,
      permissionMode: 'bypass',
      onPermissionRequest: async () => {
        asked++;
        return { approve: false };
      },
    });
    expect(asked).toBe(0);
    expect(bypass.text).toContain('perm=si mode=auto');
  }, 20_000);

  it('traduce el tool call de ACP a un detalle legible', () => {
    expect(toLivePermission({ kind: 'edit', title: 'File a.txt', locations: [{ path: 'C:/p/a.txt' }] }).details).toEqual(['Editar (C:/p/a.txt)']);
    expect(toLivePermission({ kind: 'execute', title: 'bash' }).details).toEqual(['Comando (bash)']);
    expect(toLivePermission({ name: 'run_command', kind: 'execute', rawInput: { CommandLine: 'node -v' } })).toEqual({
      kind: 'tool',
      toolName: 'run_command',
      details: ['Comando (node -v)'],
    });
  });

  it('si el CLI no arranca, el turno falla con un error legible', async () => {
    const res = await runAcpTurn({ command: join(tmpdir(), 'no-existe-legion.exe'), args: ['acp'], cwd: tmpdir(), prompt: 'x' });
    expect(res.exitCode).not.toBe(0);
    expect(res.errorMessage).toBeTruthy();
  });
});

function writeFakeCli(script: string, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `legion-fake-${name}-`));
  writeFileSync(join(dir, 'fake.mjs'), script);
  if (process.platform === 'win32') {
    const cmd = join(dir, `${name}.cmd`);
    writeFileSync(cmd, `@"${process.execPath}" "%~dp0fake.mjs" %*\r\n`);
    return cmd;
  }
  const sh = join(dir, name);
  writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake.mjs" "$@"\n`);
  chmodSync(sh, 0o755);
  return sh;
}

describe('CodexAdapter (codex app-server en vivo)', () => {
  // app-server falso: pide aprobar un comando y un cambio de archivo, pregunta, y termina el turno.
  const FAKE_CODEX = `
import { createInterface } from 'node:readline';
const NL = String.fromCharCode(10);
const out = (o) => process.stdout.write(JSON.stringify(o) + NL);
const waiting = new Map();
let next = 500;
const ask = (method, params) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); out({ id, method, params }); });
const st = { thread: null };
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) { waiting.get(m.id)?.(m.result ?? { error: m.error }); return; }
  const p = m.params ?? {};
  const reply = (result) => out({ id: m.id, result });
  if (m.method === 'initialize') return reply({ userAgent: 'fake' });
  if (m.method === 'initialized') return;
  if (m.method === 'thread/start') { st.thread = { id: 'th-nuevo', params: p }; return reply({ thread: { id: 'th-nuevo' } }); }
  if (m.method === 'thread/resume') { st.thread = { id: p.threadId, params: p }; return reply({ thread: { id: p.threadId } }); }
  if (m.method === 'thread/compact/start') {
    reply({});
    out({ method: 'item/completed', params: { item: { type: 'contextCompaction', id: 'k1' } } });
    out({ method: 'thread/compacted', params: { threadId: p.threadId } });
    return;
  }
  if (m.method === 'review/start') {
    reply({ reviewThreadId: p.threadId, turn: { id: 'turn-r', status: 'inProgress' } });
    out({ method: 'item/completed', params: { item: { type: 'exitedReviewMode', id: 'r1', review: 'review:' + JSON.stringify(p.target) } } });
    out({ method: 'turn/completed', params: { threadId: p.threadId, turn: { id: 'turn-r', status: 'completed', items: [] } } });
    return;
  }
  if (m.method === 'turn/start') {
    reply({ turn: { id: 'turn-1', status: 'inProgress' } });
    const tid = st.thread.id;
    const cmd = await ask('item/commandExecution/requestApproval', { threadId: tid, turnId: 'turn-1', itemId: 'c1', startedAtMs: 1, command: 'powershell -Command npm test', commandActions: [{ type: 'unknown', command: 'npm test' }] });
    out({ method: 'item/started', params: { item: { type: 'fileChange', id: 'f1', changes: [{ path: 'src/a.ts' }], status: 'inProgress' } } });
    const file = await ask('item/fileChange/requestApproval', { threadId: tid, turnId: 'turn-1', itemId: 'f1', startedAtMs: 2 });
    const q = await ask('item/tool/requestUserInput', { threadId: tid, turnId: 'turn-1', itemId: 'q1', isBlocking: true, questions: [{ id: 'color', header: 'Color', question: 'Color?', options: [{ label: 'Rojo', description: '' }, { label: 'Azul', description: '' }] }] });
    out({ method: 'item/agentMessage/delta', params: { delta: 'pensando...' } });
    const summary = 'cmd=' + cmd.decision + ' file=' + file.decision + ' color=' + q.answers.color.answers.join('|') +
      ' sandbox=' + st.thread.params.sandbox + ' policy=' + st.thread.params.approvalPolicy + ' model=' + (st.thread.params.model ?? '-') +
      ' provider=' + (st.thread.params.modelProvider ?? '-') + ' roots=' + JSON.stringify(st.thread.params.config?.sandbox_workspace_write?.writable_roots ?? null);
    out({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'm1', text: summary } } });
    out({ method: 'turn/completed', params: { threadId: tid, turn: { id: 'turn-1', status: 'completed', items: [{ type: 'agentMessage', text: summary }] } } });
    return;
  }
  out({ id: m.id, error: { code: -32601, message: 'no' } });
});
`;

  const codexAgent = {
    id: 'x1', name: 'Codex', provider: 'codex' as const, model: 'ollama/gemma4:12b', configDir: null, baseUrl: null,
    hasApiKey: false, endpointPreset: null, status: 'ready' as const, lastError: null, favorite: false, createdAt: '', updatedAt: '',
  };

  it('pide aprobación de comandos y archivos, contesta preguntas y aplica sandbox, modelo y carpetas extra', async () => {
    const adapter = new CodexAdapter(writeFakeCli(FAKE_CODEX, 'codex'));
    const asked: string[] = [];
    const res = await adapter.run({
      agent: codexAgent,
      prompt: 'hacé algo',
      cwd: tmpdir(),
      permissionMode: 'auto',
      extraDirs: ['C:/otra'],
      onPermissionRequest: async (r) => {
        asked.push(`${r.kind}:${r.details.join('|')}`);
        if (r.kind === 'question') return { approve: true, answers: { 'Color?': 'Azul' } };
        return { approve: r.toolName === 'commandExecution' };
      },
    });
    expect(res.errorMessage).toBeNull();
    expect(asked).toEqual(['tool:Comando (npm test)', 'tool:Editar (src/a.ts)', 'question:Color?']);
    expect(res.text).toBe(
      'cmd=accept file=decline color=Azul sandbox=workspace-write policy=on-request model=gemma4:12b provider=ollama roots=["C:/otra"]'
    );
    expect(res.externalSessionId).toBe('th-nuevo');
  }, 20_000);

  it('retoma el hilo; "Solo lectura" es read-only y "Sin preguntar" aprueba solo', async () => {
    const adapter = new CodexAdapter(writeFakeCli(FAKE_CODEX, 'codex'));
    const plan = await adapter.run({
      agent: { ...codexAgent, model: 'default' },
      prompt: 'x',
      cwd: tmpdir(),
      permissionMode: 'plan',
      externalSessionId: 'th-7',
      onPermissionRequest: async (r) => (r.kind === 'question' ? { approve: true, answers: { 'Color?': 'Rojo' } } : { approve: false }),
    });
    expect(plan.externalSessionId).toBe('th-7');
    expect(plan.text).toContain('cmd=decline file=decline color=Rojo sandbox=read-only policy=on-request model=- provider=-');

    let asked = 0;
    const bypass = await adapter.run({
      agent: { ...codexAgent, model: 'gpt-x' },
      prompt: 'x',
      cwd: tmpdir(),
      permissionMode: 'bypass',
      onPermissionRequest: async (r) => {
        if (r.kind !== 'question') asked++;
        return { approve: true, answers: { 'Color?': 'Azul' } };
      },
    });
    expect(asked).toBe(0);
    expect(bypass.text).toContain('cmd=accept file=accept color=Azul sandbox=danger-full-access policy=never model=gpt-x');
  }, 20_000);

  it('/compact y /review usan los métodos propios del app-server', async () => {
    const adapter = new CodexAdapter(writeFakeCli(FAKE_CODEX, 'codex'));
    const base = { agent: codexAgent, cwd: tmpdir(), permissionMode: 'auto' as const, externalSessionId: 'th-1', onPermissionRequest: async () => ({ approve: false }) };
    expect((await adapter.run({ ...base, prompt: '/compact' })).text).toBe('Conversación compactada.');
    expect((await adapter.run({ ...base, prompt: '/review' })).text).toBe('review:{"type":"uncommittedChanges"}');
    expect((await adapter.run({ ...base, prompt: '/review mirá src' })).text).toBe('review:{"type":"custom","instructions":"mirá src"}');
  }, 20_000);

  it('modo clásico: codex exec --json con resume, sandbox y perfil aislado', () => {
    const spec = new CodexAdapter('codex').buildCommand({
      agent: { ...codexAgent, model: 'gpt-x', configDir: 'C:/perfiles/codex2' },
      prompt: 'hola',
      cwd: tmpdir(),
      permissionMode: 'plan',
      externalSessionId: 'th-9',
    });
    expect(spec.args).toEqual(['exec', 'resume', 'th-9', '--json', '--skip-git-repo-check', '-s', 'read-only', '-m', 'gpt-x', 'hola']);
    expect(spec.env).toEqual({ CODEX_HOME: 'C:/perfiles/codex2' });
    const parsed = new CodexAdapter('codex').parseOutput(
      [
        JSON.stringify({ type: 'thread.started', thread_id: 'th-9' }),
        JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'listo' } }),
      ].join('\n'),
      '',
      0
    );
    expect(parsed).toMatchObject({ text: 'listo', externalSessionId: 'th-9', exitCode: 0, errorMessage: null });
    expect(parseCodexModel('default')).toEqual({});
    expect(codexPolicy('auto')).toEqual({ sandbox: 'workspace-write', approvalPolicy: 'on-request' });
  });
});

describe('MCP de Legion en cada CLI', () => {
  const MCP = { name: 'legion' as const, url: 'http://127.0.0.1:4780/mcp', token: 't' };
  const agent = (provider: 'claude' | 'codex' | 'antigravity' | 'qwen', extra: { baseUrl?: string } = {}): AgentProfile => ({
    id: `${provider}-1`, name: provider, provider, model: '', configDir: null, baseUrl: null, hasApiKey: false,
    endpointPreset: null, status: 'ready' as const, lastError: null, favorite: false, createdAt: '', updatedAt: '', ...extra,
  });

  it('isLegionTool reconoce solo las herramientas del servidor legion', () => {
    expect(isLegionTool('legion_listar_cuentas')).toBe(true);
    expect(isLegionTool('mcp__legion__legion_abrir_sesion_hija')).toBe(true);
    expect(isLegionTool('Bash')).toBe(false);
    expect(isLegionTool('mcp__legionx__legion_listar_cuentas')).toBe(false);
    expect(isLegionTool('mcp__github__legion_listar_cuentas')).toBe(false);
    // Solo las tres herramientas de Legion, con nombre exacto.
    expect(LEGION_MCP_TOOLS).toEqual(['legion_listar_cuentas', 'legion_abrir_sesion_hija', 'legion_estado_hijas']);
    expect(isLegionTool('legion_foo')).toBe(false);
    expect(isLegionTool('mcp__legion__x__y')).toBe(false);
    expect(isLegionTool('mcp__legion__legion_foo')).toBe(false);
  });

  it('Claude agrega --mcp-config con headers y permite mcp__legion', () => {
    const adapter = new ClaudeAdapter('C:/fake/claude.exe');
    const base = { agent: agent('claude'), prompt: 'x', cwd: 'C:/repo', permissionMode: 'auto' as const };
    const args = adapter.buildCommand({ ...base, mcp: MCP, grant: ['Bash'] }).args;
    const i = args.indexOf('--mcp-config');
    expect(i).toBeGreaterThan(-1);
    expect(JSON.parse(args[i + 1])).toEqual({
      mcpServers: { legion: { type: 'http', url: MCP.url, headers: { Authorization: 'Bearer t' } } },
    });
    const allowed = args[args.indexOf('--allowedTools') + 1].split(',');
    expect(allowed).toEqual(expect.arrayContaining(['Bash', 'mcp__legion']));
    expect(args).not.toContain('--strict-mcp-config');

    const onlyMcp = adapter.buildCommand({ ...base, mcp: MCP }).args;
    expect(onlyMcp[onlyMcp.indexOf('--allowedTools') + 1]).toBe('mcp__legion');

    const without = adapter.buildCommand(base).args;
    expect(without).not.toContain('--mcp-config');
    expect(without).not.toContain('--allowedTools');
    expect(without).not.toContain('--strict-mcp-config');
  });

  it('Codex app-server recibe mcp_servers por -c', () => {
    const args = buildAppServerArgs({ agent: agent('codex'), prompt: 'x', cwd: 'C:/repo', mcp: MCP });
    expect(args[0]).toBe('app-server');
    expect(args).toEqual(
      expect.arrayContaining(['-c', `mcp_servers.legion.url="${MCP.url}"`, '-c', 'mcp_servers.legion.http_headers={Authorization="Bearer t"}'])
    );
    expect(buildAppServerArgs({ agent: agent('codex'), prompt: 'x', cwd: 'C:/repo' })).toEqual(['app-server']);
  });

  it.runIf(process.platform === 'win32')('resolveExecutable(codex) prefiere el codex.exe nativo al wrapper .cmd', () => {
    const bin = mkdtempSync(join(tmpdir(), 'legion-npm-'));
    writeFileSync(join(bin, 'codex.cmd'), '@echo off\r\n');
    const triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
    const pkg = process.arch === 'arm64' ? 'codex-win32-arm64' : 'codex-win32-x64';
    const nativeDir = join(bin, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', pkg, 'vendor', triple, 'bin');
    mkdirSync(nativeDir, { recursive: true });
    writeFileSync(join(nativeDir, 'codex.exe'), '');
    const oldPath = process.env.PATH;
    try {
      process.env.PATH = `${bin};${oldPath}`;
      // En CI tmpdir() puede venir en formato corto 8.3 (RUNNER~1) y where.exe devuelve la ruta larga.
      const found = resolveExecutable('codex');
      expect(found && realpathSync.native(found).toLowerCase()).toBe(
        realpathSync.native(join(nativeDir, 'codex.exe')).toLowerCase()
      );
    } finally {
      process.env.PATH = oldPath;
    }
  });

  // Agente ACP falso: guarda los params de session/new|load|resume y pide permiso con los payloads reales
  // (sondeo 2026-12-13): agy `call_mcp_tool` + rawInput.ServerName/ToolName, Qwen `_meta.toolName`, y un Bash.
  const FAKE_ACP_MCP = `
import { createInterface } from 'node:readline';
const NL = String.fromCharCode(10);
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + NL);
const waiting = new Map();
let next = 1000;
const ask = (method, params) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); out({ id, method, params }); });
const caps = process.argv.includes('load') ? { loadSession: true } : { loadSession: true, sessionCapabilities: { resume: {} } };
const seen = {};
const OPTS = [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }];
const CALLS = [
  { toolCallId: 'a1', name: 'call_mcp_tool', kind: 'execute', title: 'MCP Tool legion_listar_cuentas', status: 'pending',
    args: { Arguments: {}, ServerName: 'legion', ToolName: 'legion_listar_cuentas' }, rawInput: { Arguments: {}, ServerName: 'legion', ToolName: 'legion_listar_cuentas' } },
  { toolCallId: 'q1', status: 'pending', title: '{}', content: [], locations: [], kind: 'other', rawInput: {}, _meta: { toolName: 'mcp__legion__legion_estado_hijas' } },
  { toolCallId: 'a2', name: 'call_mcp_tool', kind: 'execute', title: 'MCP Tool legion_listar_cuentas', status: 'pending',
    rawInput: { Arguments: {}, ServerName: 'otro', ToolName: 'legion_listar_cuentas' } },
  { toolCallId: 'a3', name: 'call_mcp_tool', kind: 'execute', title: 'MCP Tool legion_foo', status: 'pending',
    rawInput: { Arguments: {}, ServerName: 'legion', ToolName: 'legion_foo' } },
  { toolCallId: 'q2', status: 'pending', title: '{}', kind: 'other', rawInput: {}, _meta: { toolName: 'mcp__legion__x__y' } },
  { toolCallId: 'b1', name: 'run_command', kind: 'execute', title: 'Bash', status: 'pending', rawInput: { CommandLine: 'npm test' } },
];
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) { waiting.get(m.id)?.(m.result ?? { error: m.error }); return; }
  const p = m.params ?? {};
  const reply = (result) => out({ id: m.id, result });
  switch (m.method) {
    case 'initialize': return reply({ protocolVersion: 1, agentCapabilities: caps });
    case 'session/new': seen.new = p.mcpServers; return reply({ sessionId: 's-nueva' });
    case 'session/load': seen.load = p.mcpServers; return reply({});
    case 'session/resume': seen.resume = p.mcpServers; return reply({});
    case 'session/set_mode': return reply({});
    case 'session/prompt': {
      const picks = [];
      for (const toolCall of CALLS) {
        const r = await ask('session/request_permission', { sessionId: p.sessionId, toolCall, options: OPTS });
        picks.push(toolCall.toolCallId + '=' + (r.outcome?.optionId ?? 'cancelled'));
      }
      out({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: JSON.stringify({ seen, picks }) } } } });
      return reply({ stopReason: 'end_turn' });
    }
    default: out({ id: m.id, error: { code: -32601, message: 'no' } });
  }
});
`;

  it('ACP manda mcpServers en session/new y en session/load', async () => {
    const cli = writeFakeCli(FAKE_ACP_MCP, 'agy');
    const servers = [{ type: 'http' as const, name: 'legion', url: MCP.url, headers: [{ name: 'Authorization', value: 'Bearer t' }] }];
    const fresh = await runAcpTurn({ command: cli, args: ['acp'], cwd: tmpdir(), prompt: 'x', mcpServers: servers, autoApprove: true });
    expect(JSON.parse(fresh.text).seen).toEqual({ new: servers });
    const loaded = await runAcpTurn({ command: cli, args: ['load'], cwd: tmpdir(), prompt: 'x', sessionId: 's-7', mcpServers: servers, autoApprove: true });
    expect(JSON.parse(loaded.text).seen).toEqual({ load: servers });
    const resumed = await runAcpTurn({ command: cli, args: ['acp'], cwd: tmpdir(), prompt: 'x', sessionId: 's-7', mcpServers: servers, autoApprove: true });
    expect(JSON.parse(resumed.text).seen).toEqual({ resume: servers });
    const none = await runAcpTurn({ command: cli, args: ['acp'], cwd: tmpdir(), prompt: 'x', autoApprove: true });
    expect(JSON.parse(none.text).seen).toEqual({ new: [] });

    // Antigravity y Qwen traducen RunRequest.mcp a esa forma.
    const agy = await new AntigravityAdapter(cli).run({
      agent: agent('antigravity'), prompt: 'x', cwd: tmpdir(), permissionMode: 'bypass', mcp: MCP, onPermissionRequest: async () => ({ approve: true }),
    });
    expect(JSON.parse(agy.text).seen).toEqual({ new: servers });
    const qwen = await new QwenAdapter({ cliPath: join(dirname(cli), 'fake.mjs') }).run({
      agent: agent('qwen', { baseUrl: 'http://127.0.0.1:4780/v1/accounts/q' }), prompt: 'x', cwd: tmpdir(), permissionMode: 'bypass', mcp: MCP,
      onPermissionRequest: async () => ({ approve: true }),
    });
    expect(JSON.parse(qwen.text).seen).toEqual({ new: servers });
  }, 30_000);

  it('ACP aprueba sola una herramienta de Legion y pregunta las demás', async () => {
    const asked: string[] = [];
    const res = await new AntigravityAdapter(writeFakeCli(FAKE_ACP_MCP, 'agy')).run({
      agent: agent('antigravity'), prompt: 'x', cwd: tmpdir(), permissionMode: 'auto', mcp: MCP,
      onPermissionRequest: async (r) => {
        asked.push(r.toolName);
        return { approve: false };
      },
    });
    expect(res.errorMessage).toBeNull();
    // a2 dice ToolName legion_* pero de otro servidor: no se puede identificar sin dudas, se pregunta.
    // a3: herramienta desconocida del servidor legion; q2: servidor 'legion__x' de Qwen (mcp__legion__x__y). Se preguntan.
    expect(JSON.parse(res.text).picks).toEqual(['a1=allow', 'q1=allow', 'a2=deny', 'a3=deny', 'q2=deny', 'b1=deny']);
    expect(asked).toEqual(['call_mcp_tool', 'call_mcp_tool', 'mcp__legion__x__y', 'run_command']);
  }, 20_000);

  // app-server falso: una herramienta MCP de legion y otra de otro servidor piden aprobación por elicitation
  // (forma real de Codex 0.160, sondeo 2026-12-13).
  const FAKE_CODEX_MCP = `
import { createInterface } from 'node:readline';
const NL = String.fromCharCode(10);
const out = (o) => process.stdout.write(JSON.stringify(o) + NL);
const waiting = new Map();
let next = 0;
const ask = (method, params) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); out({ id, method, params }); });
const elicit = (server, tool) => ({ threadId: 'th', turnId: 'turn-1', serverName: server, mode: 'form',
  _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_description: 'd', tool_params: {}, tool_params_display: [] },
  message: 'Allow the ' + server + ' MCP server to run tool "' + tool + '"?', requestedSchema: { type: 'object', properties: {} } });
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) { waiting.get(m.id)?.(m.result ?? { error: m.error }); return; }
  const p = m.params ?? {};
  const reply = (result) => out({ id: m.id, result });
  if (m.method === 'initialize') return reply({ userAgent: 'fake' });
  if (m.method === 'initialized') return;
  if (m.method === 'thread/start') return reply({ thread: { id: 'th' } });
  if (m.method === 'turn/start') {
    reply({ turn: { id: 'turn-1', status: 'inProgress' } });
    const res = [];
    for (const [server, tool] of [['legion', 'legion_listar_cuentas'], ['github', 'create_issue'], ['otro', 'legion_listar_cuentas'], ['legion', 'legion_foo']]) {
      out({ method: 'item/started', params: { item: { type: 'mcpToolCall', id: 'call_' + tool + server, server, tool, status: 'inProgress', arguments: {} } } });
      const r = await ask('mcpServer/elicitation/request', elicit(server, tool));
      res.push(server + '=' + r.action);
    }
    const text = res.join(' ');
    out({ method: 'turn/completed', params: { threadId: 'th', turn: { id: 'turn-1', status: 'completed', items: [{ type: 'agentMessage', text }] } } });
    return;
  }
  out({ id: m.id, error: { code: -32601, message: 'no' } });
});
`;

  it('Codex aprueba solo las herramientas de Legion y pregunta las demás MCP', async () => {
    const asked: string[] = [];
    const res = await new CodexAdapter(writeFakeCli(FAKE_CODEX_MCP, 'codex')).run({
      agent: agent('codex'), prompt: 'x', cwd: tmpdir(), permissionMode: 'auto', mcp: MCP,
      onPermissionRequest: async (r) => {
        asked.push(r.toolName);
        return { approve: r.toolName === 'mcp__github__create_issue' };
      },
    });
    expect(res.errorMessage).toBeNull();
    expect(res.text).toBe('legion=accept github=accept otro=decline legion=decline');
    expect(asked).toEqual(['mcp__github__create_issue', 'mcp__otro__legion_listar_cuentas', 'mcp__legion__legion_foo']);
  }, 20_000);
});

describe('Qwen espera a que su MCP esté listo antes del prompt', () => {
  // Qwen falso: `qwen/status/session/resources` dice in_progress hasta 500 ms después de session/new (o nunca,
  // si el modelo es "nunca"). El prompt informa si llegó después de completed y cuánto tardó.
  const FAKE_QWEN = `
import { createInterface } from 'node:readline';
const NL = String.fromCharCode(10);
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + NL);
const never = process.env.OPENAI_MODEL === 'nunca';
let createdAt = 0, polls = 0;
const ready = () => !never && createdAt && Date.now() - createdAt >= 500;
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) return;
  const p = m.params ?? {};
  const reply = (result) => out({ id: m.id, result });
  switch (m.method) {
    case 'initialize': return reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
    case 'session/new': createdAt = Date.now(); return reply({ sessionId: 'q-1' });
    case 'session/set_mode': return reply({});
    case 'qwen/status/session/resources': polls++; return reply({ v: 1, sessionId: p.sessionId, mcp: { discoveryState: ready() ? 'completed' : 'in_progress' } });
    case 'session/prompt': {
      const text = JSON.stringify({ ready: ready(), polls, waited: Date.now() - createdAt });
      out({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
      return reply({ stopReason: 'end_turn' });
    }
    default: out({ id: m.id, error: { code: -32601, message: 'no' } });
  }
});
`;
  const MCP = { name: 'legion' as const, url: 'http://127.0.0.1:4780/mcp', token: 't' };
  const qwenAgent = (model: string): AgentProfile => ({
    id: 'q', name: 'Qwen', provider: 'qwen', model, configDir: null, baseUrl: 'http://127.0.0.1:4780/v1/accounts/q', hasApiKey: false,
    endpointPreset: null, status: 'ready', lastError: null, favorite: false, createdAt: '', updatedAt: '',
  });
  const cli = () => {
    const dir = mkdtempSync(join(tmpdir(), 'legion-fake-qwen-'));
    writeFileSync(join(dir, 'fake.mjs'), FAKE_QWEN);
    return join(dir, 'fake.mjs');
  };
  const run = (model: string, mcp?: typeof MCP, timeout = 5000) =>
    new QwenAdapter({ cliPath: cli(), mcpReadyTimeoutMs: timeout }).run({
      agent: qwenAgent(model), prompt: 'x', cwd: tmpdir(), permissionMode: 'auto', mcp, onPermissionRequest: async () => ({ approve: true }),
    });

  it('manda el prompt recién cuando qwen/status/session/resources dice completed', async () => {
    const res = JSON.parse((await run('m', MCP)).text);
    expect(res.ready).toBe(true);
    expect(res.polls).toBeGreaterThan(1);
    expect(res.waited).toBeGreaterThanOrEqual(500);
  }, 20_000);

  it('si nunca queda listo, manda el prompt igual al vencer la espera', async () => {
    const started = Date.now();
    const res = JSON.parse((await run('nunca', MCP, 400)).text);
    expect(res.ready).toBe(false);
    expect(res.waited).toBeGreaterThanOrEqual(400);
    expect(Date.now() - started).toBeLessThan(5000);
  }, 20_000);

  it('sin MCP no espera ni pregunta el estado', async () => {
    const res = JSON.parse((await run('m')).text);
    expect(res.polls).toBe(0);
    expect(res.ready).toBe(false);
  }, 20_000);
});
