import { Logger } from '@nestjs/common';

import { type MemberDebt } from '@src/modules/circles/application/ports/member-debts.port';
import { SettleMemberDebtUseCase } from '@src/modules/circles/application/use-cases/settle-member-debt.use-case';
import { type LedgerTransaction } from '@src/modules/circles/domain/value-objects/ledger-transaction';
import { Money } from '@src/shared/domain/value-objects/money';

describe('SettleMemberDebtUseCase', () => {
  afterEach(() => jest.restoreAllMocks());

  const setup = (debt: MemberDebt) => {
    const open = new Map([['ana:c-1', debt]]);
    const recorded: LedgerTransaction[] = [];
    const useCase = new SettleMemberDebtUseCase({
      openDebtsOf: () => Promise.resolve([]),
      settle: (userId, circleId, recovery) => {
        const found = open.get(`${userId}:${circleId}`) ?? null;
        open.delete(`${userId}:${circleId}`);
        if (found) recorded.push(recovery(found));
        return Promise.resolve(found);
      },
    });
    return { useCase, recorded };
  };

  it('salda la deuda una sola vez, devuelve lo recuperado al fondo y lo registra en la auditoría', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { useCase, recorded } = setup({
      circleId: 'c-1',
      overdue: Money.of(300_000, 'PEN'),
      lateFee: Money.of(9_000, 'PEN'),
      waived: Money.zero('PEN'),
      writtenOff: Money.zero('PEN'),
    });

    await expect(useCase.execute({ userId: 'ana', circleId: 'c-1' })).resolves.toBe(true);
    await expect(useCase.execute({ userId: 'ana', circleId: 'c-1' })).resolves.toBe(false);

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ key: 'debt_recovered:c-1:ana', kind: 'debt_recovered' });
    expect(recorded[0]!.netFor('guarantee_fund')).toEqual(Money.of(309_000, 'PEN'));
    expect(recorded[0]!.netFor('external')).toEqual(Money.of(-309_000, 'PEN'));
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({
      event: 'circles.debt_settled',
      userId: 'ana',
      circleId: 'c-1',
      recovered: 309_000,
      waived: 0,
      writtenOff: 0,
    });
  });

  it('con parte del cargo condonada, al fondo vuelve lo que la persona de verdad paga', async () => {
    // COPAYNI-143: asentar el cargo entero diría que entró al fondo un dinero que nadie cobró.
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { useCase, recorded } = setup({
      circleId: 'c-1',
      overdue: Money.of(300_000, 'PEN'),
      lateFee: Money.of(9_000, 'PEN'),
      waived: Money.of(6_000, 'PEN'),
      writtenOff: Money.zero('PEN'),
    });

    await expect(useCase.execute({ userId: 'ana', circleId: 'c-1' })).resolves.toBe(true);

    expect(recorded[0]!.netFor('guarantee_fund')).toEqual(Money.of(303_000, 'PEN'));
    expect(recorded[0]!.netFor('external')).toEqual(Money.of(-303_000, 'PEN'));
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ recovered: 303_000, waived: 6_000, writtenOff: 0 }),
    );
  });

  it('con parte de la deuda quitada, al fondo vuelve el saldo que queda', async () => {
    // COPAYNI-144: la quita no es un cobro. Si volviera al fondo el total, la conciliación diría
    // que esa parte se recuperó cuando lo que se hizo fue dejar de cobrarla.
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { useCase, recorded } = setup({
      circleId: 'c-1',
      overdue: Money.of(300_000, 'PEN'),
      lateFee: Money.of(9_000, 'PEN'),
      waived: Money.of(9_000, 'PEN'),
      writtenOff: Money.of(100_000, 'PEN'),
    });

    await expect(useCase.execute({ userId: 'ana', circleId: 'c-1' })).resolves.toBe(true);

    expect(recorded[0]!.netFor('guarantee_fund')).toEqual(Money.of(200_000, 'PEN'));
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ recovered: 200_000, waived: 9_000, writtenOff: 100_000 }),
    );
  });
});
