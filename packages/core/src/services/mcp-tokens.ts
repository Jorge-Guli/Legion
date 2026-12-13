import { randomBytes } from 'node:crypto';

export interface McpTokenContext {
  sessionId: string;
  accountId: string;
}

/**
 * Tokens del MCP de Legion: uno por turno, que identifica la sesión que llama. Solo viven mientras el
 * turno corre; el servicio los revoca al terminar.
 */
export class McpTokens {
  private readonly tokens = new Map<string, McpTokenContext>();

  issue(ctx: McpTokenContext): string {
    const token = randomBytes(24).toString('hex');
    this.tokens.set(token, { sessionId: ctx.sessionId, accountId: ctx.accountId });
    return token;
  }

  resolve(token: string): McpTokenContext | null {
    return this.tokens.get(token) ?? null;
  }

  revoke(token: string): void {
    this.tokens.delete(token);
  }
}
