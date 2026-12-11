import type { AgentProvider } from '@legion/shared';
import { AntigravityAdapter } from './antigravity.js';
import { ClaudeAdapter } from './claude.js';
import { CodexAdapter } from './codex.js';
import { MockAdapter } from './mock.js';
import { OpenCodeAdapter } from './opencode.js';
import { QwenAdapter } from './qwen.js';
import type { AgentAdapter } from './types.js';

export class AdapterRegistry {
  private readonly adapters = new Map<AgentProvider, AgentAdapter>();

  constructor(customAdapters?: Partial<Record<AgentProvider, AgentAdapter>>) {
    this.adapters.set('antigravity', customAdapters?.antigravity ?? new AntigravityAdapter());
    this.adapters.set('claude', customAdapters?.claude ?? new ClaudeAdapter());
    this.adapters.set('opencode', customAdapters?.opencode ?? new OpenCodeAdapter());
    this.adapters.set('codex', customAdapters?.codex ?? new CodexAdapter());
    this.adapters.set('qwen', customAdapters?.qwen ?? new QwenAdapter());
    this.adapters.set('mock', customAdapters?.mock ?? new MockAdapter());
  }

  get(provider: AgentProvider): AgentAdapter {
    const adapter = this.adapters.get(provider);
    if (!adapter) {
      throw new Error(`No adapter registered for provider: ${provider}`);
    }
    return adapter;
  }

  set(provider: AgentProvider, adapter: AgentAdapter): void {
    this.adapters.set(provider, adapter);
  }
}
