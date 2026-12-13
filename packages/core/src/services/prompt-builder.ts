import type { Message } from '@legion/shared';

/** Presupuesto total del contexto (~10k tokens). */
const CONTEXT_MAX_CHARS = 40_000;
/** Tope por mensaje intermedio. El último mensaje y el objetivo inicial no se recortan salvo que excedan el total. */
export const CONTEXT_MESSAGE_MAX_CHARS = 6_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [recortado]` : text;
}

/**
 * Historial de la sesión para la cuenta que va a responder: lo que esa cuenta no vio.
 * - Si la cuenta ya tiene su sesión de CLI en esta conversación: lo posterior a su última respuesta.
 * - Si no (primera vez que esta cuenta entra a la conversación): el historial desde el final hacia atrás.
 * Sin sesión conserva el primer mensaje del usuario (el objetivo) aunque el historial no entre completo.
 * El último mensaje va completo (suele ser la respuesta larga con la que se sigue trabajando).
 * Es texto plano en el prompt: funciona igual con cualquier CLI o modelo.
 */
export function buildSessionContext(input: {
  messages: Message[];
  accountId: string;
  hasSession: boolean;
  labelOf: (message: Message) => string;
}): string {
  const chat = input.messages.filter((m) => m.role !== 'system');
  let unseen: Message[];
  if (input.hasSession) {
    let lastOwn = -1;
    chat.forEach((m, i) => {
      if (m.role === 'assistant' && m.accountId === input.accountId) lastOwn = i;
    });
    unseen = chat.slice(lastOwn + 1);
  } else {
    unseen = chat;
  }
  if (unseen.length === 0) return '';

  const line = (m: Message, max: number) => `[${input.labelOf(m)}] ${clip(m.content, max)}`;

  // Sin sesión: reservar el objetivo (primer mensaje del usuario) por si el hilo no entra completo.
  // Con sesión el agente ya lo tiene en su propia sesión del CLI.
  const opening = input.hasSession ? undefined : unseen.find((m) => m.role === 'user');
  const goal = opening && opening !== unseen[unseen.length - 1] ? line(opening, CONTEXT_MESSAGE_MAX_CHARS) : null;
  const rest = goal ? unseen.filter((m) => m !== opening) : unseen;
  let budget = CONTEXT_MAX_CHARS - (goal ? goal.length + 1 : 0);

  // Del más reciente al más viejo; el último va completo (hasta el presupuesto).
  const kept: Message[] = [];
  const keptLines: string[] = [];
  for (let i = rest.length - 1; i >= 0; i--) {
    const isLast = i === rest.length - 1;
    const text = line(rest[i], isLast ? budget : CONTEXT_MESSAGE_MAX_CHARS);
    if (text.length + 1 > budget && !isLast) break;
    kept.unshift(rest[i]);
    keptLines.unshift(text);
    budget -= text.length + 1;
  }
  const omitted = rest.length - kept.length;

  const header = input.hasSession
    ? '[CONTEXTO: lo ocurrido en esta conversación desde tu último turno, con otras cuentas]'
    : '[CONTEXTO: conversación previa con otras cuentas/modelos en este proyecto; retomala desde acá]';
  const parts = [header];
  if (goal && omitted > 0) {
    parts.push(`[objetivo inicial de la conversación]\n${goal}`);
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

/** Prompt que recibe el CLI: el contexto que no vio (si hay) y el mensaje. Nada más. */
/**
 * Arma el prompt final. Si el mensaje empieza con `/` (comando, skill o workflow del CLI, p. ej. `/swarm`),
 * va primero y sin tocar: los CLI solo reconocen el comando al inicio del prompt. El contexto va detrás,
 * como parte de los argumentos del comando. Legion no interpreta ningún comando: decide el CLI elegido.
 */
export function buildPrompt(input: { context: string; userMessage: string }): string {
  if (!input.context) return input.userMessage;
  if (isSlashCommand(input.userMessage)) {
    return `${input.userMessage.trimStart()}\n\n${input.context}`;
  }
  return `${input.context}\n\n[MENSAJE]\n${input.userMessage}`;
}

export function isSlashCommand(text: string): boolean {
  return /^\/[\w:.-]+/.test(text.trimStart());
}
