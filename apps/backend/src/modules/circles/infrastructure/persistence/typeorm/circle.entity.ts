import { Column, CreateDateColumn, Entity, OneToMany, PrimaryColumn } from 'typeorm';

import { type CycleState } from '../../../domain/entities/circle-cycle';
import { type CadenceId } from '../../../domain/value-objects/cadence';
import { type CircleVisibility } from '../../../domain/value-objects/circle-visibility';
import { CircleMembershipEntity } from './circle-membership.entity';

/** bigint llega como string desde pg; los montos en céntimos caben en un entero seguro. */
export const bigintToNumber = {
  to: (value: number): number => value,
  from: (value: string): number => Number(value),
};

@Entity({ name: 'circles' })
export class CircleEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('bigint', { name: 'payout_amount', transformer: bigintToNumber })
  payoutAmount!: number;

  @Column('char', { length: 3 })
  currency!: string;

  /** Número de turnos, y por tanto de puestos. Se llamaba `months` (COPAYNI-109). */
  @Column('smallint')
  turns!: number;

  /** Cada cuánto le toca un turno (COPAYNI-100). `monthly` en todos los anteriores. */
  @Column({ type: 'varchar', length: 16 })
  cadence!: CadenceId;

  /** Fecha real de arranque; día 1 del mes en cadencia mensual (COPAYNI-106). */
  @Column('date', { name: 'starts_on' })
  startsOn!: string;

  /** Estado del ciclo mensual (COPAYNI-56); lo escribe el repositorio del ciclo. */
  @Column({ type: 'varchar', name: 'cycle_state', insert: false, update: false })
  cycleState!: CycleState;

  /**
   * Quién puede llegar a la junta sin invitación (COPAYNI-160). `public` en todas las anteriores
   * a la columna, por el valor por omisión de la migración.
   */
  @Column({ type: 'varchar', length: 16 })
  visibility!: CircleVisibility;

  /**
   * Quién originó la junta (COPAYNI-152). `null` en las creadas antes de registrarlo y en las que
   * llegan por el camino de compatibilidad, que no declara intención.
   */
  @Column({ type: 'uuid', name: 'originated_by', nullable: true })
  originatedBy!: string | null;

  /**
   * La morosidad que la junta fijó al empezar a aportar (COPAYNI-130). `null` mientras no la fijó.
   *
   * Solo de lectura: las escribe el repositorio del ciclo con `COALESCE`, que es lo que garantiza
   * que la primera corrida las fije y ninguna posterior las toque. Se leen aquí porque el pagaré
   * tiene que declarar la que rige (COPAYNI-165), y el `CHECK` de la migración garantiza que las
   * tres estén o falten juntas.
   */
  @Column({
    type: 'smallint',
    name: 'delinquency_grace_days',
    nullable: true,
    insert: false,
    update: false,
  })
  delinquencyGraceDays!: number | null;

  @Column({
    type: 'integer',
    name: 'delinquency_late_fee_bps',
    nullable: true,
    insert: false,
    update: false,
  })
  delinquencyLateFeeBps!: number | null;

  @Column({
    type: 'integer',
    name: 'delinquency_refund_penalty_bps',
    nullable: true,
    insert: false,
    update: false,
  })
  delinquencyRefundPenaltyBps!: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @OneToMany(() => CircleMembershipEntity, (membership) => membership.circle)
  memberships?: CircleMembershipEntity[];
}
