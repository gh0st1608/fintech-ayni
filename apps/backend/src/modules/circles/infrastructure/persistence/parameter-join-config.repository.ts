import { Inject, Injectable } from '@nestjs/common';

import {
  CURRENCIES_RESOLVER,
  type CurrenciesResolverPort,
} from '../../../parameters/application/currencies-resolver';
import { Money } from '../../../../shared/domain/value-objects/money';
import { DomainError } from '../../../../shared/errors/app-error';
import {
  BUSINESS_PARAMETERS,
  type BusinessParametersPort,
} from '../../../parameters/application/ports';
import {
  CurrencyNotSupportedError,
  type JoinConfigRepositoryPort,
} from '../../application/ports/join-config-repository.port';
import { JoinConfig } from '../../domain/entities/join-config';
import { PayoutRange } from '../../domain/value-objects/payout-range';

/** Las duraciones ofrecidas, que la versión guarda como lista de texto. */
const turnsFrom = (values: readonly string[]): number[] =>
  values.map((value) => {
    const turns = Number(value);
    if (!Number.isInteger(turns)) {
      throw new DomainError(
        'INVALID_CIRCLE_DURATION_OPTIONS',
        `${value} no es un número de turnos`,
      );
    }
    return turns;
  });

/**
 * Montos y duraciones de unión **vigentes** (COPAYNI-133, paso 3), mientras no exista una tabla
 * propia (spike COPAYNI-11). Todavía no hay límite por usuario (pending-scope R5):
 * `userPayoutLimit` es null.
 *
 * Es el paquete de puerta de entrada más grande del catálogo —siete claves— y es seguro releerlo
 * porque gobierna lo que se **ofrece**: una junta ya abierta lleva sus condiciones en `circles`, y
 * cambiar el rango o las duraciones solo cambia lo que se puede elegir a partir de la vigencia.
 * Antes se construía al arrancar, así que abrir una duración nueva no se notaba hasta desplegar.
 *
 * **Lo que esto cambió de sitio, y hay que saberlo**: antes un rango imposible impedía iniciar la
 * API, porque `PayoutRange.create` corría en el constructor. Esa reja no se perdió, se movió a
 * donde sirve para las dos vías: `assertPayoutRange` en la validación de entorno, que es la misma
 * que evalúa `validateParameterChange` antes de publicar (COPAYNI-135). Así el arranque sigue
 * fallando con un rango imposible **y** además ya no se puede aprobar uno.
 *
 * Los montos se configuran en la moneda oficial; los de cada otra moneda admitida son sus
 * equivalentes con el tipo de cambio fijo (pending-scope M6). Se convierte solo a la moneda que se
 * pide, en lugar de precalcular el mapa de todas: las siete claves salen de una consulta ya
 * cacheada por fecha de negocio, así que lo que queda por hacer es construir unos objetos.
 */
@Injectable()
export class ParameterJoinConfigRepository implements JoinConfigRepositoryPort {
  constructor(
    @Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort,
    @Inject(CURRENCIES_RESOLVER) private readonly currencies: CurrenciesResolverPort,
  ) {}

  async getForUser(_userId: string, requested?: string): Promise<JoinConfig> {
    /*
     * Las monedas **vigentes** (COPAYNI-167), no las del arranque. Es lo que hace que abrir una
     * moneda o corregir un tipo de cambio se note desde su vigencia: antes, publicar
     * `SUPPORTED_CURRENCIES` no habilitaba nada hasta el despliegue siguiente.
     *
     * La moneda pedida ya no puede ser un valor por defecto del parámetro —la oficial es ahora
     * una promesa—, así que llega opcional y se resuelve aquí.
     */
    const [{ official, supported, rates }, min, max, step, savingProgramMax, turnsMin, turnsMax] =
      await Promise.all([
        this.currencies.current(),
        this.parameters.integerOf('JOIN_PAYOUT_MIN'),
        this.parameters.integerOf('JOIN_PAYOUT_MAX'),
        this.parameters.integerOf('JOIN_PAYOUT_STEP'),
        this.parameters.integerOf('SAVING_PROGRAM_MAX'),
        this.parameters.optionalIntegerOf('CIRCLE_TURNS_MIN'),
        this.parameters.optionalIntegerOf('CIRCLE_TURNS_MAX'),
      ]);
    const currency = requested ?? official;
    if (!supported.includes(currency)) throw new CurrencyNotSupportedError();
    const money = (amount: number) => Money.of(amount, official);
    /*
     * El rango de turnos manda cuando está configurado; si no, la lista cerrada de siempre
     * (COPAYNI-125). `CIRCLE_DURATION_OPTIONS` se lee **solo** en esa rama, igual que antes: con
     * el rango puesto la lista puede no existir, y pedirla en el `Promise.all` la haría
     * obligatoria. La validación garantiza que los dos extremos del rango van juntos.
     */
    const duration =
      turnsMin !== undefined && turnsMax !== undefined
        ? { turnRange: { min: turnsMin, max: turnsMax } }
        : {
            durationOptions: turnsFrom(await this.parameters.listOf('CIRCLE_DURATION_OPTIONS')),
          };
    const base = JoinConfig.create({
      payoutRange: PayoutRange.create({ min: money(min), max: money(max), step: money(step) }),
      savingProgramMax: money(savingProgramMax),
      userPayoutLimit: null,
      ...duration,
    });
    return base.convertedTo(currency, rates);
  }
}
