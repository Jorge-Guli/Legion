import {
  ACTIVE_CHILD_STATUSES,
  type AgentProfile,
  type ChatSession,
  type ChildStatus,
  type PermissionMode,
  type WsEvent,
} from '@legion/shared';
import type { LegionRepository } from '../db/repositories.js';
import { buildSessionContext, CONTEXT_MESSAGE_MAX_CHARS } from './prompt-builder.js';
import { messageLabeler, type SessionService, type TurnOutcome } from './session-service.js';

/** Hijas activas (en cola, corriendo o esperando) que puede tener una sesión principal. */
export const MAX_ACTIVE_CHILDREN = 5;
/** Se agrega a la tarea de la hija: su último mensaje es lo que vuelve a la principal. */
export const CHILD_SUMMARY_REQUEST = 'Al terminar, cerrá con un resumen de lo que hiciste y lo que quedó pendiente.';
export const SAME_ACCOUNT_ERROR = 'Es tu misma cuenta: para otro modelo de tu cuenta usá tus propios subagentes.';
export const NO_GRANDCHILDREN_ERROR = 'Las sesiones hijas no pueden abrir hijas.';
/** Turnos de aviso seguidos, sin un mensaje del usuario en el medio, antes de pausar los avisos automáticos. */
export const MAX_REPORT_TURNS_IN_A_ROW = 10;
export const REPORTS_PAUSED_MESSAGE = 'Legion pausó los avisos automáticos: escribí algo para seguir.';

const PERMISSION_RANK: Record<PermissionMode, number> = { plan: 0, auto: 1, bypass: 2 };

const REPORT_VERB: Record<Exclude<TurnOutcome, 'esperando'>, string> = {
  terminada: 'terminó',
  error: 'falló',
  limite: 'alcanzó su límite de uso',
  detenida: 'fue detenida',
};

export interface OpenChildInput {
  parentSessionId: string;
  /**
   * Cuenta que corre el turno que pide la hija (la del token del MCP). Puede no ser la cuenta actual de la sesión si el
   * usuario la cambió a mitad del turno; ninguna de las dos se acepta.
   */
  callerAccountId?: string;
  /** Id o nombre de la cuenta (sin distinguir mayúsculas). */
  account: string;
  model?: string | null;
  task: string;
  title?: string;
  permissionMode?: PermissionMode;
}

export interface OpenChildResult {
  id: string;
  title: string;
  account: string;
  model: string | null;
  status: ChildStatus;
  permissionMode: PermissionMode;
  /** Se pidió un modo más permisivo que el de la principal y se bajó al de ella. */
  permissionLowered: boolean;
}

export interface ChildSummary {
  id: string;
  title: string;
  account: string;
  model: string | null;
  status: ChildStatus;
  /** Último mensaje de la hija, recortado; null mientras está activa. */
  result: string | null;
}

interface TurnEndEvent {
  sessionId: string;
  outcome: TurnOutcome;
  text: string;
  accountId: string;
  model: string | null;
}

/** La hija nunca es más permisiva que la principal (`plan < auto < bypass`); sin pedido, hereda el de la principal. */
export function clampPermission(
  requested: PermissionMode | undefined,
  parent: PermissionMode
): { mode: PermissionMode; lowered: boolean } {
  if (!requested) return { mode: parent, lowered: false };
  if (PERMISSION_RANK[requested] > PERMISSION_RANK[parent]) return { mode: parent, lowered: true };
  return { mode: requested, lowered: false };
}

/** Cuenta por id exacto o por nombre sin distinguir mayúsculas. */
export function resolveAccount(accounts: AgentProfile[], query: string): AgentProfile {
  const q = query.trim();
  const byId = accounts.find((a) => a.id === q);
  if (byId) return byId;
  const matches = accounts.filter((a) => a.name.toLowerCase() === q.toLowerCase());
  if (matches.length === 1) return matches[0];
  const describe = (list: AgentProfile[]) => list.map((a) => `${a.name} (${a.id})`).join(', ');
  if (matches.length === 0) throw new Error(`No hay una cuenta "${query}". Opciones: ${describe(accounts)}.`);
  throw new Error(`"${query}" coincide con varias cuentas: ${describe(matches)}. Usá el id.`);
}

const isActive = (status: ChildStatus | null): boolean => status !== null && ACTIVE_CHILD_STATUSES.includes(status);

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [recortado]` : text;
}

/**
 * Sesiones hijas: una sesión principal le delega una tarea a otra cuenta, que corre en segundo plano en el mismo
 * proyecto. Las hijas que escriben van de a una por proyecto; las de solo lectura (`plan`) no esperan. El estado
 * queda en la base y, cuando la tarea delegada termina, Legion avisa a la principal con un turno (los avisos que se
 * acumulan mientras la principal está ocupada van juntos en uno solo).
 */
export class ChildSessionService {
  /** Cola de escritura por proyecto: la última hija que escribe (o espera hacerlo) en cada uno. */
  private readonly writeQueues = new Map<string, Promise<void>>();
  /** Libera el lugar de escritura de una hija cuando termina su turno. */
  private readonly releases = new Map<string, () => void>();
  /** Avisos que esperan el turno de aviso de cada principal. */
  private readonly pendingReports = new Map<string, string[]>();
  /** Principales con un turno de aviso ya encolado (los avisos nuevos se suman a ese). */
  private readonly reportQueued = new Set<string>();
  /**
   * Avisos pausados que llegaron con la principal respondiendo: se guardan al terminar ese turno, después de su
   * respuesta, porque el contexto da por visto todo lo anterior a la última respuesta de la cuenta.
   */
  private readonly heldReports = new Map<string, string[]>();

  constructor(
    private readonly repo: LegionRepository,
    private readonly sessions: SessionService
  ) {
    // Los listeners corren dentro del turno: un error acá no debe romperlo.
    sessions.on('turn:end', (event: TurnEndEvent) => this.safely(() => this.onTurnEnd(event)));
    sessions.on('ws', (event: WsEvent) => this.safely(() => this.onWs(event)));
  }

  open(input: OpenChildInput): OpenChildResult {
    const parent = this.repo.getSession(input.parentSessionId);
    if (!parent) throw new Error(`Session not found: ${input.parentSessionId}`);
    if (parent.parentSessionId) throw new Error(NO_GRANDCHILDREN_ERROR);
    const account = resolveAccount(this.repo.listAgents(), input.account);
    if (account.id === parent.accountId || account.id === input.callerAccountId) throw new Error(SAME_ACCOUNT_ERROR);
    const active = this.repo.listChildSessions(parent.id).filter((c) => isActive(c.childStatus)).length;
    if (active >= MAX_ACTIVE_CHILDREN) {
      throw new Error(`Ya hay ${MAX_ACTIVE_CHILDREN} sesiones hijas activas en esta sesión.`);
    }
    const task = input.task.trim();
    if (!task) throw new Error('Falta la tarea de la sesión hija.');

    const { mode, lowered } = clampPermission(input.permissionMode, parent.permissionMode);
    const writes = mode !== 'plan';
    const queued = writes && this.writeQueues.has(parent.workspaceId);
    const child = this.repo.createSession({
      workspaceId: parent.workspaceId,
      title: input.title?.trim() || `${account.name}: ${task.replace(/\s+/g, ' ').slice(0, 40).trim()}`,
      accountId: account.id,
      model: input.model || null,
      permissionMode: mode,
      parentSessionId: parent.id,
      childTask: task,
      childStatus: queued ? 'en_cola' : 'corriendo',
    });
    this.sessions.emitWs({ type: 'session:updated', session: child });

    if (writes) this.takeWriteSlot(parent.workspaceId, child.id);
    else this.start(child.id);

    return {
      id: child.id,
      title: child.title,
      account: account.name,
      model: child.model ?? account.model ?? null,
      status: child.childStatus!,
      permissionMode: mode,
      permissionLowered: lowered,
    };
  }

  list(parentId: string): ChildSummary[] {
    const accounts = new Map(this.repo.listAgents().map((a) => [a.id, a]));
    return this.repo.listChildSessions(parentId).map((child) => {
      const account = child.accountId ? accounts.get(child.accountId) : undefined;
      const status = child.childStatus ?? 'terminada';
      const last = isActive(status)
        ? undefined
        : [...this.repo.listMessages(child.id)].reverse().find((m) => m.role === 'assistant');
      return {
        id: child.id,
        title: child.title,
        account: account?.name ?? child.accountId ?? '',
        model: child.model ?? account?.model ?? null,
        status,
        result: last ? clip(last.content, CONTEXT_MESSAGE_MAX_CHARS) : null,
      };
    });
  }

  /**
   * Detiene una hija sin turno vivo: la que todavía no arrancó (`en_cola`) o la que quedó `esperando` un permiso que
   * nadie contestó. Queda `detenida`, el pedido pendiente vence, avisa a la principal y libera su lugar de escritura.
   */
  cancelQueued(childId: string): boolean {
    const child = this.repo.getSession(childId);
    if (!child?.parentSessionId) return false;
    const idleWaiting = child.childStatus === 'esperando' && !this.sessions.isQueuedOrRunning(childId);
    if (child.childStatus !== 'en_cola' && !idleWaiting) return false;
    this.stop(child, '');
    for (const message of this.repo.listMessages(childId)) {
      if (message.approval?.status !== 'pending') continue;
      const expired = this.repo.setApprovalStatus(message.id, 'expired');
      if (expired) this.sessions.emitWs({ type: 'message:updated', message: expired });
    }
    return true;
  }

  /**
   * Al arrancar el daemon ninguna hija tiene turno vivo: las activas pasan a `interrumpida` y la principal recibe un
   * mensaje de sistema, sin turno automático (el usuario decide si la relanza).
   */
  recoverOnBoot(): void {
    // De la más vieja a la más nueva, para que los avisos queden en orden.
    for (const session of this.repo.listAllSessions().reverse()) {
      if (!isActive(session.childStatus)) continue;
      this.setStatus(session.id, 'interrumpida');
      if (!session.parentSessionId || !this.repo.getSession(session.parentSessionId)) continue;
      const message = this.repo.createMessage({
        sessionId: session.parentSessionId,
        role: 'system',
        content: `La sesión hija "${session.title}" se interrumpió al reiniciar Legion.`,
      });
      this.sessions.emitWs({ type: 'message:created', message });
    }
  }

  /** Encola la tarea delegada en la hija, con el contexto de la principal en ese momento. */
  private start(childId: string): void {
    const child = this.repo.getSession(childId);
    if (!child) return;
    // Sin cuenta (la borraron mientras esperaba) el turno falla igual y 'turn:end' avisa y libera el lugar.
    const extraContext = buildSessionContext({
      messages: child.parentSessionId ? this.repo.listMessages(child.parentSessionId) : [],
      accountId: child.accountId ?? '',
      hasSession: false,
      labelOf: messageLabeler(this.repo.listAgents()),
    });
    // El fin del turno (también si falla) llega por 'turn:end'; acá solo se evita el rechazo sin manejar.
    this.sessions
      .enqueueInternal(childId, `${child.childTask ?? ''}\n\n${CHILD_SUMMARY_REQUEST}`, {
        origin: 'parent_task',
        ...(extraContext ? { extraContext } : {}),
      })
      .catch(() => undefined);
  }

  /**
   * Una hija que escribe espera a que termine el turno de la anterior del mismo proyecto. Si al llegarle el lugar ya
   * no está en cola (la detuvieron o la borraron), lo pasa enseguida.
   */
  private takeWriteSlot(workspaceId: string, childId: string): void {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const run = (): Promise<void> => {
      try {
        const child = this.repo.getSession(childId);
        if (!child || (child.childStatus !== 'en_cola' && child.childStatus !== 'corriendo')) {
          release();
          return held;
        }
        this.releases.set(childId, release);
        if (child.childStatus === 'en_cola') this.setStatus(childId, 'corriendo');
        this.start(childId);
      } catch (err) {
        // Si no pudo arrancar, la hija queda con error y el lugar pasa a la siguiente: la cola nunca se traba.
        this.releases.delete(childId);
        this.safely(() => this.failStart(childId, err));
        release();
      }
      return held;
    };
    const tail = this.writeQueues.get(workspaceId);
    const cleanup = () => {
      if (this.writeQueues.get(workspaceId) === slot) this.writeQueues.delete(workspaceId);
    };
    const slot: Promise<void> = (tail ? tail.then(run) : run()).then(cleanup, (err) => {
      console.error('[legion] sesiones hijas: cola de escritura:', err);
      cleanup();
    });
    this.writeQueues.set(workspaceId, slot);
  }

  /** Libera el lugar de escritura de la hija, si lo tiene. */
  private releaseSlot(childId: string): void {
    const release = this.releases.get(childId);
    if (!release) return;
    this.releases.delete(childId);
    release();
  }

  /** La hija queda `detenida`, avisa a la principal y libera su lugar de escritura. */
  private stop(child: ChatSession, text: string): void {
    const stopped = this.setStatus(child.id, 'detenida') ?? child;
    const account = child.accountId ? this.repo.getAgent(child.accountId) : null;
    this.queueReport(stopped, 'detenida', text, child.accountId ?? '', child.model ?? account?.model ?? null);
    this.releaseSlot(child.id);
  }

  private failStart(childId: string, err: unknown): void {
    const child = this.repo.getSession(childId);
    if (!child?.parentSessionId || !isActive(child.childStatus)) return;
    const failed = this.setStatus(childId, 'error') ?? child;
    const account = child.accountId ? this.repo.getAgent(child.accountId) : null;
    const reason = err instanceof Error ? err.message : String(err);
    this.queueReport(failed, 'error', reason, child.accountId ?? '', child.model ?? account?.model ?? null);
  }

  private onTurnEnd(event: TurnEndEvent): void {
    this.flushHeldReports(event.sessionId);
    const child = this.repo.getSession(event.sessionId);
    // Solo avisa la tarea delegada (o el turno que saca a la hija de `esperando`); los turnos manuales posteriores no.
    if (!child?.parentSessionId || (child.childStatus !== 'corriendo' && child.childStatus !== 'esperando')) {
      this.releaseSlot(event.sessionId);
      return;
    }
    // Esperando un permiso, la hija conserva su lugar de escritura: al aprobar sigue escribiendo.
    if (event.outcome === 'esperando') {
      this.setStatus(child.id, 'esperando');
      return;
    }
    const updated = this.setStatus(child.id, event.outcome) ?? child;
    this.queueReport(updated, event.outcome, event.text, event.accountId, event.model);
    this.releaseSlot(child.id);
  }

  /** Permisos en vivo: mientras el CLI de la hija espera una respuesta, la hija está `esperando`. */
  private onWs(event: WsEvent): void {
    if (event.type !== 'message:created' && event.type !== 'message:updated') return;
    const approval = event.message.approval;
    if (!approval) return;
    const child = this.repo.getSession(event.message.sessionId);
    if (!child?.parentSessionId) return;
    if (event.type === 'message:created') {
      if (approval.live && approval.status === 'pending' && child.childStatus === 'corriendo') {
        this.setStatus(child.id, 'esperando');
      }
      return;
    }
    if (child.childStatus !== 'esperando' || approval.status === 'pending') return;
    // Rechazado un pedido que no es en vivo: no hay turno que siga, así que la hija se detiene.
    if (!approval.live && approval.status === 'rejected') {
      this.stop(child, `Se rechazó el permiso para: ${approval.details.join(', ') || approval.actions.join(', ')}.`);
      return;
    }
    // Respondido en vivo, o aprobado un pedido que relanza el turno: la hija vuelve a trabajar.
    if (approval.live || approval.status === 'approved') this.setStatus(child.id, 'corriendo');
  }

  private queueReport(
    child: ChatSession,
    outcome: Exclude<TurnOutcome, 'esperando'>,
    text: string,
    accountId: string,
    model: string | null
  ): void {
    const parentId = child.parentSessionId;
    if (!parentId) return;
    const name = this.repo.getAgent(accountId)?.name ?? accountId;
    const label = model ? `${name} · ${model}` : name;
    const result = clip(text.trim() || '(sin texto)', CONTEXT_MESSAGE_MAX_CHARS);
    const report = `[Legion] La sesión hija "${child.title}" (${label}) ${REPORT_VERB[outcome]}.\nResultado:\n${result}`;

    // Sin nadie que escriba, los avisos no encadenan turnos para siempre: se guardan y la principal espera al usuario.
    if (!this.reportQueued.has(parentId) && this.reportTurnsInARow(parentId) >= MAX_REPORT_TURNS_IN_A_ROW) {
      if (this.sessions.isQueuedOrRunning(parentId)) {
        const held = this.heldReports.get(parentId) ?? [];
        held.push(report);
        this.heldReports.set(parentId, held);
      } else {
        this.pauseReports(parentId, report);
      }
      return;
    }

    const pending = this.pendingReports.get(parentId) ?? [];
    pending.push(report);
    this.pendingReports.set(parentId, pending);
    if (this.reportQueued.has(parentId)) return;
    this.reportQueued.add(parentId);

    // El texto se arma al salir de la cola: junta todos los avisos que llegaron mientras la principal estaba ocupada.
    let sent: string | null = null;
    const drain = (): string => {
      this.reportQueued.delete(parentId);
      const texts = this.pendingReports.get(parentId) ?? [];
      this.pendingReports.delete(parentId);
      sent = texts.join('\n\n');
      return sent;
    };
    this.sessions.enqueueInternal(parentId, drain, { origin: 'child_report' }).catch(() => {
      // El aviso queda guardado aunque el turno falle antes de registrarlo (p. ej. la principal sin cuenta).
      this.safely(() => {
        const content = sent ?? drain();
        const saved = this.repo.listMessages(parentId).some((m) => m.origin === 'child_report' && m.content === content);
        if (saved || !this.repo.getSession(parentId)) return;
        const message = this.repo.createMessage({ sessionId: parentId, role: 'user', content, origin: 'child_report' });
        this.sessions.emitWs({ type: 'message:created', message });
      });
    });
  }

  /** Avisos (`child_report`) desde el último mensaje del usuario en la principal, contados desde la base. */
  private reportTurnsInARow(parentId: string): number {
    let count = 0;
    const messages = this.repo.listMessages(parentId);
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== 'user') continue;
      if (m.origin === 'child_report') count++;
      else if (!m.origin) break;
    }
    return count;
  }

  /** Guarda los avisos pausados que esperaban el fin del turno de la principal. */
  private flushHeldReports(parentId: string): void {
    const held = this.heldReports.get(parentId);
    if (!held) return;
    this.heldReports.delete(parentId);
    if (!this.repo.getSession(parentId)) return;
    for (const report of held) this.pauseReports(parentId, report);
  }

  /** Guarda el aviso sin turno y, una sola vez hasta que el usuario escriba, avisa que los avisos están pausados. */
  private pauseReports(parentId: string, report: string): void {
    const message = this.repo.createMessage({ sessionId: parentId, role: 'user', content: report, origin: 'child_report' });
    this.sessions.emitWs({ type: 'message:created', message });
    const messages = this.repo.listMessages(parentId);
    let lastUser = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user' && !messages[i].origin) {
        lastUser = i;
        break;
      }
    }
    if (messages.slice(lastUser + 1).some((m) => m.role === 'system' && m.content === REPORTS_PAUSED_MESSAGE)) return;
    const notice = this.repo.createMessage({ sessionId: parentId, role: 'system', content: REPORTS_PAUSED_MESSAGE });
    this.sessions.emitWs({ type: 'message:created', message: notice });
  }

  private setStatus(id: string, status: ChildStatus): ChatSession | null {
    const session = this.repo.setChildStatus(id, status);
    if (session) this.sessions.emitWs({ type: 'session:updated', session });
    return session;
  }

  private safely(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      console.error('[legion] sesiones hijas:', err);
    }
  }
}
