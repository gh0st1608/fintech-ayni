import { JoinConfig } from '@src/modules/circles/domain/entities/join-config';
import { PayoutRange } from '@src/modules/circles/domain/value-objects/payout-range';
import { JoinConfigResponse } from '@src/modules/circles/presentation/http/dto/join-config.response';
import { Money } from '@src/shared/domain/value-objects/money';

const usd = (amount: number) => Money.of(amount, 'USD');

describe('JoinConfigResponse', () => {
  it('serializa el límite del usuario con la moneda del dominio y las monedas habilitadas', () => {
    const config = JoinConfig.create({
      payoutRange: PayoutRange.create({ min: usd(1_000), max: usd(5_000), step: usd(1_000) }),
      savingProgramMax: usd(9_000),
      userPayoutLimit: usd(3_000),
      durationOptions: [6, 12],
    });
    const currencies = [
      { code: 'PEN', official: true, rateToOfficial: '1' },
      { code: 'USD', official: false, rateToOfficial: '3.75' },
    ];
    // Las frecuencias que se pueden elegir viajan tal cual (COPAYNI-116).
    const cadences = [
      { id: 'monthly' as const, unit: 'Mes', turnDays: 30, default: true },
      { id: 'weekly' as const, unit: 'Semana', turnDays: 7, default: false },
    ];

    // Y el modo de originación (COPAYNI-157): la app necesita saber si abrir una junta es
    // apuntarse a una cola antes de dibujar el botón.
    const view = { config, currencies, cadences, originationMode: 'queue' as const };

    expect(JoinConfigResponse.from(view, '2026-11')).toEqual({
      payout: {
        min: { amount: 1_000, currency: 'USD' },
        max: { amount: 5_000, currency: 'USD' },
        step: { amount: 1_000, currency: 'USD' },
      },
      userPayoutLimit: { amount: 3_000, currency: 'USD' },
      savingProgramMax: { amount: 9_000, currency: 'USD' },
      currencies,
      cadences,
      termsVersion: '2026-11',
      originationMode: 'queue',
    });
  });
});
