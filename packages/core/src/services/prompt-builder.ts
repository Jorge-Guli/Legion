import type { AgentProfile, Message, Specialist, Workspace } from '@legion/shared';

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

const THREAD_MESSAGE_MAX_CHARS = 1200;
const THREAD_CONTEXT_MAX_CHARS = 14_000;
const THREAD_FRESH_MESSAGES = 30;

/**
 * Contexto del hilo del proyecto para un agente: lo que este agente no vio.
 * - Con sesión previa: los mensajes posteriores a su último mensaje (lo que hicieron el usuario u otros agentes).
 * - Sin sesión (agente nuevo o cuenta cambiada): los últimos mensajes del hilo.
 */
export function buildThreadContext(input: {
  thread: Message[];
  agentSlug: string;
  hasSession: boolean;
  labelOf: (fromId: string) => string;
}): string {
  const chat = input.thread.filter((m) => m.type === 'chat' || m.type === 'reply');
  let unseen: Message[];
  if (input.hasSession) {
    let lastOwn = -1;
    chat.forEach((m, i) => {
      if (m.fromId === input.agentSlug) lastOwn = i;
    });
    unseen = chat.slice(lastOwn + 1);
  } else {
    unseen = chat.slice(-THREAD_FRESH_MESSAGES);
  }
  if (unseen.length === 0) return '';

  const lines = unseen.map((m) => {
    const body =
      m.content.length > THREAD_MESSAGE_MAX_CHARS
        ? `${m.content.slice(0, THREAD_MESSAGE_MAX_CHARS)}… [recortado]`
        : m.content;
    return `[${input.labelOf(m.fromId)}] ${body}`;
  });

  // Conservar lo más reciente si excede el tope
  let total = 0;
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    total += lines[i].length + 1;
    if (total > THREAD_CONTEXT_MAX_CHARS) break;
    kept.unshift(lines[i]);
  }
  const header = input.hasSession
    ? '[CONTEXTO DEL HILO DEL PROYECTO: lo ocurrido desde tu último turno]'
    : '[CONTEXTO DEL HILO DEL PROYECTO: conversación previa en este proyecto; retomala desde acá]';
  return `${header}\n${kept.join('\n')}`;
}

/** Prompt de un agente genérico: instrucciones opcionales + contexto del hilo + el mensaje, nada más. */
export function buildAgentPrompt(input: {
  instructions: string;
  threadContext: string;
  handoffBriefing?: string | null;
  userMessage: string;
}): string {
  const parts: string[] = [];
  if (input.instructions.trim()) {
    parts.push(`<instrucciones_del_agente>\n${input.instructions.trim()}\n</instrucciones_del_agente>`);
  }
  if (input.handoffBriefing) parts.push(`[RELEVO DE CUENTA]\n${input.handoffBriefing}`);
  if (input.threadContext) parts.push(input.threadContext);
  parts.push(input.userMessage);
  return parts.join('\n\n');
}
