import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

import { type CircleAlternative } from '../../../application/use-cases/list-circle-alternatives.use-case';
import { CADENCE_IDS, type CadenceId } from '../../../domain/value-objects/cadence';
import { MoneyResponse } from './join-config.response';

export class AlternativesQuery {
  @ApiProperty({ example: 3000000, description: 'Payout elegido, en unidades menores' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  payoutAmount!: number;

  @ApiProperty({
    example: 10,
    description: 'La duración que se pidió y no existe. Las alternativas son las **demás**',
  })
  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(120)
  months!: number;

  @ApiProperty({
    required: false,
    example: 'PEN',
    description:
      "Moneda del Game'ya (ISO 4217), una de join-config.currencies; la oficial si falta",
  })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiProperty({
    required: false,
    enum: CADENCE_IDS,
    description:
      'Frecuencia pedida (COPAYNI-116). La mensual si falta. Las alternativas son siempre de ' +
      'esta misma frecuencia: lo que cambia es la duración',
  })
  @IsOptional()
  @IsIn(CADENCE_IDS)
  cadence?: CadenceId;
}

export class AlternativeResponse {
  @ApiProperty({ format: 'uuid', description: 'La junta abierta a la que se puede entrar' })
  circleId!: string;

  @ApiProperty({ type: MoneyResponse, description: 'El mismo pozo que se pidió' })
  payout!: MoneyResponse;

  @ApiProperty({ example: 12, deprecated: true, description: 'Alias de turns' })
  months!: number;

  @ApiProperty({
    example: 12,
    description: 'Turnos de esta junta: su duración, distinta de la pedida',
  })
  turns!: number;

  @ApiProperty({
    type: MoneyResponse,
    description:
      'Cuota base de **esta** junta (pozo ÷ sus turnos), no la de la duración pedida. Es lo que ' +
      'hay que mostrar: cambiar de duración cambia la cuota, y enseñar la original sería ' +
      'ofrecer algo distinto de lo que se va a pagar',
  })
  baseInstallment!: MoneyResponse;

  @ApiProperty({ enum: CADENCE_IDS, description: 'La frecuencia pedida; todas la comparten' })
  cadence!: CadenceId;

  @ApiProperty({ example: 'Mes', description: 'Cómo se llama un turno: Mes, Quincena o Semana' })
  unit!: string;

  @ApiProperty({ example: '2027-01', description: 'Mes de inicio de esa junta' })
  startsOn!: string;

  @ApiProperty({ example: '2027-01-01', description: 'Fecha real del primer turno (YYYY-MM-DD)' })
  startsOnDate!: string;

  @ApiProperty({
    example: 2,
    description:
      'Integrantes que le faltan para arrancar. Es el orden de la lista, de menos a más: entrar ' +
      'en la que menos le falta es lo que hace que una junta arranque',
  })
  missingMembers!: number;
}

/** Contrato `GET /v1/circles/alternatives` (docs/api/circles.md). */
export class AlternativesResponse {
  @ApiProperty({
    type: [AlternativeResponse],
    description:
      'De la que menos integrantes le faltan a la que más; entre iguales, la más antigua. Vacía ' +
      'si no hay ninguna junta abierta de ese monto en otra duración, y entonces el flujo sigue ' +
      'como hasta ahora: abrir una nueva o esperar en la cola',
  })
  alternatives!: AlternativeResponse[];

  static from(alternatives: readonly CircleAlternative[]): AlternativesResponse {
    return {
      alternatives: alternatives.map(({ circleId, terms, missingMembers, installment }) => ({
        circleId,
        payout: MoneyResponse.from(terms.payout),
        months: terms.months,
        turns: terms.turns,
        baseInstallment: MoneyResponse.from(installment),
        cadence: terms.cadence.id,
        unit: terms.cadence.turnLabel(),
        startsOn: terms.startsOnPeriod.toString(),
        startsOnDate: terms.startsOn.toString(),
        missingMembers,
      })),
    };
  }
}
