import { type LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type OriginatorProfile } from '../../domain/services/originator-policy';
import {
  type InstallmentRecord,
  paidInstallmentStreak,
} from '../../domain/services/payment-streak';
import { Cadence } from '../../domain/value-objects/cadence';
import { type MemberHistoryPort } from '../ports/member-history.port';
import { type CircleCycleSettings, delinquencyFor } from './cycle-settings';

/**
 * Perfil de originación del usuario (COPAYNI-153): su racha de pago y sus juntas terminadas.
 *
 * Las dos lecturas van en paralelo porque son independientes y están en el camino de una unión,
 * que ya hace varias consultas antes de escribir.
 *
 * La gracia que decide si una cuota se pagó a tiempo es la **vigente y la de su cadencia**. Es
 * vigente porque esto no recalcula lo que nadie firmó: decide un permiso hoy, y por eso el
 * catálogo pone estos umbrales en el grupo de puerta de entrada (COPAYNI-133). Y es la de su
 * cadencia porque la gracia mensual aplicada a una cuota semanal la daría por pagada a tiempo
 * cuando el motor de morosidad ya la había cobrado con mora.
 */
export async function originatorProfileOf(
  userId: string,
  history: MemberHistoryPort,
  settings: Pick<CircleCycleSettings, 'timeZone' | 'delinquency' | 'delinquencyByCadence'>,
  today: LocalDate,
): Promise<OriginatorProfile> {
  const [installments, completedCircles, expulsions] = await Promise.all([
    history.installmentsOf(userId, settings.timeZone),
    history.completedCirclesOf(userId),
    history.expulsionsOf(userId),
  ]);
  const graceDaysFor = (installment: InstallmentRecord): number =>
    delinquencyFor(
      settings,
      installment.cadence ? Cadence.parse(installment.cadence) : Cadence.default,
    ).graceDays;
  return {
    paidInstallments: paidInstallmentStreak(installments, today, graceDaysFor),
    completedCircles,
    expulsions,
  };
}
