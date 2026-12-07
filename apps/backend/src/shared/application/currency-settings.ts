import { type CurrencySettings } from './ports/currencies.port';
import { ExchangeRates } from '../domain/value-objects/exchange-rates';

/**
 * Monedas a partir de los tres valores, vengan del entorno o de una versión publicada.
 *
 * Falla si una moneda admitida no tiene tipo de cambio, o si la lista no incluye la oficial: la
 * validación del entorno la llama al arrancar, así que la API no inicia con datos incoherentes, y
 * la misma validación vuelve a correr antes de publicar una propuesta (COPAYNI-135).
 *
 * Vive en la capa de aplicación y no junto al módulo que la cablea (COPAYNI-167) porque ahora la
 * llaman dos: el proveedor del arranque y el resolutor por vigencia. Los invariantes son los
 * mismos para los dos, y tenerlos escritos una sola vez es lo que garantiza que publicar una
 * versión no pueda dejar en pie una combinación que el arranque habría rechazado.
 */
export function currencySettingsFrom(env: {
  DEFAULT_CURRENCY: string;
  SUPPORTED_CURRENCIES: readonly string[];
  EXCHANGE_RATES: readonly string[];
}): CurrencySettings {
  const official = env.DEFAULT_CURRENCY;
  const rates = ExchangeRates.parse(official, env.EXCHANGE_RATES);
  const listed = env.SUPPORTED_CURRENCIES.length > 0 ? env.SUPPORTED_CURRENCIES : [official];
  if (!listed.includes(official)) {
    throw new Error(`SUPPORTED_CURRENCIES debe incluir la moneda oficial (${official})`);
  }
  const missing = listed.filter((currency) => !rates.supports(currency));
  if (missing.length > 0) {
    throw new Error(`Falta el tipo de cambio de ${missing.join(', ')} en EXCHANGE_RATES`);
  }
  const supported = [official, ...listed.filter((currency) => currency !== official)];
  return { official, supported, rates };
}
