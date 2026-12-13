import type { Message } from '@legion/shared';
import { describe, expect, it } from 'vitest';
import { buildPrompt, buildSessionContext } from '../services/prompt-builder.js';

let seq = 0;
/** `from`: 'human' o el id de la cuenta que respondió. */
function msg(from: string, content: string): Message {
  seq += 1;
  return {
    id: `m${seq}`,
    sessionId: 's1',
    workspaceId: 'w1',
    role: from === 'human' ? 'user' : 'assistant',
    accountId: from === 'human' ? null : from,
    model: null,
    approval: null,
    origin: null,
    content,
    createdAt: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
  };
}

const labelOf = (m: Message) => (m.role === 'user' ? 'usuario' : `cuenta ${m.accountId}`);

describe('buildSessionContext', () => {
  it('cuenta nueva: recibe todo el hilo corto', () => {
    const thread = [msg('human', 'objetivo: migrar a node:sqlite'), msg('claude', 'hecho el paso 1')];
    const ctx = buildSessionContext({ messages: thread, accountId: 'gemini', hasSession: false, labelOf });
    expect(ctx).toContain('objetivo: migrar a node:sqlite');
    expect(ctx).toContain('[cuenta claude] hecho el paso 1');
    expect(ctx).not.toContain('omitidos');
    expect(ctx).not.toContain('[objetivo inicial');
    expect(ctx.indexOf('objetivo: migrar')).toBeLessThan(ctx.indexOf('hecho el paso 1'));
  });

  it('no recorta la última respuesta larga', () => {
    const long = 'x'.repeat(20_000);
    const thread = [msg('human', 'hacé el plan'), msg('claude', long)];
    const ctx = buildSessionContext({ messages: thread, accountId: 'gemini', hasSession: false, labelOf });
    expect(ctx).toContain(long);
    expect(ctx).not.toContain('[recortado]');
  });

  it('hilo largo: conserva el objetivo inicial y avisa lo omitido', () => {
    const thread = [msg('human', 'OBJETIVO ORIGINAL')];
    for (let i = 0; i < 60; i++) thread.push(msg(i % 2 ? 'claude' : 'human', `paso ${i} ${'y'.repeat(2_000)}`));
    const ctx = buildSessionContext({ messages: thread, accountId: 'gemini', hasSession: false, labelOf });
    expect(ctx).toContain('[objetivo inicial de la conversación]');
    expect(ctx).toContain('OBJETIVO ORIGINAL');
    expect(ctx).toMatch(/\d+ mensajes anteriores omitidos/);
    expect(ctx).toContain('paso 59');
    expect(ctx.length).toBeLessThanOrEqual(41_000);
  });

  it('con sesión: solo lo posterior a su último turno (el objetivo ya está en su sesión)', () => {
    const thread = [
      msg('human', 'OBJETIVO'),
      msg('gemini', 'mi respuesta vieja'),
      msg('human', 'seguí con claude'),
      msg('claude', 'avance de claude'),
    ];
    const ctx = buildSessionContext({ messages: thread, accountId: 'gemini', hasSession: true, labelOf });
    expect(ctx).not.toContain('mi respuesta vieja');
    expect(ctx).toContain('avance de claude');
    expect(ctx).not.toContain('OBJETIVO');
  });

  it('con sesión y nada nuevo: vacío', () => {
    const thread = [msg('human', 'hola'), msg('gemini', 'chau')];
    expect(buildSessionContext({ messages: thread, accountId: 'gemini', hasSession: true, labelOf })).toBe('');
  });
});

describe('buildPrompt', () => {
  it('pone el contexto antes del mensaje normal', () => {
    expect(buildPrompt({ context: '[CONTEXTO] x', userMessage: 'hola' })).toBe('[CONTEXTO] x\n\n[MENSAJE]\nhola');
    expect(buildPrompt({ context: '', userMessage: '/swarm hola' })).toBe('/swarm hola');
  });

  it('deja el comando del CLI al principio para que el CLI lo reconozca', () => {
    const prompt = buildPrompt({ context: '[CONTEXTO] x', userMessage: '  /swarm actualizá la landing' });
    expect(prompt.startsWith('/swarm actualizá la landing')).toBe(true);
    expect(prompt).toContain('[CONTEXTO] x');
    // una ruta no es un comando
    expect(buildPrompt({ context: 'c', userMessage: '/ hola' }).startsWith('c')).toBe(true);
  });
});
