import { type ExchangeRates } from '../../domain/value-objects/exchange-rates';

/**
 * Monedas de operación (pending-scope M1, M2 y M6).
 *
 * El paquete entero se resuelve por vigencia desde COPAYNI-167: lo entrega
 * `CURRENCIES_RESOLVER`, en el módulo de parámetros. Antes lo construía un proveedor `@Global()`
 * sincrónico al arrancar, de modo que abrir una moneda o corregir un tipo de cambio no se notaba
 * hasta el despliegue siguiente. Aquí solo queda la forma, que es de la capa de aplicación.
 */
export interface CurrencySettings {
  /** La moneda oficial (`DEFAULT_CURRENCY`): PEN. */
  readonly official: string;
  /** Monedas en las que se puede abrir un Game'ya; la oficial va primero. */
  readonly supported: readonly string[];
  /** Tipos de cambio fijos frente a la oficial. */
  readonly rates: ExchangeRates;
}
