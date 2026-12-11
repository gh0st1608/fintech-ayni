import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { type MyCirclesPage } from '../../../application/use-cases/list-my-circles.use-case';
import { SLOT_TYPES, type SlotType } from '../../../domain/services/slot-pricing';
import { CADENCE_IDS, type CadenceId } from '../../../domain/value-objects/cadence';
import {
  CIRCLE_VISIBILITIES,
  type CircleVisibility,
} from '../../../domain/value-objects/circle-visibility';
import { MoneyResponse } from './join-config.response';

const STATUSES = ['active', 'finished'] as const;

export class MyCirclesQuery {
  @ApiProperty({ enum: STATUSES })
  @IsIn(STATUSES)
  status!: (typeof STATUSES)[number];

  @ApiPropertyOptional({ description: 'nextCursor de la página anterior' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class MyCircleResponse {
  @ApiProperty({ format: 'uuid' })
  circleId!: string;

  @ApiProperty({ enum: STATUSES })
  status!: (typeof STATUSES)[number];

  @ApiProperty({ type: MoneyResponse })
  payout!: MoneyResponse;

  @ApiProperty({ example: 10 })
  months!: number;

  @ApiProperty({
    enum: CADENCE_IDS,
    description:
      'Frecuencia de los turnos. Sin ella la lista no puede nombrar la cuota ni la duración: ' +
      '`months` son turnos, no meses calendario (COPAYNI-120)',
  })
  cadence!: CadenceId;

  @ApiProperty({ example: '2026-11', description: 'Primer mes (YYYY-MM)' })
  startsOn!: string;

  @ApiProperty({
    example: '2026-11-01',
    description:
      'Fecha real del primer turno (YYYY-MM-DD). En cadencia mensual es el día 1 y coincide ' +
      'con startsOn; en las demás es el día que toca, y startsOn solo da su mes (COPAYNI-106).',
  })
  startsOnDate!: string;

  @ApiProperty({ example: '2027-08', description: 'Último mes (YYYY-MM)' })
  endsOn!: string;

  @ApiProperty({ example: 3, description: 'Slot del usuario: 1 = cobra el primer mes' })
  position!: number;

  @ApiProperty({ example: '2027-01', description: 'Mes de cobro del usuario (YYYY-MM)' })
  payoutPeriod!: string;

  @ApiProperty({ enum: SLOT_TYPES })
  type!: SlotType;

  @ApiProperty({ type: [MoneyResponse], description: 'Una cuota por mes del círculo, en orden' })
  installments!: MoneyResponse[];

  @ApiProperty({ type: MoneyResponse, description: 'Admin Fees del slot' })
  adminFee!: MoneyResponse;

  @ApiProperty({ type: MoneyResponse, description: 'Lo que recibe en su mes de cobro' })
  netPayout!: MoneyResponse;

  @ApiProperty({ format: 'date-time' })
  joinedAt!: string;

  @ApiProperty({ description: 'Expulsado por impago (COPAYNI-57); se lista con `finished`' })
  expelled!: boolean;

  @ApiProperty({
    enum: CIRCLE_VISIBILITIES,
    description:
      'Si a la junta se llega por el pool público o solo por invitación (COPAYNI-160). Las ' +
      'anteriores a la columna son `public`, que es lo que eran',
  })
  visibility!: CircleVisibility;
}

/** Contrato `GET /v1/me/circles` (docs/api/circles.md). */
export class MyCirclesResponse {
  @ApiProperty({ type: [MyCircleResponse] })
  items!: MyCircleResponse[];

  @ApiProperty({ type: String, nullable: true, description: 'null si no hay más páginas' })
  nextCursor!: string | null;

  static from({ items, nextCursor }: MyCirclesPage): MyCirclesResponse {
    return {
      items: items.map(({ circleId, status, terms, quote, joinedAt, expelled, visibility }) => ({
        circleId,
        status,
        payout: MoneyResponse.from(terms.payout),
        months: terms.months,
        cadence: terms.cadence.id,
        startsOn: terms.startsOnPeriod.toString(),
        startsOnDate: terms.startsOn.toString(),
        endsOn: terms.endsOn.toString(),
        position: quote.position,
        payoutPeriod: quote.payoutPeriod.toString(),
        type: quote.type,
        installments: quote.installments.map((installment) => MoneyResponse.from(installment)),
        adminFee: MoneyResponse.from(quote.adminFee),
        netPayout: MoneyResponse.from(quote.netPayout),
        joinedAt: joinedAt.toISOString(),
        expelled,
        visibility,
      })),
      nextCursor,
    };
  }
}
