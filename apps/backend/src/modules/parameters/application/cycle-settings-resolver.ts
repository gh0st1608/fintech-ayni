import { Inject, Injectable } from '@nestjs/common';

import {
  type CircleCycleSettings,
  delinquencyByCadenceFrom,
} from '../../circles/application/use-cases/cycle-settings';
import { type CircleTermsSettings } from '../../circles/application/use-cases/circle-terms';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const CYCLE_SETTINGS_RESOLVER = Symbol('CYCLE_SETTINGS_RESOLVER');
export const CIRCLE_TERMS_RESOLVER = Symbol('CIRCLE_TERMS_RESOLVER');

export interface CycleSettingsResolverPort {
  /** La configuración del motor de ciclo vigente hoy. */
  current(): Promise<CircleCycleSettings>;
}

export interface CircleTermsResolverPort {
  /** La versión de condiciones vigente hoy. */
  current(): Promise<CircleTermsSettings>;
}

/**
 * La configuración del motor de ciclo **vigente** (COPAYNI-133, paso 3: grupo B del catálogo).
 *
 * Es el grupo que el catálogo define como «lo relee el motor»: el día de cobro, los días para
 * responder una propuesta, la parte de las Admin Fees que va al fondo y la morosidad por cadencia.
 * Antes se construía al arrancar, así que publicar cualquiera de ellos no tenía efecto hasta el
 * despliegue siguiente, que es exactamente lo que la épica viene a arreglar.
 *
 * **Lo que esto no mueve**: la morosidad de una junta que ya aporta. Esa se congeló en la junta al
 * empezar (COPAYNI-130) y el motor la lee de sus columnas; lo que se resuelve aquí es el respaldo
 * para una junta que todavía no la tiene congelada, que es la que va a arrancar después. La
 * frontera la comprueba el juego de datos de referencia de COPAYNI-138.
 *
 * `timeZone` sale del mismo sitio por uniformidad, aunque no se pueda publicar: su definición es
 * `editable: false` —cambiarla movería toda fecha ya calculada— así que el puerto siempre devuelve
 * el valor del entorno y resolverlo aquí no cambia nada.
 */
@Injectable()
export class CycleSettingsResolver implements CycleSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<CircleCycleSettings> {
    const [
      dueDay,
      timeZone,
      startApprovalDays,
      graceDays,
      lateFeeBps,
      refundPenaltyBps,
      graceByCadence,
      lateFeeByCadence,
      fundFeeShareBps,
    ] = await Promise.all([
      this.parameters.integerOf('CIRCLE_INSTALLMENT_DUE_DAY'),
      this.parameters.valueOf('BUSINESS_TIME_ZONE'),
      this.parameters.integerOf('CIRCLE_START_APPROVAL_DAYS'),
      this.parameters.integerOf('DELINQUENCY_GRACE_DAYS'),
      this.parameters.integerOf('LATE_FEE_BPS'),
      this.parameters.integerOf('EXPULSION_REFUND_PENALTY_BPS'),
      this.parameters.listOf('DELINQUENCY_GRACE_DAYS_BY_CADENCE'),
      this.parameters.listOf('LATE_FEE_BPS_BY_CADENCE'),
      this.parameters.integerOf('GUARANTEE_FUND_FEE_SHARE_BPS'),
    ]);
    return {
      dueDay,
      timeZone,
      startApprovalDays,
      delinquency: { graceDays, lateFeeBps, refundPenaltyBps },
      // La validación de entorno ya garantizó que toda cadencia habilitada tiene las suyas, y la
      // de una propuesta vuelve a comprobarlo antes de publicar (COPAYNI-135 y 137).
      delinquencyByCadence: delinquencyByCadenceFrom({
        graceDays: graceByCadence,
        lateFeeBps: lateFeeByCadence,
        refundPenaltyBps,
      }),
      fundFeeShareBps,
    };
  }
}

/**
 * La versión de condiciones vigente (COPAYNI-133). Es la que se estampa en el documento que se
 * firma al unirse: una vez firmado queda en su fila, así que publicar una versión nueva alcanza a
 * quien se una después y no reescribe ningún contrato.
 */
@Injectable()
export class CircleTermsResolver implements CircleTermsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<CircleTermsSettings> {
    return { version: await this.parameters.valueOf('CIRCLE_TERMS_VERSION') };
  }
}
