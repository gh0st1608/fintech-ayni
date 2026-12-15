import { Logger } from '@nestjs/common';

import { IdempotencyKeyExistsError } from '@src/modules/circles/application/ports/circle-repository.port';
import { type MemberDebt } from '@src/modules/circles/application/ports/member-debts.port';
import { type MembershipAgreementsPort } from '@src/modules/circles/application/ports/membership-agreements.port';
import { type JoinCircleCommand } from '@src/modules/circles/application/use-cases/join-circle.use-case';
import { Circle } from '@src/modules/circles/domain/entities/circle';
import { type JoinApplicant } from '@src/modules/circles/domain/services/join-eligibility';
import { type OriginatorSettings } from '@src/modules/circles/domain/services/originator-policy';
import { type TrustSettings } from '@src/modules/circles/domain/services/trust-policy';
import { priceOf, SlotPricing } from '@src/modules/circles/domain/services/slot-pricing';
import { SlotPricingRules } from '@src/modules/circles/domain/value-objects/slot-pricing-rules';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { InMemoryCircleRepository } from '@test/support/in-memory-circle.repository';
import {
  createJoinCircleUseCase,
  ELIGIBLE,
  paidInstallmentsBefore,
  NO_AGREEMENTS,
  TEST_CURRENCIES,
  TEST_CURRENCIES_WITH_USD,
  TEST_PRICING,
  TEST_PRICING_RULES,
  TEST_TERMS_VERSION,
} from '@test/support/join-circle.fixture';

const pen = (major: number) => Money.of(major * 100, 'PEN');

/** Payout de 30.000 en 10 meses, como en el Figma. */
const NEW_CIRCLE: JoinCircleCommand = {
  userId: 'ana',
  circleId: null,
  payoutAmount: 3_000_000,
  months: 10,
  position: 3,
  idempotencyKey: 'key-ana-0000000001',
  termsVersion: TEST_TERMS_VERSION,
};

function setup(
  applicant: Partial<JoinApplicant> = {},
  debts: MemberDebt[] = [],
  currencies = TEST_CURRENCIES_WITH_USD,
) {
  const circles = new InMemoryCircleRepository();
  // Mutable: el caso de uso lo lee en cada ejecución, así se simula un cambio de elegibilidad.
  const current: { -readonly [K in keyof JoinApplicant]: JoinApplicant[K] } = {
    ...ELIGIBLE,
    ...applicant,
  };
  // Mutable, igual que la elegibilidad: simula pagar la deuda entre dos intentos.
  const openDebts = [...debts];
  const useCase = createJoinCircleUseCase(circles, {
    applicant: current,
    debts: {
      openDebtsOf: () => Promise.resolve([...openDebts]),
      settle: () => Promise.resolve(openDebts.splice(0)[0] ?? null),
    },
    currencies,
  });
  const addCircle = (id: string, props: { startsOn?: Period; months?: number } = {}) =>
    circles.add(
      Circle.open({
        id,
        terms: CircleTerms.create({
          payout: pen(30_000),
          months: props.months ?? 10,
          startsOn: props.startsOn ?? Period.of(2026, 12),
        }),
      }),
    );
  return { circles, useCase, current, addCircle, openDebts };
}

describe('JoinCircleUseCase', () => {
  let log: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => log.mockRestore());

  /** Las trazas de unión registradas, para contarlas sin que otra traza las confunda. */
  const eventsNamed = (event: string) =>
    log.mock.calls
      .map(([entry]) => entry as { event?: string })
      .filter((entry) => entry?.event === event);
  const joinedEvents = () => eventsNamed('circles.joined');

  it('con circleId null abre el círculo nuevo que ofreció slots, desde el mes siguiente', async () => {
    const { circles, useCase } = setup();
    const result = await useCase.execute(NEW_CIRCLE);

    expect(result).toMatchObject({ created: true, membership: { userId: 'ana', position: 3 } });
    expect(result.terms.startsOnPeriod).toEqual(Period.of(2026, 11));
    expect(result.terms.payout).toEqual(pen(30_000));
    expect(result.quote).toEqual(TEST_PRICING.quote(result.terms, 3));
    // El precio queda congelado con la membresía (COPAYNI-55).
    expect(circles.membershipsOf(result.circleId)).toEqual([
      {
        userId: 'ana',
        position: 3,
        idempotencyKey: NEW_CIRCLE.idempotencyKey,
        price: priceOf(result.quote),
        // Los términos aceptados quedan con la membresía (COPAYNI-86).
        termsVersion: TEST_TERMS_VERSION,
      },
    ]);
    // Auditoría: quién se unió, a qué círculo y en qué slot.
    expect(log).toHaveBeenCalledWith({
      event: 'circles.joined',
      userId: 'ana',
      circleId: result.circleId,
      position: 3,
      newCircle: true,
      replacement: false,
    });
  });

  it('exige los términos vigentes (COPAYNI-86): con otra versión no se une', async () => {
    const { useCase, circles } = setup();
    const create = jest.spyOn(circles, 'create');
    await expect(useCase.execute({ ...NEW_CIRCLE, termsVersion: '2025-01' })).rejects.toMatchObject(
      { code: 'VALIDATION_ERROR', details: { termsVersion: 'outdated' } },
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('se une al círculo ofrecido', async () => {
    const { circles, useCase, addCircle } = setup();
    addCircle('c-1');
    const result = await useCase.execute({ ...NEW_CIRCLE, circleId: 'c-1' });

    expect(result).toMatchObject({ circleId: 'c-1', created: true });
    expect(result.quote.payoutPeriod).toEqual(Period.of(2027, 2));
    expect(circles.size).toBe(1);
  });

  it('el expulsado con deuda abierta no puede unirse: MEMBER_BLOCKED con lo vencido más la mora', async () => {
    const debt = (overdue: number, lateFee: number): MemberDebt => ({
      circleId: `c-${overdue}`,
      overdue: Money.of(overdue, 'PEN'),
      lateFee: Money.of(lateFee, 'PEN'),
      waived: Money.zero('PEN'),
      writtenOff: Money.zero('PEN'),
      frozenRefund: null,
    });
    const { circles, useCase, openDebts } = setup({}, [debt(33_000, 990), debt(10_000, 300)]);

    await expect(useCase.execute(NEW_CIRCLE)).rejects.toMatchObject({
      kind: 'conflict',
      code: 'MEMBER_BLOCKED',
      details: { amountDue: '44290', currency: 'PEN' },
    });
    expect(circles.size).toBe(0);

    // Al saldar la deuda se desbloquea solo.
    openDebts.splice(0);
    await expect(useCase.execute(NEW_CIRCLE)).resolves.toMatchObject({ created: true });
  });

  it('un reintento de una unión anterior responde aunque después quedara bloqueado', async () => {
    const { useCase, openDebts } = setup();
    const first = await useCase.execute(NEW_CIRCLE);
    openDebts.push({
      circleId: 'otro',
      waived: Money.zero('PEN'),
      writtenOff: Money.zero('PEN'),
      frozenRefund: null,
      overdue: Money.of(100, 'PEN'),
      lateFee: Money.of(3, 'PEN'),
    });
    await expect(useCase.execute(NEW_CIRCLE)).resolves.toMatchObject({
      circleId: first.circleId,
      created: false,
    });
  });

  it('un reintento responde la misma unión sin abrir otro círculo, aunque cambie la elegibilidad', async () => {
    const { circles, useCase, current } = setup();
    const first = await useCase.execute(NEW_CIRCLE);
    current.payoutMethod = null;

    const retry = await useCase.execute(NEW_CIRCLE);
    expect(retry).toMatchObject({ circleId: first.circleId, created: false });
    expect(retry.quote).toEqual(first.quote);
    expect(circles.size).toBe(1);
    // Solo las uniones, no todo lo que se registre: el espía es de `Logger.prototype`, así que
    // contar llamadas sueltas convertía cualquier traza nueva en un fallo de esta prueba.
    expect(joinedEvents()).toHaveLength(1);
  });

  it('un reintento después de cambiar las reglas responde el precio aceptado al unirse', async () => {
    const { circles, useCase } = setup();
    const first = await useCase.execute(NEW_CIRCLE);

    const pricier = new SlotPricing(
      SlotPricingRules.create({
        ...TEST_PRICING_RULES.props,
        adminFeeBps: 2_000,
        maxFeeBps: 1_500,
      }),
    );
    const afterChange = createJoinCircleUseCase(circles, { pricing: pricier });
    const retry = await afterChange.execute(NEW_CIRCLE);

    expect(retry.quote).toEqual(first.quote);
    expect(pricier.quote(first.terms, 3)).not.toEqual(first.quote);
  });

  it('el mismo pedido enviado dos veces a la vez abre un solo círculo', async () => {
    const { circles, useCase } = setup();
    const [first, second] = await Promise.all([
      useCase.execute(NEW_CIRCLE),
      useCase.execute(NEW_CIRCLE),
    ]);

    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(first.circleId).toBe(second.circleId);
    expect(circles.size).toBe(1);
  });

  describe('contrato y pagaré pendientes de firma (COPAYNI-89)', () => {
    /** Un puerto que falla las primeras `failures` veces y luego registra lo que abre. */
    const flaky = (failures: number) => {
      const opened: { userId: string; circleId: string; position: number }[] = [];
      let left = failures;
      return {
        opened,
        port: {
          ...NO_AGREEMENTS,
          openFor: ({
            userId,
            circleId,
            position,
          }: {
            userId: string;
            circleId: string;
            position: number;
          }) => {
            if (left > 0) {
              left -= 1;
              return Promise.reject(new Error('base caída'));
            }
            opened.push({ userId, circleId, position });
            return Promise.resolve();
          },
        } as MembershipAgreementsPort,
      };
    };

    it('al unirse se abren los acuerdos del turno', async () => {
      const { opened, port } = flaky(0);
      const useCase = createJoinCircleUseCase(new InMemoryCircleRepository(), {
        agreements: port,
      });
      const join = await useCase.execute(NEW_CIRCLE);

      expect(opened).toEqual([
        { userId: NEW_CIRCLE.userId, circleId: join.circleId, position: NEW_CIRCLE.position },
      ]);
    });

    it('si no se pueden abrir, la unión falla en vez de quedar sin firma', async () => {
      const { port } = flaky(1);
      const useCase = createJoinCircleUseCase(new InMemoryCircleRepository(), {
        agreements: port,
      });
      // Silenciar el error no sirve: el checklist exime a quien no tiene acuerdos (se unió antes
      // de COPAYNI-89), así que daría el contrato y el pagaré por cumplidos sin haber firmado.
      await expect(useCase.execute(NEW_CIRCLE)).rejects.toThrow('base caída');
    });

    it('repetir la unión sanea los acuerdos que no se alcanzaron a abrir', async () => {
      const { opened, port } = flaky(1);
      const circles = new InMemoryCircleRepository();
      const useCase = createJoinCircleUseCase(circles, { agreements: port });
      await expect(useCase.execute(NEW_CIRCLE)).rejects.toThrow('base caída');
      expect(opened).toEqual([]);

      // La membresía quedó hecha, así que el reintento responde la misma unión; abrir es
      // idempotente, de modo que esta vez sí quedan los acuerdos.
      const retry = await useCase.execute(NEW_CIRCLE);

      expect(retry.created).toBe(false);
      expect(opened).toEqual([
        { userId: NEW_CIRCLE.userId, circleId: retry.circleId, position: NEW_CIRCLE.position },
      ]);
    });
  });

  it.each([
    ['otro slot', { position: 4 }],
    ['otro payout', { payoutAmount: 2_400_000 }],
    ['otro círculo', { circleId: 'c-1' }],
  ])('la misma clave con %s responde IDEMPOTENCY_KEY_REUSED', async (_, change) => {
    const { useCase } = setup();
    await useCase.execute(NEW_CIRCLE);
    await expect(useCase.execute({ ...NEW_CIRCLE, ...change })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      kind: 'conflict',
    });
  });

  it('si la clave choca con la de otro usuario en el círculo responde IDEMPOTENCY_KEY_REUSED', async () => {
    const { circles, useCase, addCircle } = setup();
    addCircle('c-1');
    jest.spyOn(circles, 'addMembership').mockRejectedValueOnce(new IdempotencyKeyExistsError());

    await expect(useCase.execute({ ...NEW_CIRCLE, circleId: 'c-1' })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it.each([
    ['NATIONAL_ID_REQUIRED', { identityVerified: false }],
    ['MONTHLY_LIMIT_EXCEEDED', { monthlyPayInLimit: pen(3_000) }],
    ['PAYOUT_METHOD_REQUIRED', { payoutMethod: null }],
    ['PAYOUT_METHOD_LIMIT_EXCEEDED', { payoutMethod: { type: 'wallet', limit: pen(1) } }],
  ])('sin cumplir un requisito (%s) no reserva nada', async (code, applicant) => {
    const { circles, useCase } = setup(applicant);
    await expect(useCase.execute(NEW_CIRCLE)).rejects.toMatchObject({ code, kind: 'domain' });
    expect(circles.size).toBe(0);
  });

  it('valida las condiciones como slots', async () => {
    const { useCase } = setup();
    await expect(useCase.execute({ ...NEW_CIRCLE, months: 7 })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { months: 'not_offered' },
    });
    await expect(useCase.execute({ ...NEW_CIRCLE, payoutAmount: 3_000_001 })).rejects.toMatchObject(
      { code: 'PAYOUT_NOT_ALLOWED' },
    );
    await expect(useCase.execute({ ...NEW_CIRCLE, position: 11 })).rejects.toMatchObject({
      code: 'SLOT_OUT_OF_RANGE',
    });
  });

  it('rechaza un círculo inexistente, con otras condiciones o que ya empezó', async () => {
    const { useCase, addCircle } = setup();
    addCircle('c-12', { months: 12 });
    addCircle('c-started', { startsOn: Period.of(2026, 10) });

    await expect(useCase.execute({ ...NEW_CIRCLE, circleId: 'nope' })).rejects.toMatchObject({
      code: 'CIRCLE_NOT_FOUND',
      kind: 'not_found',
    });
    await expect(useCase.execute({ ...NEW_CIRCLE, circleId: 'c-12' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { circleId: 'terms_mismatch' },
    });
    await expect(useCase.execute({ ...NEW_CIRCLE, circleId: 'c-started' })).rejects.toMatchObject({
      code: 'CIRCLE_ALREADY_STARTED',
      kind: 'conflict',
    });
  });

  it('propaga los errores del repositorio que no son de idempotencia', async () => {
    const { circles, useCase } = setup();
    const failure = new Error('conexión perdida');
    jest.spyOn(circles, 'create').mockRejectedValueOnce(failure);

    await expect(useCase.execute(NEW_CIRCLE)).rejects.toBe(failure);
  });

  describe('en USD (pending-scope M2 y M6)', () => {
    /** USD 8.000 en 10 meses: la cuota base es USD 800 (S/ 3.000). */
    const USD_CIRCLE: JoinCircleCommand = {
      ...NEW_CIRCLE,
      payoutAmount: 800_000,
      currency: 'USD',
      idempotencyKey: 'key-ana-usd-000001',
    };

    it("abre un Game'ya en USD con el rango equivalente", async () => {
      const { circles, useCase } = setup();
      const result = await useCase.execute(USD_CIRCLE);

      expect(result.terms.payout).toEqual(Money.of(800_000, 'USD'));
      expect(circles.size).toBe(1);
    });

    it('rechaza un payout que no cae en el rango en USD', async () => {
      const { useCase } = setup();
      // S/ 30.000 no es un payout válido en USD: el máximo es USD 32.000, pero el salto es 100.
      await expect(useCase.execute({ ...USD_CIRCLE, payoutAmount: 800_050 })).rejects.toMatchObject(
        { code: 'PAYOUT_NOT_ALLOWED' },
      );
    });

    it('rechaza una moneda que no está habilitada', async () => {
      const { useCase } = setup({}, [], TEST_CURRENCIES);
      await expect(useCase.execute(USD_CIRCLE)).rejects.toMatchObject({
        details: { currency: 'not_supported' },
      });
    });

    it('compara las cuotas en USD con el límite mensual convertido desde PEN', async () => {
      // La cuota más alta del slot 3 es USD 1.120 = S/ 4.200 justos; S/ 4.199 no alcanza.
      const tight = setup({ monthlyPayInLimit: pen(4_199) });
      await expect(tight.useCase.execute(USD_CIRCLE)).rejects.toMatchObject({
        code: 'MONTHLY_LIMIT_EXCEEDED',
      });
      const roomy = setup({ monthlyPayInLimit: pen(4_200) });
      await expect(roomy.useCase.execute(USD_CIRCLE)).resolves.toMatchObject({ created: true });
    });

    it('compara el payout en USD con el límite del método de cobro en PEN', async () => {
      // Tarjeta prepago de S/ 30.000 = USD 8.000: alcanza justo; USD 8.100 la supera.
      const { useCase } = setup({ payoutMethod: { type: 'wallet', limit: pen(30_000) } });
      await expect(useCase.execute(USD_CIRCLE)).resolves.toMatchObject({ created: true });
      await expect(
        useCase.execute({
          ...USD_CIRCLE,
          payoutAmount: 810_000,
          idempotencyKey: 'key-ana-usd-000002',
        }),
      ).rejects.toMatchObject({ code: 'PAYOUT_METHOD_LIMIT_EXCEEDED' });
    });

    it('con deudas en PEN y USD, informa el total en PEN redondeado hacia arriba', async () => {
      const { useCase } = setup({}, [
        {
          circleId: 'c-pen',
          overdue: Money.of(10_000, 'PEN'),
          lateFee: Money.of(300, 'PEN'),
          waived: Money.zero('PEN'),
          writtenOff: Money.zero('PEN'),
          frozenRefund: null,
        },
        {
          circleId: 'c-usd',
          overdue: Money.of(1_001, 'USD'),
          lateFee: Money.of(0, 'USD'),
          waived: Money.zero('USD'),
          writtenOff: Money.zero('USD'),
          frozenRefund: null,
        },
      ]);
      // USD 10,01 = S/ 37,5375 → S/ 37,54; total S/ 103,00 + 37,54.
      await expect(useCase.execute(NEW_CIRCLE)).rejects.toMatchObject({
        code: 'MEMBER_BLOCKED',
        details: { amountDue: '14054', currency: 'PEN' },
      });
    });

    it('un reintento con la misma clave en otra moneda es una clave reutilizada', async () => {
      const { useCase } = setup();
      await useCase.execute({ ...NEW_CIRCLE, payoutAmount: 800_000 });
      await expect(
        useCase.execute({ ...NEW_CIRCLE, payoutAmount: 800_000, currency: 'USD' }),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    });
  });
  /**
   * Originar deja de ser un efecto secundario de unirse (COPAYNI-152).
   *
   * Hasta aquí, `circleId: null` abría una junta y nada lo declaraba: no había a qué aplicar un
   * permiso ni qué contar. Ahora la intención es explícita, y el camino implícito sigue vivo solo
   * como compatibilidad con los clientes publicados, con una traza que permite medir cuándo se
   * puede retirar.
   */
  describe('originar es un acto declarado (COPAYNI-152)', () => {
    it('declarando originate se crea la junta y queda registrado quién la originó', async () => {
      const { circles, useCase } = setup();

      const result = await useCase.execute({ ...NEW_CIRCLE, intent: 'originate' });

      expect(result.created).toBe(true);
      expect(circles.originatorOf(result.circleId)).toBe('ana');
    });

    it('unirse sin decir a qué junta se rechaza, en lugar de abrir una que nadie pidió', async () => {
      const { circles, useCase } = setup();

      await expect(useCase.execute({ ...NEW_CIRCLE, intent: 'join' })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { circleId: 'required_to_join' },
      });
      expect(circles.size).toBe(0);
    });

    it('originar con un circleId se rechaza: no se une a una existente', async () => {
      const { circles, useCase } = setup();
      const existing = await useCase.execute(NEW_CIRCLE);

      await expect(
        useCase.execute({
          ...NEW_CIRCLE,
          circleId: existing.circleId,
          intent: 'originate',
          position: 4,
          idempotencyKey: 'key-ana-0000000002',
        }),
      ).rejects.toMatchObject({ details: { circleId: 'not_allowed_when_originating' } });
      expect(circles.size).toBe(1);
    });

    it('unirse a una junta que ya arrancó no crea otra de repuesto', async () => {
      const { circles, useCase, addCircle } = setup();
      // Su primer cobro no es posterior a hoy: ya no admite miembros nuevos (COPAYNI-59).
      addCircle('arrancada', { startsOn: Period.of(2026, 10) });

      await expect(
        useCase.execute({ ...NEW_CIRCLE, circleId: 'arrancada', intent: 'join' }),
      ).rejects.toMatchObject({ code: 'CIRCLE_ALREADY_STARTED' });
      // Lo que importa no es qué error: es que no apareciera una junta de repuesto.
      expect(circles.size).toBe(1);
    });

    it('unirse a una junta que no existe no crea ninguna', async () => {
      const { circles, useCase } = setup();

      await expect(
        useCase.execute({
          ...NEW_CIRCLE,
          circleId: '11111111-1111-4111-8111-111111111111',
          intent: 'join',
        }),
      ).rejects.toMatchObject({ code: 'CIRCLE_NOT_FOUND' });
      expect(circles.size).toBe(0);
    });

    it('un cliente que no declara intención se comporta como hoy, con una traza que lo marca', async () => {
      const { circles, useCase } = setup();

      const result = await useCase.execute(NEW_CIRCLE);

      expect(result.created).toBe(true);
      // Se crea, pero no se le atribuye: nadie dijo que estuviera originando.
      expect(circles.originatorOf(result.circleId)).toBeNull();
      expect(eventsNamed('circle.originated_without_intent')).toEqual([
        { event: 'circle.originated_without_intent', userId: 'ana', cadence: 'monthly' },
      ]);
    });

    it('declarando la intención no se emite la traza de compatibilidad', async () => {
      const { useCase } = setup();

      await useCase.execute({ ...NEW_CIRCLE, intent: 'originate' });

      expect(eventsNamed('circle.originated_without_intent')).toEqual([]);
    });
  });

  describe('solo un perfil habilitado abre juntas (COPAYNI-153)', () => {
    /** Un caso de uso con el historial y los umbrales que la prueba quiera. */
    const originating = (options: {
      installments?: ReturnType<typeof paidInstallmentsBefore>;
      completedCircles?: number;
      originator?: Partial<OriginatorSettings>;
    }) => {
      const circles = new InMemoryCircleRepository();
      return { circles, useCase: createJoinCircleUseCase(circles, options) };
    };
    const ORIGINATE: JoinCircleCommand = { ...NEW_CIRCLE, intent: 'originate' };

    it('con las cuotas pedidas y una junta terminada, abre la junta', async () => {
      const { circles, useCase } = originating({ installments: paidInstallmentsBefore(6) });

      const result = await useCase.execute(ORIGINATE);

      expect(result.created).toBe(true);
      expect(circles.originatorOf(result.circleId)).toBe('ana');
    });

    it('sin la racha de pago no abre nada, y dice cuánto falta', async () => {
      const { circles, useCase } = originating({ installments: paidInstallmentsBefore(4) });

      await expect(useCase.execute(ORIGINATE)).rejects.toMatchObject({
        code: 'ORIGINATE_NOT_ALLOWED',
        details: { reason: 'payment_history_required', required: '6', current: '4' },
      });
      // Lo que de verdad importa: la puerta corta **antes** de escribir.
      expect(circles.size).toBe(0);
    });

    it('sin junta terminada tampoco, aunque la racha de pago sobre', async () => {
      const { useCase } = originating({
        installments: paidInstallmentsBefore(12),
        completedCircles: 0,
      });

      await expect(useCase.execute(ORIGINATE)).rejects.toMatchObject({
        details: { reason: 'completed_circle_required', required: '1', current: '0' },
      });
    });

    it('no congela ningún precio ni abre pagaré al rechazar', async () => {
      // El orden de la comprobación es parte de la regla: cotizar y abrir un pagaré a quien no
      // puede originar dejaría documentos de una junta que no existe.
      const openFor = jest.fn(() => Promise.resolve());
      const agreements: MembershipAgreementsPort = { ...NO_AGREEMENTS, openFor };
      const circles = new InMemoryCircleRepository();
      const useCase = createJoinCircleUseCase(circles, {
        installments: paidInstallmentsBefore(0),
        agreements,
      });

      await expect(useCase.execute(ORIGINATE)).rejects.toMatchObject({
        code: 'ORIGINATE_NOT_ALLOWED',
      });
      expect(openFor).not.toHaveBeenCalled();
    });

    it('unirse a una junta que existe no pasa por la puerta', async () => {
      // La puerta es para abrir, no para entrar: quien no puede originar sí puede unirse.
      const { circles, useCase } = originating({ installments: paidInstallmentsBefore(0) });
      circles.add(
        Circle.open({
          id: 'abierta',
          terms: CircleTerms.create({
            payout: pen(30_000),
            months: 10,
            startsOn: Period.of(2026, 12),
          }),
        }),
      );

      const result = await useCase.execute({ ...NEW_CIRCLE, circleId: 'abierta', intent: 'join' });

      expect(result.created).toBe(true);
    });

    it('el camino de compatibilidad sigue abriendo juntas sin puerta', async () => {
      /*
       * Deliberado, y es la decisión de más peso de este ticket: los clientes publicados no saben
       * pedir `originate` ni mostrar este error, así que aplicarles la puerta los dejaría sin
       * poder unirse cuando no hay ninguna junta abierta. Se cierra al retirar el camino, no antes.
       */
      const { circles, useCase } = originating({
        installments: paidInstallmentsBefore(0),
        completedCircles: 0,
      });

      const result = await useCase.execute(NEW_CIRCLE);

      expect(result.created).toBe(true);
      expect(circles.originatorOf(result.circleId)).toBeNull();
    });

    it('con los umbrales en cero cualquiera abre una junta', async () => {
      // Apagar la puerta para lanzar tiene que ser un cambio de parámetro, no de código.
      const { useCase } = originating({
        installments: paidInstallmentsBefore(0),
        completedCircles: 0,
        originator: { minPaidInstallments: 0, minCompletedCircles: { public: 0, private: 0 } },
      });

      await expect(useCase.execute(ORIGINATE)).resolves.toMatchObject({ created: true });
    });
  });

  /**
   * El perfil de la privada es más ligero que el de la pública (COPAYNI-163).
   *
   * Aquí se ve lo que la prueba del dominio no puede ver: que la visibilidad con la que se **mide
   * el permiso** es la misma con la que se **guarda la junta**. Si las dos decisiones leyeran
   * cosas distintas, alguien abriría una junta con el perfil ligero y la plataforma la pondría en
   * el emparejamiento automático, metiendo desconocidos en condiciones que fijó una persona a
   * quien nunca se le pidió historial. Es el mismo fallo que COPAYNI-164 cerró por el otro lado.
   */
  describe('abrir una junta privada pide menos (COPAYNI-163)', () => {
    const originating = (options: {
      installments?: ReturnType<typeof paidInstallmentsBefore>;
      completedCircles?: number;
      expulsions?: number;
    }) => {
      const circles = new InMemoryCircleRepository();
      return { circles, useCase: createJoinCircleUseCase(circles, options) };
    };
    /** Paga desde hace seis meses y nunca ha llegado al final de una junta: el caso de la épica. */
    const NUEVA = { installments: paidInstallmentsBefore(6), completedCircles: 0 };
    const ORIGINATE: JoinCircleCommand = { ...NEW_CIRCLE, intent: 'originate' };
    const PRIVADA: JoinCircleCommand = { ...ORIGINATE, visibility: 'private' };

    it('abre la privada a quien no ha terminado ninguna junta, y la guarda privada', async () => {
      const { circles, useCase } = originating(NUEVA);

      const result = await useCase.execute(PRIVADA);

      expect(result.created).toBe(true);
      expect(circles.visibilityOf(result.circleId)).toBe('private');
      expect(circles.originatorOf(result.circleId)).toBe('ana');
    });

    it('al mismo historial le niega la pública, y por la junta terminada', async () => {
      // Las dos mitades del ticket sobre el mismo perfil. Sin este par, una regla que ignorara la
      // visibilidad pasaría la prueba de arriba sin distinguir nada.
      const { circles, useCase } = originating(NUEVA);

      await expect(useCase.execute(ORIGINATE)).rejects.toMatchObject({
        code: 'ORIGINATE_NOT_ALLOWED',
        details: { reason: 'completed_circle_required', required: '1', current: '0' },
      });
      expect(circles.size).toBe(0);
    });

    it.each(['public', 'private'] as const)(
      'a quien expulsaron de una junta no le abre la %s',
      async (visibility) => {
        /*
         * La privada perdona el historial, no la conducta: el grupo conoce a quien invita y
         * responde por él, pero si esa persona deja de pagar después de cobrar quien paga es el
         * fondo de garantía. Sin esta prueba la privada le abriría la puerta a cualquiera a quien
         * la plataforma ya tuvo que echar, porque su umbral de juntas terminadas es cero y una
         * expulsión allí solo deja de sumar.
         */
        const { circles, useCase } = originating({ completedCircles: 1, expulsions: 1 });

        await expect(useCase.execute({ ...ORIGINATE, visibility })).rejects.toMatchObject({
          code: 'ORIGINATE_NOT_ALLOWED',
          details: { reason: 'clean_record_required', required: '0', current: '1' },
        });
        expect(circles.size).toBe(0);
      },
    );

    it('la privada no perdona la racha de pago', async () => {
      // Más ligero no es inexistente: el fondo de garantía responde igual si alguien deja de pagar
      // después de cobrar, y el historial de pago es la única señal que queda.
      const { circles, useCase } = originating({ installments: paidInstallmentsBefore(4) });

      await expect(useCase.execute(PRIVADA)).rejects.toMatchObject({
        details: { reason: 'payment_history_required', required: '6', current: '4' },
      });
      expect(circles.size).toBe(0);
    });

    it.each(['public', 'private'] as const)(
      'con mora activa no se abre la %s, aunque las seis cuotas estén',
      async (visibility) => {
        /*
         * El criterio de COPAYNI-153 que no tenía prueba propia: la mora activa corta antes de
         * medir el perfil, así que no importa cuánto historial acumule quien debe. Se comprueba
         * sobre el camino de originar y no solo sobre el de unirse porque son dos puertas: si
         * alguien moviera `assertNotBlocked` detrás del permiso, la unión seguiría bloqueada y
         * abrir una junta no, y eso no fallaría en ninguna otra parte.
         */
        const circles = new InMemoryCircleRepository();
        const useCase = createJoinCircleUseCase(circles, {
          installments: paidInstallmentsBefore(6),
          completedCircles: 1,
          debts: {
            openDebtsOf: () =>
              Promise.resolve([
                {
                  circleId: 'c-deuda',
                  overdue: Money.of(33_000, 'PEN'),
                  lateFee: Money.of(990, 'PEN'),
                  waived: Money.zero('PEN'),
                  writtenOff: Money.zero('PEN'),
                  frozenRefund: null,
                },
              ]),
            settle: () => Promise.resolve(null),
          },
        });

        await expect(useCase.execute({ ...ORIGINATE, visibility })).rejects.toMatchObject({
          code: 'MEMBER_BLOCKED',
        });
        expect(circles.size).toBe(0);
      },
    );

    it('una junta que no declara visibilidad nace pública', async () => {
      // La columna no es nula nunca: `insertCircle` escribe lo que el agregado resolvió, y sin
      // visibilidad pedida eso es `public`. Es lo que eran todas las juntas antes de COPAYNI-160.
      const { circles, useCase } = originating({});

      const result = await useCase.execute(ORIGINATE);

      expect(circles.visibilityOf(result.circleId)).toBe('public');
    });

    it('el camino de compatibilidad no puede abrir una privada', async () => {
      /*
       * Un cliente publicado no sabe pedir `originate` ni dibujar una junta privada. Si pidiera
       * una —por un `visibility` colado en el cuerpo— acabaría con una junta que nadie puede
       * encontrar, que su propio dueño no sabe que no se ve y que no tiene cómo invitar a nadie:
       * una junta de una persona, parada para siempre. Por ese camino la junta nace pública.
       */
      const { circles, useCase } = originating(NUEVA);

      const result = await useCase.execute({ ...NEW_CIRCLE, visibility: 'private' });

      expect(result.created).toBe(true);
      expect(circles.visibilityOf(result.circleId)).toBe('public');
      expect(circles.originatorOf(result.circleId)).toBeNull();
    });

    it('unirse a una junta que existe no cambia su visibilidad', async () => {
      // `visibility` describe la junta que se abre, no la que se nombra: una junta pública no se
      // vuelve privada porque quien entra lo pida.
      const { circles, useCase } = originating(NUEVA);
      circles.add(
        Circle.open({
          id: 'abierta',
          terms: CircleTerms.create({
            payout: pen(30_000),
            months: 10,
            startsOn: Period.of(2026, 12),
          }),
        }),
      );

      await useCase.execute({
        ...NEW_CIRCLE,
        circleId: 'abierta',
        intent: 'join',
        visibility: 'private',
      });

      expect(circles.visibilityOf('abierta')).toBe('public');
    });
  });

  /**
   * La regla de confianza se relaja dentro de una junta privada (COPAYNI-168, decisión del
   * 2026-12-12).
   *
   * Es la segunda puerta de la épica y la que faltaba: COPAYNI-163 decide quién **abre** la junta,
   * esto decide quién **toma un turno** dentro de ella. Sin esta mitad, quien ya podía abrir su
   * junta familiar se chocaba con la regla al elegir su propio turno: el intermedio pide subir un
   * comprobante de ingresos (COPAYNI-48) y el rápido pide una junta terminada, que es justo lo que
   * COPAYNI-163 le acaba de perdonar para abrirla.
   *
   * Lo que estas pruebas **no** pueden ejercer es a un invitado entrando: una junta privada no se
   * alcanza por su identificador si no eres miembro (COPAYNI-164), así que ese camino no existe
   * hasta que COPAYNI-162 traiga la invitación. La relajación para ese caso vive hoy en las
   * pruebas de dominio, que miden la regla sin pasar por la puerta que todavía no está abierta.
   */
  describe('tomar un turno en una junta privada pide menos (COPAYNI-168)', () => {
    /** El perfil decidido: la privada no pide comprobante ni historial para cobrar primero. */
    const TRUST_DECIDIDO: TrustSettings = {
      fastestMinCompletedCircles: { public: 1, private: 0 },
      lowestFeesRequiresIncome: { public: true, private: false },
    };

    /**
     * Quien abre la junta de su familia: identidad hecha, seis cuotas pagadas y sin comprobante de
     * ingresos. Con `completedCircles` en 0 es exactamente el perfil que COPAYNI-163 habilitó para
     * originar una privada; con 1 es quien además puede abrir una pública, que es lo que hace
     * comparables las dos mitades de este bloque.
     */
    const abriendo = (completedCircles = 0, overrides: Partial<JoinApplicant> = {}) => {
      const circles = new InMemoryCircleRepository();
      return {
        circles,
        useCase: createJoinCircleUseCase(circles, {
          applicant: { ...ELIGIBLE, incomeDeclared: false, ...overrides },
          completedCircles,
          originator: { minCompletedCircles: { public: 1, private: 0 } },
          trust: TRUST_DECIDIDO,
        }),
      };
    };

    /** El puesto 3 de una junta de 10 es intermedio: es el que pide el comprobante. */
    const INTERMEDIO: JoinCircleCommand = { ...NEW_CIRCLE, intent: 'originate', position: 3 };
    /** El puesto 1 es el rápido: el que pide una junta terminada. */
    const RAPIDO: JoinCircleCommand = { ...INTERMEDIO, position: 1 };

    it('abre su junta privada y toma el turno intermedio sin comprobante de ingresos', async () => {
      const { circles, useCase } = abriendo();

      const result = await useCase.execute({ ...INTERMEDIO, visibility: 'private' });

      expect(circles.visibilityOf(result.circleId)).toBe('private');
      expect(circles.membershipsOf(result.circleId).map(({ position }) => position)).toEqual([3]);
    });

    it('el mismo turno en una pública recibe income_required', async () => {
      /*
       * El par que hace la prueba no vacía: sin él, una regla que ignorara la visibilidad pasaría
       * la de arriba sin distinguir nada. Es también la equivalencia que pide el ticket.
       *
       * Con una junta terminada, y no con cero: abrir una **pública** la exige (COPAYNI-163), así
       * que un perfil sin ella se chocaría antes con esa puerta y esta prueba no hablaría de la
       * regla de confianza. Lo que queda aislado es el comprobante de ingresos, que es el requisito
       * que la decisión relaja.
       */
      const { circles, useCase } = abriendo(1);

      await expect(useCase.execute(INTERMEDIO)).rejects.toMatchObject({
        code: 'SLOT_NOT_ALLOWED',
        details: { reason: 'income_required' },
      });
      expect(circles.size).toBe(0);

      const privada = abriendo(1);
      await expect(
        privada.useCase.execute({ ...INTERMEDIO, visibility: 'private' }),
      ).resolves.toMatchObject({ created: true });
    });

    it('en una privada puede cobrar primero sin haber terminado ninguna junta', async () => {
      /*
       * La coherencia con COPAYNI-163, que es donde la opción B del ticket se contradecía: si el
       * turno rápido de una privada siguiera exigiendo una junta terminada, el turno más arriesgado
       * de una junta familiar no lo podría tomar **nadie** del grupo, empezando por quien la abrió,
       * a quien COPAYNI-163 le perdona exactamente ese requisito para abrirla.
       */
      const { circles, useCase } = abriendo();

      const result = await useCase.execute({ ...RAPIDO, visibility: 'private' });

      expect(circles.membershipsOf(result.circleId).map(({ position }) => position)).toEqual([1]);
    });

    it('en una pública, cobrar primero sin historial no pasa de la puerta de originar', async () => {
      /*
       * La mitad pública del par de arriba no se puede ejercer por este camino: con cero juntas
       * terminadas, abrir una pública se rechaza antes de llegar a la regla de confianza. Esta
       * prueba lo deja escrito en lugar de dejar la asimetría sin explicación, y la mitad que falta
       * —que el turno rápido de una pública sigue pidiendo historial— la cubre el dominio en
       * `durations-takeable.spec.ts`.
       */
      const { useCase } = abriendo();

      await expect(useCase.execute(RAPIDO)).rejects.toMatchObject({
        code: 'ORIGINATE_NOT_ALLOWED',
        details: { reason: 'completed_circle_required' },
      });
    });

    it('la identidad no se relaja ni en una privada, y se exige antes', async () => {
      /*
       * La puerta de entrada del producto no depende de quién invite. Por este camino ni se llega a
       * la regla de confianza: la elegibilidad rechaza con `NATIONAL_ID_REQUIRED` antes, y que la
       * regla devuelva además `identity_required` lo comprueba el dominio. Las dos capas dicen lo
       * mismo a propósito: es el requisito que ninguna relajación toca.
       */
      const { circles, useCase } = abriendo(0, { identityVerified: false });

      await expect(useCase.execute({ ...INTERMEDIO, visibility: 'private' })).rejects.toMatchObject(
        { code: 'NATIONAL_ID_REQUIRED' },
      );
      expect(circles.size).toBe(0);
    });

    it('la relajación la decide la junta, no el comando', async () => {
      /*
       * Por el camino de compatibilidad —sin `intent`— la junta nace pública aunque el cuerpo
       * declare `private` (COPAYNI-163). La regla de confianza mide esa junta, la guardada, así
       * que una petición no puede ahorrarse el comprobante declarando una visibilidad.
       */
      const { circles, useCase } = abriendo(1);

      await expect(
        useCase.execute({ ...NEW_CIRCLE, position: 3, visibility: 'private' }),
      ).rejects.toMatchObject({ details: { reason: 'income_required' } });
      expect(circles.size).toBe(0);
    });
  });

  /**
   * El tope de juntas abiertas en la misma cesta (COPAYNI-156).
   *
   * Nada lo impedía: se podían abrir cinco juntas de 30.000 en 10 meses y quedarse esperando a que
   * se llenaran las cinco. No resuelve la densidad —limitar no junta gente— pero evita que una
   * persona fragmente su propia cesta mientras COPAYNI-155 y COPAYNI-157 la concentran.
   */
  describe('tope de juntas abiertas por cesta (COPAYNI-156)', () => {
    const ORIGINATE: JoinCircleCommand = { ...NEW_CIRCLE, intent: 'originate' };
    const OTRA_CLAVE = { ...ORIGINATE, idempotencyKey: 'key-ana-0000000002' };

    /** Un caso de uso con el tope que la prueba quiera; 1 es el valor de producción. */
    const limited = (maxOpenOriginatedPerBasket = 1, overflowFillBps = 10_000) => {
      const circles = new InMemoryCircleRepository();
      return {
        circles,
        useCase: createJoinCircleUseCase(circles, {
          assignment: { maxOpenOriginatedPerBasket, overflowFillBps },
        }),
      };
    };

    it('la segunda junta de la misma cesta se rechaza, y dice el tope', async () => {
      const { circles, useCase } = limited();
      await useCase.execute(ORIGINATE);

      await expect(useCase.execute(OTRA_CLAVE)).rejects.toMatchObject({
        code: 'OPEN_CIRCLE_LIMIT_REACHED',
        details: { limit: '1', current: '1' },
      });
      // Y corta antes de escribir: sigue habiendo una sola junta.
      expect(circles.size).toBe(1);
    });

    it('con el tope en cero no hay tope', async () => {
      const { circles, useCase } = limited(0);
      await useCase.execute(ORIGINATE);

      await expect(useCase.execute(OTRA_CLAVE)).resolves.toMatchObject({ created: true });
      expect(circles.size).toBe(2);
    });

    it('una junta de otra cesta no cuenta', async () => {
      const { circles, useCase } = limited();
      await useCase.execute(ORIGINATE);

      // Misma persona y mismo pozo, otra duración: es otra cesta, y su cola es otra.
      await expect(useCase.execute({ ...OTRA_CLAVE, months: 12 })).resolves.toMatchObject({
        created: true,
      });
      expect(circles.size).toBe(2);
    });

    it('una junta que ya arrancó no cuenta', async () => {
      const { circles, useCase } = limited();
      // Originada por ella, de la misma cesta, pero su primer cobro ya pasó: no compite por
      // miembros, así que no debería impedirle abrir la siguiente.
      circles.add(
        Circle.open({
          id: 'arrancada',
          terms: CircleTerms.create({
            payout: pen(30_000),
            months: 10,
            startsOn: Period.of(2026, 10),
          }),
          originatedBy: 'ana',
        }),
      );

      await expect(useCase.execute(ORIGINATE)).resolves.toMatchObject({ created: true });
    });

    it('una junta llena tampoco cuenta', async () => {
      const { circles, useCase } = limited();
      // Llena: diez turnos, diez personas. Ya no espera a nadie, así que no debería impedirle
      // abrir la siguiente de esa cesta.
      addFullCircle(circles, 'ana');

      await expect(useCase.execute(ORIGINATE)).resolves.toMatchObject({ created: true });
      expect(circles.size).toBe(2);
    });

    it('el camino de compatibilidad no pasa por el tope', async () => {
      const { circles, useCase } = limited();
      await useCase.execute(ORIGINATE);

      // Sin `intent`, igual que la puerta del perfil (COPAYNI-153): los clientes publicados no
      // saben pedir `originate` ni mostrar este error, y cerrarles la creación dejaría sin poder
      // entrar a quien abre la app cuando no hay ninguna junta disponible.
      await expect(
        useCase.execute({ ...NEW_CIRCLE, intent: undefined, idempotencyKey: 'key-ana-0000000003' }),
      ).resolves.toMatchObject({ created: true });
      expect(circles.size).toBe(2);
    });

    /**
     * El umbral de desbordamiento (COPAYNI-156): por qué el tope no es una cola bloqueada.
     *
     * Sin él, quien abrió una junta a la que le falta un puesto no puede abrir la siguiente hasta
     * que esa arranque, y eso es lo contrario de lo que el tope persigue: a una junta que va a
     * arrancar igual no se le quita demanda abriendo la próxima.
     */
    it('una junta que alcanzó el umbral deja de bloquear su cesta', async () => {
      const { circles, useCase } = limited(1, 8_000);
      addPartialCircle(circles, 'ana', 8);

      await expect(useCase.execute(ORIGINATE)).resolves.toMatchObject({ created: true });
      expect(circles.size).toBe(2);
    });

    it('por debajo del umbral sigue bloqueando', async () => {
      // Siete de diez es el 70 %: todavía le falta gente de verdad, así que abrir otra junta de la
      // misma cesta le quitaría los candidatos que necesita.
      const { circles, useCase } = limited(1, 8_000);
      addPartialCircle(circles, 'ana', 7);

      await expect(useCase.execute(ORIGINATE)).rejects.toMatchObject({
        code: 'OPEN_CIRCLE_LIMIT_REACHED',
      });
      expect(circles.size).toBe(1);
    });

    it('con el umbral en cero el tope queda inerte, aunque la junta esté vacía', async () => {
      // Es la salida de emergencia del parámetro: apaga el tope sin tocar el tope.
      const { circles, useCase } = limited(1, 0);
      await useCase.execute(ORIGINATE);

      await expect(useCase.execute(OTRA_CLAVE)).resolves.toMatchObject({ created: true });
      expect(circles.size).toBe(2);
    });

    /** Siembra una junta de la cesta de `NEW_CIRCLE` con `taken` turnos ocupados. */
    function addPartialCircle(
      circles: InMemoryCircleRepository,
      originator: string,
      taken: number,
    ): void {
      const terms = CircleTerms.create({
        payout: pen(30_000),
        months: 10,
        startsOn: Period.of(2026, 12),
      });
      circles.add(
        Circle.restore({
          id: `parcial-${String(taken)}`,
          terms,
          originatedBy: originator,
          memberships: Array.from({ length: taken }, (_, index) => ({
            userId: `miembro-${index + 1}`,
            position: index + 1,
            idempotencyKey: `key-parcial-${index + 1}`,
            price: priceOf(TEST_PRICING.quote(terms, index + 1)),
          })),
        }),
      );
    }

    /** Siembra una junta llena de la cesta de `NEW_CIRCLE`, originada por `originator`. */
    function addFullCircle(circles: InMemoryCircleRepository, originator: string): void {
      const terms = CircleTerms.create({
        payout: pen(30_000),
        months: 10,
        startsOn: Period.of(2026, 12),
      });
      circles.add(
        Circle.restore({
          id: 'llena',
          terms,
          originatedBy: originator,
          memberships: Array.from({ length: terms.months }, (_, index) => ({
            userId: `miembro-${index + 1}`,
            position: index + 1,
            idempotencyKey: `key-llena-${index + 1}`,
            price: priceOf(TEST_PRICING.quote(terms, index + 1)),
          })),
        }),
      );
    }
  });
});
