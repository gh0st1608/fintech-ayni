import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Una invitación a una junta privada (COPAYNI-161): una por persona y de un solo uso.
 *
 * No guarda la caducidad: una invitación vence cuando empieza su junta, y esa fecha está en
 * `circles`. Copiarla aquí dejaría dos verdades que pueden discrepar.
 */
@Entity({ name: 'circle_invitations' })
export class CircleInvitationEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'circle_id' })
  circleId!: string;

  @Column('varchar', { length: 8 })
  code!: string;

  /** El nombre que escribió quien invita; solo él lo ve. */
  @Column('varchar', { length: 60 })
  label!: string;

  @Column('uuid', { name: 'invited_by' })
  invitedBy!: string;

  @Column('timestamptz', { name: 'created_at' })
  createdAt!: Date;

  @Column('timestamptz', { name: 'revoked_at', nullable: true })
  revokedAt!: Date | null;

  @Column('uuid', { name: 'accepted_by', nullable: true })
  acceptedBy!: string | null;

  @Column('timestamptz', { name: 'accepted_at', nullable: true })
  acceptedAt!: Date | null;

  /** Cuándo la rechazó quien la recibió (COPAYNI-162): la fecha, sin quién. */
  @Column('timestamptz', { name: 'declined_at', nullable: true })
  declinedAt!: Date | null;
}
