import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface McpEndpointUrlOptions {
  mcpUrl: string;
  workspaceId: string;
  agentId: string;
  swarmId?: string;
  memberName?: string;
}

export function buildMcpEndpointUrl(opts: McpEndpointUrlOptions): string {
  const params = new URLSearchParams({
    workspaceId: opts.workspaceId,
    agentId: opts.agentId,
  });
  if (opts.swarmId) {
    params.set('swarmId', opts.swarmId);
  }
  if (opts.memberName) {
    params.set('memberName', opts.memberName);
  }
  return `${opts.mcpUrl}?${params.toString()}`;
}

export interface McpConfigGenOptions {
  dataDir: string;
  workspaceId: string;
  agentId: string;
  mcpUrl: string;
  swarmId?: string;
  memberName?: string;
  userMnemosynePath?: string;
}

export function generateAgentMcpConfig(opts: McpConfigGenOptions): string {
  const dir = join(opts.dataDir, 'mcp-configs');
  mkdirSync(dir, { recursive: true });

  const mcpServers: Record<string, unknown> = {
    legion: {
      type: 'http',
      url: buildMcpEndpointUrl(opts),
    },
  };

  // Optional pass-through of user's existing Mnemosyne MCP config without modifying their files
  const claudeUserConfig =
    opts.userMnemosynePath ||
    (process.env.USERPROFILE ? join(process.env.USERPROFILE, '.claude.json') : join(process.env.HOME || '.', '.claude.json'));

  if (existsSync(claudeUserConfig)) {
    try {
      const raw = JSON.parse(readFileSync(claudeUserConfig, 'utf8')) as { mcpServers?: Record<string, unknown> };
      if (raw.mcpServers) {
        for (const [key, val] of Object.entries(raw.mcpServers)) {
          if (key.toLowerCase().includes('mnemosyne')) {
            mcpServers[key] = val;
          }
        }
      }
    } catch {
      // Ignore malformed external config
    }
  }

  const fileName =
    opts.swarmId && opts.memberName
      ? `${opts.workspaceId}-${opts.swarmId}-${opts.memberName}.json`
      : `${opts.workspaceId}-${opts.agentId}.json`;
  const outPath = join(dir, fileName);
  writeFileSync(outPath, JSON.stringify({ mcpServers }, null, 2), 'utf8');
  return outPath;
}
