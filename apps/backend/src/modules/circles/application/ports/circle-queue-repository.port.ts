import { type Circle } from '../../domain/entities/circle';
import { type CircleQueue, type QueueEntry } from '../../domain/entities/circle-queue';
import { type CircleBasket } from '../../domain/value-objects/circle-basket';

export const CIRCLE_QUEUE_REPOSITORY = Symbol('CIRCLE_QUEUE_REPOSITORY');

/**
 * Por qué se liberó una espera (COPAYNI-157).
 * - `left`: la persona salió de la cola.
 * - `not_eligible`: al nacer la junta ya no cumplía lo que cumplía al apuntarse, así que no se la
 *   pudo hacer miembro. Se libera su turno para que otra persona lo tome.
 */
export const QUEUE_RELEASE_REASONS = ['left', 'not_eligible'] as const;
export type QueueReleaseReason = (typeof QUEUE_RELEASE_REASONS)[number];

/** En qué quedó una espera. */
export const QUEUE_OUTCOMES = ['waiting', 'born', 'released'] as const;
export type QueueOutcome = (typeof QUEUE_OUTCOMES)[number];

/** Una espera tal como está guardada, con su cesta y su desenlace. */
export interface StoredQueueEntry extends QueueEntry {
  readonly basket: CircleBasket;
  readonly outcome: QueueOutcome;
  /** La junta que nació con esta espera; `null` mientras espera y si se liberó. */
  readonly circleId: string | null;
  /** Por qué se liberó; `null` en los demás desenlaces. */
  readonly releaseReason: QueueReleaseReason | null;
}

export interface CircleQueueBirth {
  basket: CircleBasket;
  /** La junta completa: sus condiciones y una membresía por turno. */
  circle: Circle;
  /** Las esperas que se convierten, una por membresía. */
  entryIds: readonly string[];
}

export interface CircleQueueRepositoryPort {
  /** La espera con esa clave de idempotencia, cualquiera sea su desenlace, o `null`. */
  findByKey(userId: string, idempotencyKey: string): Promise<StoredQueueEntry | null>;
  /**
   * La espera que la persona tiene abierta, o `null`. Es una sola por persona: el límite de
   * pay-in es mensual y de la persona, así que dos colas que se completaran el mismo día podrían
   * comprometerla por encima de su límite sin que ninguna de las dos lo hubiera podido ver.
   */
  waitingOf(userId: string): Promise<StoredQueueEntry | null>;
  /** La cola de la cesta: solo lo que espera, por orden de llegada. */
  queueOf(basket: CircleBasket): Promise<CircleQueue>;
  /**
   * Apunta a alguien, de forma atómica. La lectura con la que se validó pudo quedar vieja, así
   * que el almacenamiento es la barrera final, con
   * unicidad por (cesta, turno) entre lo que espera, por persona que espera y por
   * (persona, clave) en toda su historia.
   *
   * Rechaza con `SlotTakenError`, `AlreadyQueuedError` o `IdempotencyKeyExistsError`.
   */
  enqueue(basket: CircleBasket, entry: QueueEntry): Promise<void>;
  /** Libera la espera y su turno. `false` si ya no estaba esperando. */
  release(entryId: string, reason: QueueReleaseReason): Promise<boolean>;
  /**
   * Hace **nacer** la junta con todas sus esperas, en una sola transacción: escribe la junta con
   * sus membresías y marca las esperas como convertidas con su identificador.
   *
   * Devuelve `false` si la cola cambió entre la lectura y la escritura —alguien salió, alguien
   * fue liberado o otra solicitud la hizo nacer primero— y entonces no escribe nada. Quien lo
   * llama relee: no puede nacer media junta, ni nacer dos veces la misma.
   */
  born(birth: CircleQueueBirth): Promise<boolean>;
}
