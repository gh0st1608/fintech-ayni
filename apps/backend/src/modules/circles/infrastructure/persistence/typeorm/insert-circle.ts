import { randomUUID } from 'node:crypto';

import { type EntityManager } from 'typeorm';

import { type Circle, type Membership } from '../../../domain/entities/circle';
import { MissingFrozenPriceError } from '../../../domain/services/slot-pricing';
import { CircleMembershipEntity } from './circle-membership.entity';
import { CircleEntity } from './circle.entity';
import { toStoredPrice } from './slot-price.mapper';

/** Una membresía como fila. Exige el precio congelado: la columna es `NOT NULL` (COPAYNI-131). */
export function membershipRow(circleId: string, membership: Membership): CircleMembershipEntity {
  // Sin esta guarda, una membresía sin precio reventaría contra la restricción y el log diría
  // «violates not-null constraint» en vez de qué turno y por qué; el error explícito es el mismo
  // que da la lectura.
  if (!membership.price) throw new MissingFrozenPriceError(membership.position);
  return Object.assign(new CircleMembershipEntity(), {
    id: randomUUID(),
    circleId,
    userId: membership.userId,
    position: membership.position,
    idempotencyKey: membership.idempotencyKey,
    price: toStoredPrice(membership.price),
    termsVersion: membership.termsVersion ?? null,
    termsAcceptedAt: membership.termsVersion ? new Date() : null,
  });
}

/**
 * Escribe una junta con sus membresías usando el `EntityManager` que se le dé, para que quien la
 * llama decida la transacción.
 *
 * Vive aparte de `TypeOrmCircleRepository` porque la junta que nace de una cola (COPAYNI-157) se
 * escribe **dentro** de la transacción que convierte las esperas: tiene que ser la misma, o
 * existiría un instante en el que la junta ya está y las esperas siguen esperando, y la siguiente
 * petición la volvería a crear. Duplicar estos dos `INSERT` en el otro repositorio era la
 * alternativa, y entonces las dos copias podrían separarse al cambiar una columna.
 */
export async function insertCircle(manager: EntityManager, circle: Circle): Promise<void> {
  await manager.insert(CircleEntity, {
    id: circle.id,
    payoutAmount: circle.terms.payout.amount,
    currency: circle.terms.currency,
    turns: circle.terms.turns,
    cadence: circle.terms.cadence.id,
    startsOn: circle.terms.startsOn.toString(),
    originatedBy: circle.originatedBy,
    // Explícita y no por omisión de la columna (COPAYNI-160): así la junta privada que nace de
    // una cola se escribe privada por este mismo camino, que es el único que inserta juntas.
    visibility: circle.visibility,
  });
  if (circle.memberships.length > 0) {
    await manager.insert(
      CircleMembershipEntity,
      circle.memberships.map((membership) => membershipRow(circle.id, membership)),
    );
  }
}
