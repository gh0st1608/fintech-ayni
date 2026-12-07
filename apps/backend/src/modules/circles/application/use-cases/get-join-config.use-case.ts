import { Inject, Injectable } from '@nestjs/common';

import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  type CircleAssignmentResolverPort,
} from '../../../parameters/application/circle-offer-resolvers';

import {
  CURRENCIES_RESOLVER,
  type CurrenciesResolverPort,
} from '../../../parameters/application/currencies-resolver';
import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { type JoinConfig } from '../../domain/entities/join-config';
import { Cadence, type CadenceId } from '../../domain/value-objects/cadence';
import {
  JOIN_CONFIG_REPOSITORY,
  type JoinConfigRepositoryPort,
} from '../ports/join-config-repository.port';

/** Una moneda que el usuario puede elegir, con su tipo de cambio frente a la oficial. */
export interface CurrencyOption {
  code: string;
  official: boolean;
  /** Unidades de la moneda oficial por unidad de esta (`3.75`); `1` en la oficial. */
  rateToOfficial: string;
}

/** Una frecuencia que el usuario puede elegir, con la unidad de su turno. */
export interface CadenceOption {
  id: CadenceId;
  /** Cómo se llama un turno: «Mes», «Quincena», «Semana». */
  unit: string;
  /** Días que dura un turno, aproximado en la mensual. */
  turnDays: number;
  /** true en la mensual, que es la de todas las juntas que existen. */
  default: boolean;
}

export interface JoinConfigView {
  config: JoinConfig;
  currencies: CurrencyOption[];
  /**
   * Frecuencias que se pueden elegir (COPAYNI-116): las habilitadas en el servidor **y**
   * declaradas por el cliente. Con una sola, la app no muestra el paso de frecuencia y el flujo
   * es el mensual de siempre.
   */
  cadences: CadenceOption[];
  /**
   * Cómo nace una junta nueva (COPAYNI-157): `immediate` la abre al instante, `queue` hace que la
   * persona espere en la cola de su cesta hasta que esté completa.
   *
   * Va en la configuración de la unión porque la app tiene que saber **qué botón dibujar** antes
   * de pulsarlo. Sin esto, el único modo de enterarse sería intentar abrir una junta y recibir un
   * conflicto, y entonces el usuario ya habría elegido pozo, duración y turno para nada. Sale de
   * la misma lectura que las cadencias, así que no cuesta una consulta más.
   */
  originationMode: 'immediate' | 'queue';
}

/**
 * Montos permitidos para unirse a un Game'ya o al programa de ahorro (COPAYNI-27, 28), en la
 * moneda pedida o en la oficial, y las monedas habilitadas para elegir (pending-scope M2).
 */
@Injectable()
export class GetJoinConfigUseCase {
  constructor(
    @Inject(JOIN_CONFIG_REPOSITORY)
    private readonly joinConfigs: JoinConfigRepositoryPort,
    @Inject(CURRENCIES_RESOLVER) private readonly currencies: CurrenciesResolverPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER)
    private readonly assignment: CircleAssignmentResolverPort,
  ) {}

  async execute(
    principal: Principal,
    currency?: string,
    /** Cadencias que el cliente declara soportar (COPAYNI-115); solo la mensual por defecto. */
    supportedCadences: readonly Cadence[] = [Cadence.default],
  ): Promise<JoinConfigView> {
    // Las tres lecturas **vigentes** a la vez: el rango que se puede pedir, las cadencias que se
    // pueden crear y las monedas habilitadas salen del mismo puerto y de la misma consulta
    // cacheada (COPAYNI-133 y 167). Una sola resolución por petición: la lista de monedas y los
    // tipos de cambio que se devuelven tienen que ser los mismos que se usaron para armarla.
    const [config, { cadences, originationMode }, { official, supported, rates }] =
      await Promise.all([
        this.joinConfigs.getForUser(principal.userId, currency),
        this.assignment.current(),
        this.currencies.current(),
      ]);
    return {
      config,
      currencies: supported.map((code) => ({
        code,
        official: code === official,
        rateToOfficial: rates.rateOf(code),
      })),
      // La intersección de las dos puertas: no se ofrece lo que el servidor no puede crear ni lo
      // que el cliente no sabe dibujar.
      cadences: cadences
        .filter((cadence) => supportedCadences.some((declared) => declared.equals(cadence)))
        .map((cadence) => ({
          id: cadence.id,
          unit: cadence.turnLabel(),
          turnDays: cadence.approximateTurnDays(),
          default: cadence.equals(Cadence.default),
        })),
      originationMode,
    };
  }
}
