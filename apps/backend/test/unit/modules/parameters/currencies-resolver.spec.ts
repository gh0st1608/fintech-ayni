import { CurrenciesResolver } from '@src/modules/parameters/application/currencies-resolver';
import { testParameters } from '@test/support/business-parameters.fixture';

/**
 * Las monedas resueltas por vigencia (COPAYNI-167).
 *
 * Eran las dos últimas claves de puerta de entrada que se leían del arranque, y no por una
 * decisión: el proveedor que las construía era sincrónico. Lo que estas pruebas fijan es que ahora
 * una versión publicada se nota, y que los invariantes que imponía el arranque siguen en pie: eran
 * lo que impedía que la API iniciara con monedas sin tipo de cambio.
 */
describe('CurrenciesResolver', () => {
  const resolverWith = (overrides: Record<string, string> = {}) =>
    new CurrenciesResolver(testParameters(overrides));

  it('sin nada publicado devuelve lo del entorno', async () => {
    // La prueba de equivalencia del ticket: en el entorno actual nada cambia. El entorno de
    // pruebas habilita PEN y USD, así que es eso lo que tiene que salir.
    const currencies = await resolverWith().current();

    expect(currencies.official).toBe('PEN');
    expect(currencies.supported).toEqual(['PEN', 'USD']);
    expect(currencies.rates.rateOf('USD')).toBe('3.75');
  });

  it('una moneda abierta queda habilitada, con su tipo de cambio, sin desplegar', async () => {
    // Lo que antes exigía un despliegue: el proveedor del arranque ya había construido la lista.
    const currencies = await resolverWith({
      SUPPORTED_CURRENCIES: 'PEN,USD,EUR',
      EXCHANGE_RATES: 'USD:3.75,EUR:4.10',
    }).current();

    expect(currencies.supported).toEqual(['PEN', 'USD', 'EUR']);
    expect(currencies.rates.rateOf('EUR')).toBe('4.1');
  });

  it('la oficial va primero aunque la lista la ponga después', async () => {
    // Quien consume la lista dibuja la oficial de primera; el orden es parte del contrato.
    const currencies = await resolverWith({
      SUPPORTED_CURRENCIES: 'USD,PEN',
      EXCHANGE_RATES: 'USD:3.75',
    }).current();

    expect(currencies.supported).toEqual(['PEN', 'USD']);
  });

  it('rechaza una moneda habilitada sin tipo de cambio', async () => {
    /*
     * El invariante que imponía el arranque, y que ahora tiene que imponer el resolutor: con la
     * moneda en la lista y sin tasa, toda conversión a la oficial fallaría en medio de una
     * petición. Una propuesta así ya se rechaza al validarla (COPAYNI-135); esto es la red de
     * debajo, para una fila que llegara por otra vía.
     */
    await expect(resolverWith({ SUPPORTED_CURRENCIES: 'PEN,EUR' }).current()).rejects.toThrow(
      'Falta el tipo de cambio de EUR',
    );
  });

  it('rechaza una lista que no incluye la oficial', async () => {
    // Dejaría la moneda en la que se guarda todo importe fuera de lo que se puede pedir.
    await expect(
      resolverWith({ SUPPORTED_CURRENCIES: 'USD', EXCHANGE_RATES: 'USD:3.75' }).current(),
    ).rejects.toThrow('debe incluir la moneda oficial');
  });
});
