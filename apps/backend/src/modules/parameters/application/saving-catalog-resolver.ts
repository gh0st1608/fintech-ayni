import { Inject, Injectable } from '@nestjs/common';

import { parseCashback, parsePlans, SavingCatalog } from '../../savings/domain/saving-catalog';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const SAVING_CATALOG_RESOLVER = Symbol('SAVING_CATALOG_RESOLVER');

export interface SavingCatalogResolverPort {
  /** El catálogo de ahorro vigente hoy. */
  current(): Promise<SavingCatalog>;
}

/**
 * El catálogo de ahorro **vigente**, resuelto por el puerto de parámetros (COPAYNI-133, paso 3).
 *
 * Antes se construía una vez al arrancar, así que publicar un plan nuevo o cambiar el cashback no
 * se notaba hasta el despliegue siguiente. Ahora se pide cada vez que hay que listar, cotizar o
 * suscribir.
 *
 * Quien ya está suscrito no pasa por aquí: el cashback se copió a `cashback_amount` al confirmar
 * (COPAYNI-130), y lo que se le muestra y se le paga sale de su fila, no de este catálogo. Esa es
 * la frontera que hace seguro releer: un cambio alcanza a quien se suscriba después.
 *
 * No cachea por su cuenta: `BusinessParametersService` ya cachea el catálogo por fecha de negocio
 * y lo invalida al publicar.
 */
@Injectable()
export class SavingCatalogResolver implements SavingCatalogResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<SavingCatalog> {
    const [plans, currency, max, cashback] = await Promise.all([
      this.parameters.valueOf('SAVING_PLANS'),
      this.parameters.valueOf('DEFAULT_CURRENCY'),
      this.parameters.integerOf('SAVING_PROGRAM_MAX'),
      this.parameters.valueOf('SAVING_CASHBACK_BPS'),
    ]);
    return SavingCatalog.create({
      // El techo del programa recorta el catálogo, no lo valida: un plan por encima del límite
      // deja de ofrecerse, que es lo que hacía la fábrica del módulo.
      plans: parsePlans(plans, currency).filter(({ target }) => target.amount <= max),
      cashbackBps: parseCashback(cashback),
    });
  }
}
