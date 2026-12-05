import { Inject, Injectable } from '@nestjs/common';

import {
  CURRENCIES,
  type CurrencySettings,
} from '../../../shared/application/ports/currencies.port';
import { Money } from '../../../shared/domain/value-objects/money';
import {
  BUSINESS_PARAMETERS,
  type BusinessParametersPort,
} from '../../parameters/application/ports';
import { KYC_STATUS, type KycStatusPort } from './ports';

/**
 * Límite mensual de pay-in **vigente** (pending-scope R5, provisional; COPAYNI-133, paso 3): con
 * un comprobante de ingresos aprobado, `PAYIN_LIMIT_INCOME_SHARE_BPS` del ingreso; sin él,
 * `JOIN_MONTHLY_PAYIN_LIMIT` (0 = sin límite). Lo usan el perfil y la unión a un círculo.
 *
 * Es puerta de entrada y por eso es seguro releerlo: el límite se comprueba **al unirse** y nadie
 * lleva uno congelado, así que bajarlo alcanza a la siguiente unión de cualquiera y no toca nada
 * de una junta en curso. Antes se leía en el constructor, así que ajustar el límite desde el
 * back-office no habría tenido efecto hasta el despliegue siguiente.
 *
 * La moneda sale de `CURRENCIES` y no de `DEFAULT_CURRENCY` directamente: es el mismo valor, pero
 * ahí ya estaba abstraída, y es una de las dos claves que no se publican —cambiarla reinterpreta
 * todo importe guardado—, así que leerla del arranque es lo correcto.
 */
@Injectable()
export class KycPayInLimit {
  constructor(
    @Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort,
    @Inject(CURRENCIES) private readonly currencies: CurrencySettings,
    @Inject(KYC_STATUS) private readonly kyc: KycStatusPort,
  ) {}

  async monthlyLimitFor(userId: string): Promise<Money | null> {
    const [income, fallback, shareBps] = await Promise.all([
      this.kyc.approvedMonthlyIncome(userId),
      this.parameters.integerOf('JOIN_MONTHLY_PAYIN_LIMIT'),
      this.parameters.integerOf('PAYIN_LIMIT_INCOME_SHARE_BPS'),
    ]);
    if (income) return income.percentage(shareBps);
    return fallback > 0 ? Money.of(fallback, this.currencies.official) : null;
  }
}
