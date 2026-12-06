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

/** Presupuesto total del contexto del hilo (~10k tokens). */
const THREAD_CONTEXT_MAX_CHARS = 40_000;
/** Tope por mensaje intermedio. El último mensaje y el objetivo inicial no se recortan salvo que excedan el total. */
const THREAD_MESSAGE_MAX_CHARS = 6_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [recortado]` : text;
}

/**
 * Contexto del hilo del proyecto para un agente: lo que este agente no vio.
 * - Con sesión previa: los mensajes posteriores a su último mensaje (lo que hicieron el usuario u otros agentes).
 * - Sin sesión (agente nuevo o cuenta cambiada): el hilo desde el final hacia atrás, hasta llenar el presupuesto.
 * Sin sesión conserva el primer mensaje del usuario (el objetivo) aunque el hilo no entre completo.
 * El último mensaje va completo (suele ser la respuesta larga con la que se sigue trabajando).
 * Es texto plano en el prompt: funciona igual con cualquier CLI o modelo.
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
    unseen = chat;
  }
  if (unseen.length === 0) return '';

  const line = (m: Message, max: number) => `[${input.labelOf(m.fromId)}] ${clip(m.content, max)}`;

  // Sin sesión: reservar el objetivo (primer mensaje del usuario) por si el hilo no entra completo.
  // Con sesión el agente ya lo tiene en su propia sesión del CLI.
  const opening = input.hasSession ? undefined : unseen.find((m) => m.fromId === 'human');
  const goal = opening && opening !== unseen[unseen.length - 1] ? line(opening, THREAD_MESSAGE_MAX_CHARS) : null;
  const rest = goal ? unseen.filter((m) => m !== opening) : unseen;
  let budget = THREAD_CONTEXT_MAX_CHARS - (goal ? goal.length + 1 : 0);

  // Del más reciente al más viejo; el último va completo (hasta el presupuesto).
  const kept: Message[] = [];
  const keptLines: string[] = [];
  for (let i = rest.length - 1; i >= 0; i--) {
    const isLast = i === rest.length - 1;
    const text = line(rest[i], isLast ? budget : THREAD_MESSAGE_MAX_CHARS);
    if (text.length + 1 > budget && !isLast) break;
    kept.unshift(rest[i]);
    keptLines.unshift(text);
    budget -= text.length + 1;
  }
  const omitted = rest.length - kept.length;

  const header = input.hasSession
    ? '[CONTEXTO DEL HILO DEL PROYECTO: lo ocurrido desde tu último turno]'
    : '[CONTEXTO DEL HILO DEL PROYECTO: conversación previa en este proyecto; retomala desde acá]';
  const parts = [header];
  if (goal && omitted > 0) {
    parts.push(`[objetivo inicial del hilo]\n${goal}`);
    parts.push(`[… ${omitted} mensajes anteriores omitidos …]`);
  } else if (goal) {
    // Entró todo: el objetivo va en su lugar natural dentro del hilo.
    keptLines.splice(unseen.indexOf(opening!), 0, goal);
  } else if (omitted > 0) {
    parts.push(`[… ${omitted} mensajes anteriores omitidos …]`);
  }
  parts.push(keptLines.join('\n'));
  return parts.join('\n');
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
