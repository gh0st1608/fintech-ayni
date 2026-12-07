import { Inject, Injectable } from '@nestjs/common';

import { currencySettingsFrom } from '../../../shared/application/currency-settings';
import { type CurrencySettings } from '../../../shared/application/ports/currencies.port';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const CURRENCIES_RESOLVER = Symbol('CURRENCIES_RESOLVER');

export interface CurrenciesResolverPort {
  /** Las monedas de operación vigentes hoy. */
  current(): Promise<CurrencySettings>;
}

/**
 * Las monedas y sus tipos de cambio **vigentes** (COPAYNI-167).
 *
 * `SUPPORTED_CURRENCIES` y `EXCHANGE_RATES` eran las dos últimas claves de puerta de entrada que
 * seguían leyéndose del arranque, y no por una decisión: el proveedor `CURRENCIES` las entrega ya
 * construidas, de forma sincrónica, y un valor resuelto por vigencia es necesariamente una
 * promesa. Mientras fuera así, abrir una moneda o corregir un tipo de cambio no se notaba hasta el
 * despliegue siguiente.
 *
 * `official` viene del entorno y no de una versión publicada: su definición es `editable: false`
 * —cambiarla reinterpretaría todo importe guardado, así que se migra en lugar de publicarse—, de
 * modo que `valueOf` devuelve siempre el valor del arranque. Está en el paquete por uniformidad,
 * igual que `timeZone` en `CircleAssignmentResolver`: el consumidor recibe las tres de una sola
 * fuente y no tiene que saber cuál se puede publicar.
 *
 * Nada en curso consulta este paquete: una junta lleva su moneda en `circles` y una membresía su
 * precio congelado, así que publicar una versión cambia la oferta a partir de la vigencia y no
 * toca a nadie que ya aceptó. Lo que una conversión ya hizo, hecho está.
 */
@Injectable()
export class CurrenciesResolver implements CurrenciesResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<CurrencySettings> {
    const [official, supported, rates] = await Promise.all([
      this.parameters.valueOf('DEFAULT_CURRENCY'),
      this.parameters.listOf('SUPPORTED_CURRENCIES'),
      this.parameters.listOf('EXCHANGE_RATES'),
    ]);
    // Los mismos invariantes que impone el arranque: la lista tiene que incluir la oficial y toda
    // moneda admitida necesita tipo de cambio. Una propuesta que los rompa ya se rechaza al
    // validarla (COPAYNI-135); esto es la red de debajo, para una fila que llegara por otra vía.
    return currencySettingsFrom({
      DEFAULT_CURRENCY: official,
      SUPPORTED_CURRENCIES: supported,
      EXCHANGE_RATES: rates,
    });
  }
}
