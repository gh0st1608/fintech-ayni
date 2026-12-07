import { ConflictError, DomainError } from '../../../../shared/errors/app-error';
import { SlotOutOfRangeError } from '../services/slot-pricing';
import { type CircleBasket } from '../value-objects/circle-basket';
import { SlotTakenError } from './circle';

/** El usuario ya está esperando: una persona espera en una sola cola a la vez (COPAYNI-157). */
export class AlreadyQueuedError extends ConflictError {
  constructor() {
    super('ALREADY_QUEUED', 'Ya estás esperando en una cola: sal de ella para apuntarte a otra');
  }
}

/** La cola guardada no cumple sus invariantes: dos turnos iguales, dos veces la misma persona… */
export class InvalidCircleQueueError extends DomainError {
  constructor(message: string) {
    super('INVALID_CIRCLE_QUEUE', message);
  }
}

/**
 * La cola no está habilitada (`CIRCLE_ORIGINATION_MODE`): en `immediate` las juntas se abren al
 * instante y no hay nada en lo que esperar.
 */
export class CircleQueueDisabledError extends ConflictError {
  constructor() {
    super('CIRCLE_QUEUE_DISABLED', 'La cola de juntas no está habilitada');
  }
}

/**
 * Lo contrario: el modo es `queue`, así que una junta no se abre al instante. Quien pide
 * originarla tiene que apuntarse a la cola de su cesta y esperar a que se complete.
 *
 * Es un conflicto con el estado del servidor y no un error de la petición: la misma llamada era
 * válida ayer y volverá a serlo si el PO apaga la cola.
 */
export class OriginationQueuedError extends ConflictError {
  constructor() {
    super(
      'CIRCLE_QUEUE_REQUIRED',
      'Las juntas nacen con todos sus integrantes: apúntate a la cola de esas condiciones',
    );
  }
}

/** Quién espera, en qué turno y con qué condiciones aceptadas. */
export interface QueueEntry {
  /**
   * Identidad de la espera, que la genera quien la crea, como la de una junta.
   *
   * La lleva la entrada y no solo la fila guardada porque liberar una espera y convertirla en
   * membresía son operaciones sobre **una** espera concreta: sin identidad habría que nombrarla
   * por (cesta, turno), que es justo lo que cambia cuando alguien sale de la cola.
   */
  readonly id: string;
  readonly userId: string;
  /** Turno reservado: 1 = cobra el primer turno. Se elige al apuntarse, no al nacer la junta. */
  readonly position: number;
  /** Clave que envía el cliente; reintentar con la misma no crea otra espera. */
  readonly idempotencyKey: string;
  /** Versión de los términos aceptada al apuntarse (COPAYNI-86); viaja a la membresía al nacer. */
  readonly termsVersion: string;
  /** Orden de llegada. Es el desempate cuando hace falta elegir a quién se atiende primero. */
  readonly enqueuedAt: Date;
}

/**
 * La **cola de una cesta** (COPAYNI-157): quienes esperan a que la junta nazca con todos sus
 * integrantes, en vez de nacer vacía y esperar a llenarse.
 *
 * El problema que resuelve: hoy una junta nace con una sola persona y queda abierta hasta
 * completarse. Con 81 cestas y pocos usuarios, lo que se produce no son juntas que arrancan, sino
 * juntas de una persona que no arrancan nunca, y el síntoma es «mi junta nunca se llena». La cola
 * invierte el orden: primero se reúnen los integrantes y después existe la junta.
 *
 * **Cuándo está completa.** Cuando tiene tantas esperas como turnos. No hace falta comprobar que
 * los turnos cubran el 1..N: las invariantes ya lo garantizan por el principio del palomar —cada
 * espera lleva un turno distinto dentro del rango 1..N, y N turnos distintos en un rango de N
 * valores son exactamente todos—. Es la razón de que el turno se elija **al apuntarse** y no al
 * nacer la junta: si se asignara al nacer, el precio y el tipo de puesto de cada integrante
 * cambiarían después de haberlos aceptado.
 *
 * No decide nada sobre dinero ni sobre permisos: valida quién puede ocupar qué sitio y cuándo
 * está completa. Quién es elegible, qué paga y si la junta llega a escribirse es del caso de uso.
 */
export class CircleQueue {
  private constructor(
    readonly basket: CircleBasket,
    private readonly waiting: QueueEntry[],
  ) {}

  /** Reconstruye la cola guardada, verificando sus invariantes. */
  static of(basket: CircleBasket, entries: readonly QueueEntry[] = []): CircleQueue {
    const unique = (values: unknown[]): boolean => new Set(values).size === values.length;
    if (
      entries.some(({ position }) => !Number.isInteger(position) || position < 1) ||
      entries.some(({ position }) => position > basket.turns) ||
      !unique(entries.map(({ position }) => position)) ||
      !unique(entries.map(({ userId }) => userId)) ||
      !unique(entries.map(({ idempotencyKey }) => idempotencyKey)) ||
      !unique(entries.map(({ id }) => id)) ||
      entries.length > basket.turns
    ) {
      throw new InvalidCircleQueueError('Las esperas guardadas no son consistentes');
    }
    return new CircleQueue(basket, [...entries]);
  }

  /** Por orden de llegada: es el orden en que se guardaron. */
  get entries(): readonly QueueEntry[] {
    return this.waiting;
  }

  /**
   * Apunta a alguien al turno que pide.
   *
   * Valida contra el estado leído, como `Circle.join`: la barrera ante dos solicitudes
   * simultáneas por el mismo turno es la inserción atómica del repositorio.
   */
  enqueue(entry: QueueEntry): void {
    const { position, userId } = entry;
    if (!Number.isInteger(position) || position < 1 || position > this.basket.turns) {
      throw new SlotOutOfRangeError(this.basket.turns);
    }
    if (this.waiting.some((waiting) => waiting.userId === userId)) throw new AlreadyQueuedError();
    if (this.waiting.some((waiting) => waiting.position === position)) throw new SlotTakenError();
    this.waiting.push({ ...entry });
  }

  /** Quita la espera de esa persona y libera su turno. `false` si no estaba. */
  remove(userId: string): boolean {
    const index = this.waiting.findIndex((waiting) => waiting.userId === userId);
    if (index === -1) return false;
    this.waiting.splice(index, 1);
    return true;
  }

  /** La junta puede nacer: hay una persona por turno. */
  isComplete(): boolean {
    return this.waiting.length === this.basket.turns;
  }

  /** Cuántas esperas faltan para que la junta nazca. */
  get missing(): number {
    return this.basket.turns - this.waiting.length;
  }

  /** Los turnos que nadie ha reservado todavía, de menor a mayor. */
  availablePositions(): number[] {
    const taken = new Set(this.waiting.map(({ position }) => position));
    return Array.from({ length: this.basket.turns }, (_, index) => index + 1).filter(
      (position) => !taken.has(position),
    );
  }

  isWaiting(userId: string): boolean {
    return this.waiting.some((waiting) => waiting.userId === userId);
  }
}
