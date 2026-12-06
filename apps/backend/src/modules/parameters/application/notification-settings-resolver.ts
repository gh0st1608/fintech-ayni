import { Inject, Injectable } from '@nestjs/common';

import { type NotificationSettings } from '../../notifications/application/notifications.ports';
import { dueSoonByCadenceFrom } from '../../notifications/domain/due-soon-lead';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const NOTIFICATION_SETTINGS_RESOLVER = Symbol('NOTIFICATION_SETTINGS_RESOLVER');

export interface NotificationSettingsResolverPort {
  /** La antelación de los recordatorios vigente hoy. */
  current(): Promise<NotificationSettings>;
}

/**
 * La antelación de los recordatorios de cuota **vigente** (COPAYNI-133, paso 3).
 *
 * Es puerta de entrada en el sentido que importa: la notificación se **proyecta** cada vez que
 * corre la sincronización, así que cambiar la antelación cambia qué avisos se generan desde la
 * vigencia y no reescribe ninguno de los que ya están en la bandeja de nadie. Antes se construía
 * al arrancar, así que mover la antelación no se notaba hasta el despliegue siguiente.
 *
 * El invariante que la gobierna —avisar antes de que venza el turno anterior— lo comprueba
 * `assertDueSoonByCadence`, el mismo que corre al arrancar y al validar una propuesta.
 */
@Injectable()
export class NotificationSettingsResolver implements NotificationSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<NotificationSettings> {
    const [dueSoonDays, byCadence, timeZone] = await Promise.all([
      this.parameters.integerOf('NOTIFICATION_DUE_SOON_DAYS'),
      this.parameters.listOf('NOTIFICATION_DUE_SOON_DAYS_BY_CADENCE'),
      this.parameters.valueOf('BUSINESS_TIME_ZONE'),
    ]);
    return {
      dueSoonDays,
      dueSoonDaysByCadence: dueSoonByCadenceFrom(byCadence),
      timeZone,
    };
  }
}
