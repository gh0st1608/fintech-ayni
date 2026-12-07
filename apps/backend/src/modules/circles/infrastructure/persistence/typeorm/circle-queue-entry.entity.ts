import { Column, Entity, PrimaryColumn } from 'typeorm';

import { type QueueReleaseReason } from '../../../application/ports/circle-queue-repository.port';
import { type CadenceId } from '../../../domain/value-objects/cadence';
import { bigintToNumber } from './circle.entity';

/**
 * Una espera en la cola de una cesta (COPAYNI-157).
 *
 * La cesta va repetida en la fila —pozo, moneda, turnos y cadencia— y no en una tabla aparte: no
 * es una entidad con estado propio, sino la clave por la que se agrupa a quien pide lo mismo. La
 * fecha de arranque **no** está: la decide el nacimiento de la junta.
 */
@Entity({ name: 'circle_queue_entries' })
export class CircleQueueEntryEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'user_id' })
  userId!: string;

  @Column('bigint', { name: 'payout_amount', transformer: bigintToNumber })
  payoutAmount!: number;

  @Column('char', { length: 3 })
  currency!: string;

  @Column('smallint')
  turns!: number;

  @Column({ type: 'varchar', length: 16 })
  cadence!: CadenceId;

  /** Turno reservado; se elige al apuntarse porque decide el precio y el tipo de puesto. */
  @Column('smallint')
  position!: number;

  @Column('varchar', { name: 'idempotency_key', length: 255 })
  idempotencyKey!: string;

  /** Versión de los términos aceptada al apuntarse (COPAYNI-86). */
  @Column('varchar', { name: 'terms_version', length: 32 })
  termsVersion!: string;

  /** Orden de llegada. Lo escribe el repositorio con el instante que le da el caso de uso. */
  @Column('timestamptz', { name: 'enqueued_at' })
  enqueuedAt!: Date;

  /** La junta que nació con esta espera; `NULL` mientras espera y si se liberó. */
  @Column({ type: 'uuid', name: 'circle_id', nullable: true })
  circleId!: string | null;

  @Column('timestamptz', { name: 'converted_at', nullable: true })
  convertedAt!: Date | null;

  @Column('timestamptz', { name: 'released_at', nullable: true })
  releasedAt!: Date | null;

  @Column({ type: 'varchar', name: 'release_reason', length: 20, nullable: true })
  releaseReason!: QueueReleaseReason | null;
}
