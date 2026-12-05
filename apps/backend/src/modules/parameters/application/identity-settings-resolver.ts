import { Inject, Injectable } from '@nestjs/common';

import { type IdentitySettings } from '../../documents/application/identity-verification.ports';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const IDENTITY_SETTINGS_RESOLVER = Symbol('IDENTITY_SETTINGS_RESOLVER');

export interface IdentitySettingsResolverPort {
  /** Las reglas de verificación de identidad vigentes hoy. */
  current(): Promise<IdentitySettings>;
}

/**
 * Las reglas de verificación de identidad **vigentes** (COPAYNI-133, paso 3).
 *
 * Son de dominio `identity`, que el catálogo no da a finanzas a propósito: cambiar la versión del
 * consentimiento o los intentos permitidos es cumplimiento, no dinero (COPAYNI-141).
 *
 * Es puerta de entrada y la frontera está en la fila: la versión que la persona aceptó queda en
 * `identity_verifications.consent_version`, y los rechazos contados son los suyos. Así que publicar
 * una versión nueva del consentimiento obliga a aceptarla a quien empiece una verificación después
 * —que es justamente lo que se quiere de un consentimiento nuevo— y no invalida ninguna aprobada.
 *
 * `sessionTtlHours` se relee contra la fecha de creación de la sesión, así que acortarlo puede dar
 * por vencida una sesión abierta antes del cambio. Es el comportamiento correcto para un plazo de
 * un proveedor externo —la sesión de allá ya no existe— y es reversible publicando el valor
 * anterior, porque la decisión se vuelve a calcular en cada refresco.
 */
@Injectable()
export class IdentitySettingsResolver implements IdentitySettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<IdentitySettings> {
    const [consentVersion, maxRejectedAttempts, sessionTtlHours] = await Promise.all([
      this.parameters.valueOf('IDENTITY_CONSENT_VERSION'),
      this.parameters.integerOf('IDENTITY_MAX_REJECTED_ATTEMPTS'),
      this.parameters.integerOf('IDENTITY_SESSION_TTL_HOURS'),
    ]);
    return { consentVersion, maxRejectedAttempts, sessionTtlHours };
  }
}
