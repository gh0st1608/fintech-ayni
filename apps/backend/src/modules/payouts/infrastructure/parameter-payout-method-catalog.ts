import { Inject, Injectable } from '@nestjs/common';

import {
  BUSINESS_PARAMETERS,
  type BusinessParametersPort,
} from '../../parameters/application/ports';
import { type PayoutMethodCatalogPort } from '../application/ports/payout.ports';
import { PayoutMethodCatalog, payoutMethodTypeOf } from '../domain/payout-method';

/**
 * Catálogo de métodos de cobro **vigente** (COPAYNI-133, paso 3), mientras no haya proveedores
 * (T5). Antes se armaba en el constructor desde `PAYOUT_*` del entorno, así que retirar un método
 * desde el back-office no se notaba hasta el despliegue siguiente.
 *
 * Es puerta de entrada y por eso es seguro releerlo: gobierna qué se **ofrece** a quien elige
 * ahora, y lo que alguien ya eligió vive en su fila de `payout_methods`. Retirar un método no deja
 * a nadie sin el suyo; deja de ofrecerse, y la siguiente validación dirá que no está disponible.
 *
 * Se arma en cada consulta en lugar de cachearse aquí: las tres claves salen de la misma consulta
 * ya cacheada por fecha de negocio, así que el coste es armar tres objetos.
 */
@Injectable()
export class ParameterPayoutMethodCatalog implements PayoutMethodCatalogPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async forUser(): Promise<PayoutMethodCatalog> {
    const [types, unavailable, noCharge] = await Promise.all([
      this.parameters.listOf('PAYOUT_METHODS'),
      this.parameters.listOf('PAYOUT_METHODS_UNAVAILABLE'),
      this.parameters.listOf('PAYOUT_METHODS_NO_CHARGE'),
    ]);
    return PayoutMethodCatalog.create(
      types.map((type) => ({
        type: payoutMethodTypeOf(type),
        available: !unavailable.includes(type),
        badges: noCharge.includes(type) ? (['no_charge'] as const) : [],
        // Ningún método de Perú tiene tope por payout; el campo queda para el contrato.
        limit: null,
      })),
    );
  }
}
