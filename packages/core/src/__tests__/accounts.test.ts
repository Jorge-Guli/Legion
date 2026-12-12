import { describe, expect, it } from 'vitest';
import {
  accountGroup,
  countPendingApprovals,
  feedsFreeLlmApi,
  filterAccounts,
  orderPickerAccounts,
  type AgentProfile,
} from '@legion/shared';

function acc(partial: Partial<AgentProfile> & { id: string; name: string }): AgentProfile {
  return {
    provider: 'qwen',
    model: 'auto',
    configDir: null,
    baseUrl: null,
    hasApiKey: false,
    endpointPreset: null,
    status: 'ready',
    lastError: null,
    favorite: false,
    createdAt: '2026-12-12T00:00:00.000Z',
    updatedAt: '2026-12-12T00:00:00.000Z',
    ...partial,
  };
}

const claude = acc({ id: 'claude-id', name: 'Claude', provider: 'claude', favorite: true });
const codex = acc({ id: 'codex-id', name: 'Codex', provider: 'codex', favorite: true });
const openrouter = acc({ id: 'or-id', name: 'OpenRouter', endpointPreset: 'openrouter', hasApiKey: true });
const groq = acc({ id: 'groq-id', name: 'Groq', endpointPreset: 'groq', hasApiKey: true });
const gratis = acc({ id: 'free-id', name: 'Gratis (FreeLLMAPI)', endpointPreset: 'freellmapi' });

describe('feedsFreeLlmApi', () => {
  it('aporta la clave de una plataforma conocida, o el endpoint propio con URL', () => {
    expect(feedsFreeLlmApi(acc({ id: 'a', name: 'a', endpointPreset: 'openrouter', hasApiKey: true }))).toBe(true);
    expect(feedsFreeLlmApi(acc({ id: 'a', name: 'a', endpointPreset: 'openrouter', hasApiKey: false }))).toBe(false);
    expect(feedsFreeLlmApi(acc({ id: 'a', name: 'a', endpointPreset: 'deepseek', hasApiKey: true }))).toBe(false);
    expect(feedsFreeLlmApi(acc({ id: 'a', name: 'a', endpointPreset: 'custom', baseUrl: 'http://x/v1' }))).toBe(true);
    expect(feedsFreeLlmApi(acc({ id: 'a', name: 'a', endpointPreset: 'ollama', baseUrl: null }))).toBe(false);
    expect(feedsFreeLlmApi(gratis)).toBe(false);
  });
});

describe('accountGroup', () => {
  it('separa CLI, Gratis, APIs y Custom', () => {
    expect(accountGroup(claude)).toBe('cli');
    expect(accountGroup(gratis)).toBe('free');
    expect(accountGroup(groq)).toBe('api');
    expect(accountGroup(acc({ id: 'c', name: 'c', endpointPreset: 'custom' }))).toBe('custom');
  });
});

describe('filterAccounts', () => {
  const all = [claude, codex, openrouter, groq, gratis, acc({ id: 'm', name: 'Méndez' })];

  it('busca sin distinguir mayúsculas ni acentos, también por tipo', () => {
    expect(filterAccounts(all, 'OPENROUTER').map((a) => a.id)).toEqual(['or-id']);
    expect(filterAccounts(all, 'router').map((a) => a.id)).toEqual(['or-id']);
    expect(filterAccounts(all, 'gratis').map((a) => a.id)).toEqual(['free-id']);
    expect(filterAccounts(all, 'mendez').map((a) => a.id)).toEqual(['m']);
  });

  it('busca por la etiqueta que se ve (servicio o CLI), no por el proveedor interno', () => {
    const studio = acc({ id: 'gs', name: 'Mi clave', endpointPreset: 'google_ai_studio', hasApiKey: true });
    const list = [claude, openrouter, studio];
    expect(filterAccounts(list, 'google ai').map((a) => a.id)).toEqual(['gs']);
    expect(filterAccounts(list, 'claude code').map((a) => a.id)).toEqual(['claude-id']);
    expect(filterAccounts(list, 'qwen')).toEqual([]);
  });

  it('sin texto devuelve todas y sin coincidencias ninguna', () => {
    expect(filterAccounts(all, '  ')).toHaveLength(all.length);
    expect(filterAccounts(all, 'zzz')).toEqual([]);
  });
});

describe('orderPickerAccounts', () => {
  it('favoritas, recientes sin repetir ni borradas, y el resto por grupo sin grupos vacíos', () => {
    const r = orderPickerAccounts([openrouter, codex, gratis, claude, groq], ['codex-id', 'groq-id', 'borrada', 'groq-id']);
    expect(r.favorites.map((a) => a.id)).toEqual(['claude-id', 'codex-id']);
    expect(r.recent.map((a) => a.id)).toEqual(['groq-id']);
    expect(r.groups.map((g) => [g.group, g.accounts.map((a) => a.id)])).toEqual([
      ['free', ['free-id']],
      ['api', ['or-id']],
    ]);
  });

  it('recientes hasta 5', () => {
    const many = Array.from({ length: 8 }, (_, i) => acc({ id: `r${i}`, name: `R${i}`, endpointPreset: 'groq' }));
    const r = orderPickerAccounts(many, many.map((a) => a.id));
    expect(r.recent).toHaveLength(5);
  });
});

describe('countPendingApprovals', () => {
  it('cuenta solo los pedidos pendientes', () => {
    const msg = (status: 'pending' | 'approved' | 'expired' | null) => ({
      approval: status ? { actions: [], details: [], status } : null,
    });
    expect(countPendingApprovals([msg(null), msg('pending'), msg('approved'), msg('expired'), msg('pending')])).toBe(2);
    expect(countPendingApprovals([])).toBe(0);
  });
});
