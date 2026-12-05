import { Inject, Injectable } from '@nestjs/common';

import { type ReferralSettings } from '../../referrals/application/ports/referral-repository.port';
import { Money } from '../../../shared/domain/value-objects/money';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const REFERRAL_SETTINGS_RESOLVER = Symbol('REFERRAL_SETTINGS_RESOLVER');

export interface ReferralSettingsResolverPort {
  /** Las reglas de referidos vigentes hoy. */
  current(): Promise<ReferralSettings>;
}

/**
 * Las reglas de referidos **vigentes**, resueltas por el puerto de parámetros (COPAYNI-133, paso
 * 3). Antes se construían al arrancar, así que subir el beneficio no se notaba hasta desplegar.
 *
 * El beneficio ya ganado no pasa por aquí: al reclamar un código se copia el importe a
 * `referrals.reward_amount` (COPAYNI-130), y lo ganado se suma de esas filas. Así que un cambio
 * alcanza a quien reclame después, y lo que se le muestra a alguien antes de reclamar es lo que de
 * verdad va a recibir.
 */
@Injectable()
export class ReferralSettingsResolver implements ReferralSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<ReferralSettings> {
    const [reward, currency, maxRewardedInvites, linkBaseUrl] = await Promise.all([
      this.parameters.integerOf('REFERRAL_REWARD_AMOUNT'),
      this.parameters.valueOf('DEFAULT_CURRENCY'),
      this.parameters.integerOf('REFERRAL_MAX_REWARDED_INVITES'),
      this.parameters.valueOf('REFERRAL_LINK_BASE_URL'),
    ]);
    return { reward: Money.of(reward, currency), maxRewardedInvites, linkBaseUrl };
  }
}
