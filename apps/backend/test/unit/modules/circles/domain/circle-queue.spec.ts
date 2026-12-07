import { SlotTakenError } from '@src/modules/circles/domain/entities/circle';
import {
  AlreadyQueuedError,
  CircleQueue,
  InvalidCircleQueueError,
  type QueueEntry,
} from '@src/modules/circles/domain/entities/circle-queue';
import { SlotOutOfRangeError } from '@src/modules/circles/domain/services/slot-pricing';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { CircleBasket } from '@src/modules/circles/domain/value-objects/circle-basket';
import { Money } from '@src/shared/domain/value-objects/money';

const BASKET = CircleBasket.of({
  payout: Money.of(600_000, 'PEN'),
  turns: 6,
  cadence: Cadence.monthly,
});

const entry = (userId: string, position: number): QueueEntry => ({
  id: `entry-${userId}`,
  userId,
  position,
  idempotencyKey: `key-${userId}`,
  termsVersion: '2026-11',
  enqueuedAt: new Date(`2026-10-0${position}T12:00:00Z`),
});

const queueWith = (...entries: QueueEntry[]): CircleQueue => CircleQueue.of(BASKET, entries);

/**
 * La cola de una cesta (COPAYNI-157): quienes esperan a que su junta nazca con todos sus
 * integrantes.
 *
 * Lo que hay que fijar es **cuándo está completa** y que nadie pueda ocupar dos veces lo mismo:
 * de esas dos reglas depende que la junta que nazca tenga exactamente una persona por turno.
 */
describe('CircleQueue (COPAYNI-157)', () => {
  it('no está completa hasta que hay una persona por turno', () => {
    const queue = queueWith();
    expect(queue.isComplete()).toBe(false);
    expect(queue.missing).toBe(6);
    expect(queue.availablePositions()).toEqual([1, 2, 3, 4, 5, 6]);

    for (const position of [1, 2, 3, 4, 5]) queue.enqueue(entry(`u${position}`, position));
    expect(queue.isComplete()).toBe(false);
    expect(queue.missing).toBe(1);
    expect(queue.availablePositions()).toEqual([6]);

    queue.enqueue(entry('u6', 6));
    expect(queue.isComplete()).toBe(true);
    expect(queue.missing).toBe(0);
    // Y entonces los turnos cubren el 1..N sin tener que comprobarlo: seis turnos distintos
    // dentro de un rango de seis valores son exactamente todos (principio del palomar).
    expect(queue.availablePositions()).toEqual([]);
  });

  it('un turno lo espera una sola persona', () => {
    const queue = queueWith(entry('ana', 3));
    expect(() => queue.enqueue(entry('beto', 3))).toThrow(SlotTakenError);
    expect(queue.entries).toHaveLength(1);
  });

  it('una persona espera un solo turno de la cesta', () => {
    const queue = queueWith(entry('ana', 3));
    expect(queue.isWaiting('ana')).toBe(true);
    expect(() => queue.enqueue({ ...entry('ana', 4), id: 'otro' })).toThrow(AlreadyQueuedError);
  });

  it('rechaza un turno que la cesta no tiene', () => {
    const queue = queueWith();
    expect(() => queue.enqueue(entry('ana', 7))).toThrow(SlotOutOfRangeError);
    expect(() => queue.enqueue(entry('ana', 0))).toThrow(SlotOutOfRangeError);
  });

  it('salir libera el turno, y la cola vuelve a admitir a otra persona', () => {
    const queue = queueWith(entry('ana', 3));
    expect(queue.remove('ana')).toBe(true);
    expect(queue.remove('ana')).toBe(false);
    expect(queue.availablePositions()).toContain(3);
    expect(() => queue.enqueue(entry('beto', 3))).not.toThrow();
  });

  it('no se reconstruye una cola guardada que no cumple sus invariantes', () => {
    // Dos esperas en el mismo turno, la misma persona dos veces, o más esperas que turnos: nada
    // de eso puede producir una junta válida, así que no se restaura y se ve el error aquí.
    expect(() => queueWith(entry('ana', 2), { ...entry('beto', 2), id: 'b' })).toThrow(
      InvalidCircleQueueError,
    );
    expect(() => queueWith(entry('ana', 1), { ...entry('ana', 2), id: 'b' })).toThrow(
      InvalidCircleQueueError,
    );
    expect(() => queueWith(entry('ana', 1), { ...entry('beto', 2), id: 'entry-ana' })).toThrow(
      InvalidCircleQueueError,
    );
    expect(() => queueWith(entry('ana', 9))).toThrow(InvalidCircleQueueError);
  });
});
