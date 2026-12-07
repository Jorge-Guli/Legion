import { describe, expect, it } from 'vitest';
import { AntigravityAdapter } from '../adapters/antigravity.js';
import { ClaudeAdapter } from '../adapters/claude.js';
import { parseAgyModelsOutput, parseOpenCodeModelsOutput } from '../adapters/discovery.js';
import { OpenCodeAdapter } from '../adapters/opencode.js';
import { isRateLimitText } from '../adapters/types.js';

describe('Adapters', () => {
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
