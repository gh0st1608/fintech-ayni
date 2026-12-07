import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

import { type CircleQueueResult } from '../../../application/use-cases/circle-queue.use-cases';
import {
  QUEUE_OUTCOMES,
  type QueueOutcome,
} from '../../../application/ports/circle-queue-repository.port';
import { SLOT_TYPES, type SlotType } from '../../../domain/services/slot-pricing';
import { CADENCE_IDS, type CadenceId } from '../../../domain/value-objects/cadence';
import { MoneyResponse } from './join-config.response';

export class JoinCircleQueueRequest {
  @ApiProperty({ example: 3000000, description: 'Payout elegido, en unidades menores' })
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  payoutAmount!: number;

  @ApiProperty({
    example: 10,
    description: 'Turnos: una de las duraciones que ofreció installment-options',
  })
  @IsInt()
  @Min(2)
  @Max(120)
  months!: number;

  @ApiProperty({
    required: false,
    enum: CADENCE_IDS,
    description: 'Frecuencia de los turnos; la mensual si falta. Tiene que estar habilitada',
  })
  @IsOptional()
  @IsIn(CADENCE_IDS)
  cadence?: CadenceId;

  @ApiProperty({ example: 3, description: 'Turno elegido: 1 = cobra el primer turno' })
  @IsInt()
  @Min(1)
  @Max(120)
  position!: number;

  @ApiProperty({
    required: false,
    example: 'PEN',
    description:
      'Moneda de la junta (ISO 4217), una de join-config.currencies; la oficial si falta',
  })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiProperty({
    example: '2026-11',
    description: 'Versión de los términos aceptada (termsVersion de join-config)',
  })
  @IsString()
  @Matches(/^[\w.-]{1,32}$/)
  termsVersion!: string;
}

/** Contrato de los tres endpoints de la cola (docs/api/circles.md, COPAYNI-157). */
export class CircleQueueResponse {
  @ApiProperty({
    enum: QUEUE_OUTCOMES,
    description:
      'waiting: sigue en la cola. born: la cola se completó y la junta ya existe, con esta ' +
      'persona como miembro. released: la espera se liberó (salió, o al nacer la junta ya no ' +
      'cumplía los requisitos)',
  })
  status!: QueueOutcome;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'La junta que nació con esta espera; null mientras no exista',
  })
  circleId!: string | null;

  @ApiProperty({ example: 3 })
  position!: number;

  @ApiProperty({
    example: 4,
    description: 'Esperas que faltan para que la junta nazca; 0 cuando ya nació o se liberó',
  })
  missing!: number;

  @ApiProperty({
    type: [Number],
    example: [1, 5, 7],
    description: 'Turnos de la cesta que nadie ha reservado todavía',
  })
  availablePositions!: number[];

  @ApiProperty({ type: MoneyResponse })
  payout!: MoneyResponse;

  @ApiProperty({ example: 10, description: 'Turnos de la junta' })
  turns!: number;

  @ApiProperty({ enum: CADENCE_IDS })
  cadence!: CadenceId;

  @ApiProperty({
    description:
      'true mientras se espera: la fecha de arranque y el precio son los que tendría la junta ' +
      'si naciera hoy, y se fijan de verdad al nacer. false cuando ya nació, y entonces son los ' +
      'de la junta y el precio congelado de su membresía',
  })
  indicative!: boolean;

  @ApiProperty({ example: '2026-12', description: 'Mes de arranque' })
  startsOn!: string;

  @ApiProperty({ example: '2026-12-01', description: 'Fecha real del primer turno' })
  startsOnDate!: string;

  @ApiProperty({ example: '2027-09-01', description: 'Día real del último turno' })
  endsOnDate!: string;

  @ApiProperty({ example: '2027-02', description: 'Mes de cobro del turno elegido' })
  payoutPeriod!: string;

  @ApiProperty({ enum: SLOT_TYPES })
  type!: SlotType;

  @ApiProperty({ type: [MoneyResponse], description: 'Una cuota por turno, en orden' })
  installments!: MoneyResponse[];

  @ApiProperty({ type: MoneyResponse, description: 'Lo que recibe en su turno, sin la retención' })
  netPayout!: MoneyResponse;

  @ApiProperty({
    type: MoneyResponse,
    description: 'Retención del payout que paga sus últimas cuotas (COPAYNI-60)',
  })
  retention!: MoneyResponse;

  @ApiProperty({ description: 'false si es un reintento de una espera ya creada (HTTP 200)' })
  created!: boolean;

  static from(result: CircleQueueResult): CircleQueueResponse {
    const { basket, terms, quote } = result;
    return {
      status: result.status,
      circleId: result.circleId,
      position: result.position,
      missing: result.missing,
      availablePositions: result.availablePositions,
      payout: MoneyResponse.from(basket.payout),
      turns: basket.turns,
      cadence: basket.cadence.id,
      indicative: result.status === 'waiting',
      startsOn: terms.startsOnPeriod.toString(),
      startsOnDate: terms.startsOn.toString(),
      endsOnDate: terms.endsOnDate.toString(),
      payoutPeriod: quote.payoutPeriod.toString(),
      type: quote.type,
      installments: quote.installments.map((installment) => MoneyResponse.from(installment)),
      netPayout: MoneyResponse.from(quote.netPayout),
      retention: MoneyResponse.from(quote.retention),
      created: result.created,
    };
  }
}
