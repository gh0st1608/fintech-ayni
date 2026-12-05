import { Inject, Injectable } from '@nestjs/common';

import { SlotPricing } from '../../circles/domain/services/slot-pricing';
import { SlotPricingRules } from '../../circles/domain/value-objects/slot-pricing-rules';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const SLOT_PRICING_RESOLVER = Symbol('SLOT_PRICING_RESOLVER');

export interface SlotPricingResolverPort {
  /** Las reglas de precio vigentes hoy. */
  current(): Promise<SlotPricing>;
}

/**
 * Las reglas de precio **vigentes**, resueltas por el puerto de parámetros (COPAYNI-133, paso 3).
 *
 * Antes se construían una sola vez al arrancar, así que una versión publicada no se notaba hasta
 * el despliegue siguiente. Ahora se piden cada vez que hay que **cotizar algo nuevo**.
 *
 * Quien solo lee un precio **congelado** no pasa por aquí: usa la función `quoteOf`, que no
 * depende de las reglas. Esa separación es la que hace barato este cambio y, sobre todo, la que
 * garantiza lo que COPAYNI-138 comprueba: publicar una versión no puede mover la cuota de nadie
 * que ya aceptó, porque el camino que lee su cuota no consulta estas reglas.
 *
 * No cachea nada por su cuenta: `BusinessParametersService` ya cachea el catálogo por fecha de
 * negocio y lo invalida al publicar, así que una corrida del motor sigue costando una consulta y
 * no una por junta. Construir el `SlotPricing` es aritmética sobre ocho enteros.
 */
@Injectable()
export class SlotPricingResolver implements SlotPricingResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<SlotPricing> {
    const [
      fastestShareBps,
      highestShareBps,
      maxFeeBps,
      maxDiscountBps,
      adminFeeBps,
      retentionCoverageDays,
      retentionMaxPotBps,
      adminFeeMode,
    ] = await Promise.all([
      this.parameters.integerOf('SLOT_FASTEST_SHARE_BPS'),
      this.parameters.integerOf('SLOT_HIGHEST_SHARE_BPS'),
      this.parameters.integerOf('SLOT_MAX_FEE_BPS'),
      this.parameters.integerOf('SLOT_MAX_DISCOUNT_BPS'),
      this.parameters.integerOf('ADMIN_FEE_BPS'),
      this.parameters.integerOf('PAYOUT_RETENTION_COVERAGE_DAYS'),
      this.parameters.integerOf('PAYOUT_RETENTION_MAX_POT_BPS'),
      this.parameters.valueOf('ADMIN_FEE_MODE'),
    ]);
    return new SlotPricing(
      SlotPricingRules.create({
        fastestShareBps,
        highestShareBps,
        maxFeeBps,
        maxDiscountBps,
        adminFeeBps,
        adminFeeMode: adminFeeMode as 'added_to_installments' | 'deducted_from_payout',
        retentionCoverageDays,
        retentionMaxPotBps,
      }),
    );
  }
}
