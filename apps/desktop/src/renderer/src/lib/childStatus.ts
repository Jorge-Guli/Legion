import type { ChildStatus } from '@legion/shared';

/** Etiqueta corta del estado de una sesión hija. */
export const CHILD_STATUS_LABEL: Record<ChildStatus, string> = {
  en_cola: 'en cola',
  corriendo: 'trabajando',
  esperando: 'espera tu respuesta',
  terminada: 'lista',
  error: 'error',
  limite: 'límite',
  detenida: 'detenida',
  interrumpida: 'interrumpida',
};

/** La hija todavía no terminó: puede detenerse desde su vista. */
export function isChildStoppable(status: ChildStatus | null | undefined): boolean {
  return status === 'en_cola' || status === 'esperando';
}
