import { describe, expect, it } from 'vitest';
import { AntigravityAdapter } from '../adapters/antigravity.js';
import { ClaudeAdapter } from '../adapters/claude.js';
import { parseAgyModelsOutput, parseOpenCodeModelsOutput } from '../adapters/discovery.js';
import { OpenCodeAdapter } from '../adapters/opencode.js';
import { isRateLimitText, resolveRunPolicy } from '../adapters/types.js';

describe('Adapters', () => {
  it('builds ClaudeAdapter command with isolated CLAUDE_CONFIG_DIR, --resume, and --mcp-config', () => {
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
        role: 'dev',
        status: 'ready',
        lastError: null,
        createdAt: '',
        updatedAt: '',
      },
      prompt: 'Fix auth bug',
      cwd: 'C:/repo',
      externalSessionId: 'sess-xyz-123',
      mcpConfigPath: 'C:/data/mcp.json',
      permissionMode: 'acceptEdits',
    });

    expect(spec.command).toBe('C:/fake/claude.exe');
    expect(spec.args).toContain('--resume');
    expect(spec.args).toContain('sess-xyz-123');
    expect(spec.args).toContain('--mcp-config');
    expect(spec.args).toContain('C:/data/mcp.json');
    expect(spec.args).toContain('--permission-mode');
    expect(spec.args).toContain('acceptEdits');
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
        role: 'architect',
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
        role: 'dev',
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

  it('injects OPENCODE_CONFIG_CONTENT with legion_endpoint provider and remote mcp.legion', () => {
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
        role: 'dev',
        status: 'ready',
        lastError: null,
        createdAt: '',
        updatedAt: '',
      },
      prompt: 'Implementa parser',
      cwd: 'C:/repo',
      apiKey: 'secret-token-123',
      mcpUrl: 'http://127.0.0.1:4780/mcp?workspaceId=ws1&agentId=oc-ollama',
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
      mcp: {
        legion: { type: string; url: string; enabled: boolean; oauth: boolean };
      };
    };

    expect(parsed.model).toBe('legion_endpoint/qwen2.5-coder:14b');
    expect(parsed.provider.legion_endpoint.npm).toBe('@ai-sdk/openai-compatible');
    expect(parsed.provider.legion_endpoint.options.baseURL).toBe('http://localhost:11434/v1');
    expect(parsed.provider.legion_endpoint.options.apiKey).toBe('secret-token-123');
    expect(parsed.provider.legion_endpoint.models['qwen2.5-coder:14b']).toEqual({ name: 'qwen2.5-coder:14b' });
    expect(parsed.mcp.legion).toEqual({
      type: 'remote',
      url: 'http://127.0.0.1:4780/mcp?workspaceId=ws1&agentId=oc-ollama',
      enabled: true,
      oauth: false,
    });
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
        role: 'dev',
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

  it('orquestador Claude corre en acceptEdits con tools de edición vetadas (plan bloquea delegate_task)', () => {
    const policy = resolveRunPolicy('claude', true, 'plan');
    expect(policy.permissionMode).toBe('acceptEdits');
    expect(policy.disallowedTools).toEqual(expect.arrayContaining(['Edit', 'Write', 'Bash']));
    expect(resolveRunPolicy('claude', false, 'plan')).toEqual({ permissionMode: 'plan' });
    expect(resolveRunPolicy('antigravity', true, 'plan')).toEqual({ permissionMode: 'plan' });

    const spec = new ClaudeAdapter('C:/fake/claude.exe').buildCommand({
      agent: { id: 'a', name: 'a', provider: 'claude', model: 'sonnet', role: 'dev', status: 'ready' } as never,
      prompt: 'x',
      cwd: '.',
      ...policy,
    });
    expect(spec.args).not.toContain('--allowedTools'); // sin mcpConfigPath no se pre-aprueba nada
    const withMcp = new ClaudeAdapter('C:/fake/claude.exe').buildCommand({
      agent: { id: 'a', name: 'a', provider: 'claude', model: 'sonnet', role: 'dev', status: 'ready' } as never,
      prompt: 'x',
      cwd: '.',
      mcpConfigPath: 'C:/tmp/mcp.json',
    });
    expect(withMcp.args).toEqual(expect.arrayContaining(['--allowedTools', 'mcp__legion__*']));
    expect(spec.args).toContain('--disallowedTools');
    expect(spec.args).toContain('acceptEdits');
  });
});
