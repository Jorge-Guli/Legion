import type { AgentProfile, Specialist, Workspace } from '@legion/shared';

export interface BuildSpecialistPromptInput {
  specialist: Specialist;
  account: AgentProfile;
  workspace: Workspace;
  allSpecialists: Specialist[];
  accounts: AgentProfile[];
  userMessage: string;
  handoffBriefing?: string | null;
  fromLabel?: string | null;
  worktreePath?: string | null;
  branchName?: string | null;
}

/**
 * 3-Tier Hermes-style prompt builder:
 * - Tier 1: Specialist identity + systemPrompt
 * - Tier 2: Dynamic enabled specialists catalog + delegation MCP tool instructions
 * - Tier 3: Workspace context, optional [RELEVO DE CUENTA] briefing, and incoming task/message
 */
export function buildSpecialistPrompt(input: BuildSpecialistPromptInput): string {
  const { specialist, account, workspace, allSpecialists, accounts, userMessage, handoffBriefing } = input;
  const accountMap = new Map(accounts.map((a) => [a.id, a]));

  // Tier 1: Identity & Role Prompt
  const tier1 = [
    `<legion_specialist slug="${specialist.slug}" name="${specialist.name}" permission_mode="${specialist.permissionMode}">`,
    specialist.systemPrompt,
    '</legion_specialist>',
  ].join('\n');

  // Tier 2: Dynamic Catalog & Delegation Tools
  const peerSpecialists = allSpecialists.filter((s) => s.enabled && s.slug !== specialist.slug);
  const catalogLines = peerSpecialists.map((s) => {
    const bound = accountMap.get(s.accountId);
    const boundDesc = bound
      ? `${bound.name} (${bound.provider}/${s.modelOverride ?? bound.model})`
      : s.accountId;
    return `- @${s.slug} (${s.name}): ${s.description} [Cuenta: ${boundDesc}, modo: ${s.permissionMode}, worktree: ${s.useWorktree ? 'sí' : 'no'}]`;
  });

  const canDelegate = specialist.isPrimary || specialist.slug === 'arquitecto';
  const tier2Parts = [
    `<legion_team_catalog account="${account.name}" provider="${account.provider}" model="${specialist.modelOverride ?? account.model}">`,
    catalogLines.length > 0 ? catalogLines.join('\n') : '(No hay otros especialistas habilitados actualmente)',
  ];

  if (canDelegate) {
    tier2Parts.push(
      '',
      'Herramientas MCP de delegación:',
      '- `delegate_task({ specialistSlug, prompt, taskTitle? })`: delegá trabajo a cualquier @slug del catálogo con su sesión aislada y worktree propio si aplica.',
      '- `list_specialists()`: consultá el catálogo vivo de especialistas habilitados y sus cuentas asignadas.',
      '- `team_review_diff({ agentId? })`: inspeccioná cambios Git en los worktrees activos.',
      '- `file_lock` / `file_unlock`: coordiná bloqueos en workspaces tipo carpeta o compartidos.'
    );
  }
  tier2Parts.push('</legion_team_catalog>');
  const tier2 = tier2Parts.join('\n');

  // Tier 3: Workspace + Relevo + Incoming Message
  const tier3Parts: string[] = [
    `[WORKSPACE] "${workspace.name}" (${workspace.mode}) | path=${input.worktreePath ?? workspace.path}${input.branchName ? ` | branch=${input.branchName}` : ''}`,
  ];

  if (handoffBriefing) {
    tier3Parts.push(`[RELEVO DE CUENTA]\n${handoffBriefing}`);
  }

  const incomingHeader = input.fromLabel
    ? `[MENSAJE DE ${input.fromLabel.toUpperCase()}]`
    : '[MENSAJE DEL USUARIO]';
  tier3Parts.push(`${incomingHeader}\n${userMessage}`);

  return [tier1, tier2, tier3Parts.join('\n\n')].join('\n\n');
}
