import { randomUUID } from 'node:crypto';

import { Logger } from '@nestjs/common';
import { type DataSource } from 'typeorm';

import { IdempotencyKeyExistsError } from '@src/modules/circles/application/ports/circle-repository.port';
import { type JoinCircleUseCase } from '@src/modules/circles/application/use-cases/join-circle.use-case';
import { Circle } from '@src/modules/circles/domain/entities/circle';
import {
  priceOf,
  type SlotPrice,
  SlotPricing,
} from '@src/modules/circles/domain/services/slot-pricing';
import { OpenCircleLimitError } from '@src/modules/circles/domain/services/basket-limit';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { type CircleVisibility } from '@src/modules/circles/domain/value-objects/circle-visibility';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { SlotPricingRules } from '@src/modules/circles/domain/value-objects/slot-pricing-rules';
import { CircleMembershipEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle-membership.entity';
import { CircleEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle.entity';
import { TypeOrmCircleRepository } from '@src/modules/circles/infrastructure/persistence/typeorm/typeorm-circle.repository';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import {
  createJoinCircleUseCase,
  TEST_PRICING,
  TEST_PRICING_RULES,
  TEST_TERMS_VERSION,
} from '@test/support/join-circle.fixture';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

const MONTHS = 12;
const TERMS = { payoutAmount: 2_400_000, months: MONTHS, termsVersion: TEST_TERMS_VERSION };

/**
 * El adaptador contra PostgreSQL real: mapeo, índices únicos y las mismas carreras que
 * join-circle.concurrency.spec.ts, ahora con la base como barrera final.
 */
describe('TypeOrmCircleRepository', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterAll(() => jest.restoreAllMocks());

  let dataSource: DataSource;
  let repository: TypeOrmCircleRepository;
  let useCase: JoinCircleUseCase;
  let circleId: string;

  beforeAll(async () => {
    dataSource = await openTestDatabase([CircleEntity, CircleMembershipEntity]);
    repository = new TypeOrmCircleRepository(
      dataSource.getRepository(CircleEntity),
      dataSource.getRepository(CircleMembershipEntity),
    );
    useCase = createJoinCircleUseCase(repository);
  });

  afterAll(() => dataSource.destroy());

  beforeEach(async () => {
    circleId = randomUUID();
    await repository.create(
      Circle.open({
        id: circleId,
        terms: CircleTerms.create({
          payout: Money.of(2_400_000, 'PEN'),
          months: MONTHS,
          startsOn: Period.of(2026, 11),
        }),
      }),
    );
  });

  const user = (): Promise<string> => insertTestUser(dataSource);
  /**
   * El precio que esa membresía congeló al unirse. Obligatorio desde COPAYNI-131: la columna es
   * `NOT NULL` y el adaptador rechaza una membresía sin él. No depende del arranque.
   */
  const frozen = (position: number, turns = MONTHS, payout = 2_400_000): SlotPrice =>
    priceOf(
      TEST_PRICING.quote(
        CircleTerms.create({
          payout: Money.of(payout, 'PEN'),
          turns,
          startsOn: Period.of(2026, 11),
        }),
        position,
      ),
    );
  const join = (userId: string, position: number, idempotencyKey = `key-${userId}`) =>
    useCase.execute({ circleId, ...TERMS, userId, position, idempotencyKey });
  const membershipCount = () =>
    dataSource.getRepository(CircleMembershipEntity).countBy({ circleId });

  it('guarda y reconstruye el círculo con sus condiciones y membresías', async () => {
    const ana = await user();
    await join(ana, 4);

    const circle = await repository.findById(circleId);
    expect(circle?.terms.payout).toMatchObject({ amount: 2_400_000, currency: 'PEN' });
    expect(circle?.terms.months).toBe(MONTHS);
    expect(circle?.terms.startsOnPeriod.toString()).toBe('2026-11');
    expect(circle?.memberships).toEqual([
      {
        userId: ana,
        position: 4,
        idempotencyKey: `key-${ana}`,
        price: priceOf(TEST_PRICING.quote(circle!.terms, 4)),
        termsVersion: TEST_TERMS_VERSION,
      },
    ]);
  });

  it('una junta semanal sobrevive al viaje de ida y vuelta, con su día de arranque (COPAYNI-121)', async () => {
    // Sin esto, habilitar la cadencia crearía juntas que al leerse volverían a ser mensuales.
    const weeklyId = randomUUID();
    await repository.create(
      Circle.open({
        id: weeklyId,
        terms: CircleTerms.create({
          payout: Money.of(1_200_000, 'PEN'),
          turns: 4,
          cadence: Cadence.weekly,
          startsOn: LocalDate.parse('2026-11-04'),
        }),
      }),
    );

    const circle = await repository.findById(weeklyId);
    expect(circle?.terms.cadence.id).toBe('weekly');
    expect(circle?.terms.turns).toBe(4);
    // Arranca un miércoles: el día 1 solo lo exige la cadencia mensual (COPAYNI-108), y la base
    // dejó de exigirlo con la expansión (COPAYNI-107).
    expect(circle?.terms.startsOn.toString()).toBe('2026-11-04');
    const [row] = await dataSource.query<{ cadence: string; starts_on: string }[]>(
      `SELECT cadence, to_char(starts_on, 'YYYY-MM-DD') AS starts_on FROM circles WHERE id = $1`,
      [weeklyId],
    );
    expect(row).toEqual({ cadence: 'weekly', starts_on: '2026-11-04' });
  });

  it('el precio congelado sobrevive a un cambio de reglas y a la lectura de Mis círculos (COPAYNI-55)', async () => {
    const ana = await user();
    const accepted = (await join(ana, 1)).quote;

    const stored = await dataSource
      .getRepository(CircleMembershipEntity)
      .findOneByOrFail({ circleId, userId: ana });
    expect(stored.price).toMatchObject({ currency: 'PEN', type: 'fastest_payout' });
    expect(stored.price?.installments).toHaveLength(MONTHS);

    const later = new SlotPricing(
      SlotPricingRules.create({ ...TEST_PRICING_RULES.props, adminFeeBps: 2_000 }),
    );
    const circle = await repository.findById(circleId);
    const membership = circle!.memberships[0]!;
    expect(later.quoteOf(circle!.terms, 1, membership.price)).toEqual(accepted);

    const page = await repository.listMemberships({
      userId: ana,
      status: 'active',
      limit: 5,
      cursor: null,
    });
    expect(page.items[0]?.price).toEqual(membership.price);
  });

  it('la base ya no admite una membresía sin precio congelado (COPAYNI-131)', async () => {
    // Antes esto se podía, y la lectura recotizaba con las reglas vigentes. La restricción es la
    // reja de verdad: sin ella, un cambio de parámetro le cambiaría la cuota a esta persona.
    const ana = await user();
    await join(ana, 2);

    await expect(
      dataSource
        .getRepository(CircleMembershipEntity)
        .update({ circleId, userId: ana }, { price: null }),
    ).rejects.toThrow('violates not-null constraint');
    await expect(
      dataSource.query(`UPDATE circle_memberships SET price = 'null'::jsonb WHERE circle_id = $1`, [
        circleId,
      ]),
    ).rejects.toThrow('ck_circle_memberships_price');
  });

  it('guarda un círculo con membresías iniciales', async () => {
    const id = randomUUID();
    const terms = CircleTerms.create({
      payout: Money.of(600_000, 'PEN'),
      months: 6,
      startsOn: Period.of(2027, 1),
    });
    const member = {
      userId: await user(),
      position: 2,
      idempotencyKey: 'k',
      price: frozen(2, 6, 600_000),
    };
    await repository.create(Circle.restore({ id, terms, memberships: [member] }));

    expect((await repository.findById(id))?.memberships).toEqual([member]);
  });

  it('un id inexistente o que no es uuid devuelve null', async () => {
    await expect(repository.findById(randomUUID())).resolves.toBeNull();
    await expect(repository.findById('nope')).resolves.toBeNull();
  });

  it('dos usuarios por el mismo slot: uno lo obtiene y el otro recibe SLOT_TAKEN', async () => {
    const [ana, beto] = [await user(), await user()];
    const results = await Promise.allSettled([join(ana, 1), join(beto, 1)]);

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: expect.objectContaining({ code: 'SLOT_TAKEN' }),
    });
    await expect(membershipCount()).resolves.toBe(1);
  });

  it('doce usuarios por slots distintos a la vez: todos entran', async () => {
    const users = await Promise.all(Array.from({ length: MONTHS }, () => user()));
    const results = await Promise.all(users.map((userId, index) => join(userId, index + 1)));

    expect(results.every(({ created }) => created)).toBe(true);
    expect((await repository.findById(circleId))?.status).toBe('full');
  });

  it('el mismo pedido enviado dos veces a la vez crea una sola membresía', async () => {
    const ana = await user();
    const [first, second] = await Promise.all([join(ana, 3), join(ana, 3)]);

    expect([first.created, second.created].sort()).toEqual([false, true]);
    await expect(membershipCount()).resolves.toBe(1);
  });

  it('un usuario pidiendo dos slots a la vez se queda con uno solo', async () => {
    const ana = await user();
    const results = await Promise.allSettled([join(ana, 1, 'k1'), join(ana, 2, 'k2')]);

    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: expect.objectContaining({ code: 'ALREADY_MEMBER' }),
    });
    await expect(membershipCount()).resolves.toBe(1);
  });

  it('traduce cada índice único al error del puerto', async () => {
    const ana = await user();
    await repository.addMembership(circleId, {
      userId: ana,
      position: 1,
      idempotencyKey: 'a',
      price: frozen(1),
    });

    await expect(
      repository.addMembership(circleId, {
        userId: await user(),
        position: 1,
        idempotencyKey: 'b',
        price: frozen(1),
      }),
    ).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
    await expect(
      repository.addMembership(circleId, {
        userId: ana,
        position: 2,
        idempotencyKey: 'c',
        price: frozen(2),
      }),
    ).rejects.toMatchObject({ code: 'ALREADY_MEMBER' });
    await expect(
      repository.addMembership(circleId, {
        userId: await user(),
        position: 3,
        idempotencyKey: 'a',
        price: frozen(3),
      }),
    ).rejects.toThrow('Ya existe una membresía con esa clave de idempotencia');
  });

  it('una membresía de un círculo inexistente responde CIRCLE_NOT_FOUND', async () => {
    await expect(
      repository.addMembership(randomUUID(), {
        userId: await user(),
        position: 1,
        idempotencyKey: 'k',
        price: frozen(1),
      }),
    ).rejects.toMatchObject({ code: 'CIRCLE_NOT_FOUND' });
  });

  it('un usuario inexistente no se confunde con un círculo inexistente', async () => {
    await expect(
      repository.addMembership(circleId, {
        userId: randomUUID(),
        position: 1,
        idempotencyKey: 'k',
        price: frozen(1),
      }),
    ).rejects.toThrow(/fk_circle_memberships_user/);
  });

  it('propaga los errores que no son de unicidad', async () => {
    await expect(
      repository.addMembership(circleId, {
        userId: await user(),
        // Con un precio cualquiera: lo que se prueba es que el `CHECK` del turno llega a saltar,
        // y para eso la guarda del precio (COPAYNI-131) tiene que haber pasado antes.
        position: 0,
        idempotencyKey: 'k',
        price: frozen(1),
      }),
    ).rejects.toThrow(/check constraint/);
  });

  describe('unión a un círculo nuevo (COPAYNI-31)', () => {
    const newCircle = (userId: string, idempotencyKey: string) =>
      Circle.restore({
        id: randomUUID(),
        terms: CircleTerms.create({
          payout: Money.of(2_400_000, 'PEN'),
          months: MONTHS,
          startsOn: Period.of(2026, 11),
        }),
        memberships: [{ userId, position: 1, idempotencyKey, price: frozen(1) }],
      });
    const circleCount = (ids: string[]) =>
      dataSource.getRepository(CircleEntity).countBy(ids.map((id) => ({ id })));

    it('encuentra el círculo por la clave del usuario', async () => {
      const ana = await user();
      await join(ana, 2, 'clave-ana');

      await expect(repository.findByMembershipKey(ana, 'clave-ana')).resolves.toMatchObject({
        id: circleId,
      });
      await expect(repository.findByMembershipKey(ana, 'otra')).resolves.toBeNull();
      await expect(repository.findByMembershipKey(await user(), 'clave-ana')).resolves.toBeNull();
      await expect(repository.findByMembershipKey('user-1', 'clave-ana')).resolves.toBeNull();
    });

    it('la misma clave del usuario en otro círculo no deja un círculo a medias', async () => {
      const ana = await user();
      const first = newCircle(ana, 'clave-nueva');
      const second = newCircle(ana, 'clave-nueva');
      const results = await Promise.allSettled([
        repository.create(first),
        repository.create(second),
      ]);

      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: expect.any(IdempotencyKeyExistsError),
      });
      await expect(circleCount([first.id, second.id])).resolves.toBe(1);
    });

    it('una membresía con una clave que el usuario ya usó en otro círculo se rechaza', async () => {
      const ana = await user();
      await repository.create(newCircle(ana, 'clave-usada'));

      await expect(
        repository.addMembership(circleId, {
          userId: ana,
          position: 1,
          idempotencyKey: 'clave-usada',
          price: frozen(1),
        }),
      ).rejects.toBeInstanceOf(IdempotencyKeyExistsError);
    });

    it('propaga los errores de create que no son de la clave', async () => {
      await expect(repository.create(newCircle(randomUUID(), 'k'))).rejects.toThrow(
        /fk_circle_memberships_user/,
      );
    });
  });

  describe('findNearestJoinable', () => {
    // Un payout propio para no cruzarse con los círculos de las demás pruebas.
    const payout = Money.of(7_350_000, 'PEN');
    const create = async (
      startsOn: Period,
      members: string[] = [],
      months = 6,
      cadence = Cadence.monthly,
    ) => {
      const id = randomUUID();
      await repository.create(
        Circle.restore({
          id,
          terms: CircleTerms.create({ payout, turns: months, cadence, startsOn }),
          memberships: members.map((userId, index) => ({
            userId,
            position: index + 1,
            idempotencyKey: `k-${id}-${index}`,
            price: frozen(index + 1, months, payout.amount),
          })),
        }),
      );
      return id;
    };
    const find = (userId: string) =>
      repository.findNearestJoinable({
        payout,
        months: 6,
        cadence: Cadence.monthly,
        startsAfter: LocalDate.parse('2030-01-31'),
        userId,
      });

    it('elige el más antiguo que no empezó, no está lleno y donde el usuario no es miembro', async () => {
      const ana = await user();
      const others = await Promise.all(Array.from({ length: 6 }, () => user()));
      await create(Period.of(2030, 1)); // empieza en el mes actual: ya no se puede unir
      await create(Period.of(2030, 3), others); // lleno
      await create(Period.of(2030, 2), [ana]); // ya es miembro
      const oldest = await create(Period.of(2030, 4), [others[0]!]);
      await create(Period.of(2030, 2));

      const circle = await find(ana);
      expect(circle?.id).toBe(oldest);
      expect(circle?.isTaken(1)).toBe(true);
      expect(circle?.isMember(others[0]!)).toBe(true);
    });

    it('sin candidatos devuelve null, también con un usuario que no es uuid', async () => {
      await expect(
        repository.findNearestJoinable({
          payout: Money.of(7_350_000, 'USD'),
          months: 6,
          cadence: Cadence.monthly,
          startsAfter: LocalDate.parse('2030-01-31'),
          userId: 'user-1',
        }),
      ).resolves.toBeNull();
    });

    it('listJoinable: los que admiten al usuario, del más antiguo al más nuevo y hasta el límite', async () => {
      // Lejos en el futuro: solo estos círculos empiezan después de 2090-12.
      const ana = await user();
      const others = await Promise.all(Array.from({ length: 6 }, () => user()));
      await create(Period.of(2090, 12)); // empieza en el mes "actual"
      await create(Period.of(2091, 2), others); // lleno
      await create(Period.of(2091, 2), [ana]); // ya es miembro
      const first = await create(Period.of(2091, 3), [others[0]!]);
      const second = await create(Period.of(2091, 1), [], 12);
      const third = await create(Period.of(2091, 4));

      // Otros archivos dejan círculos en curso con vacantes (COPAYNI-59), que también admiten a
      // Ana: se miran solo los de este test.
      const mine = new Set<string>([first, second, third]);
      const joinable = (
        await repository.listJoinable({
          startsAfter: LocalDate.parse('2090-12-31'),
          userId: ana,
          limit: 500,
        })
      ).filter(({ id }) => mine.has(id));
      expect(joinable.map(({ id }) => id)).toEqual([first, second, third]);
      await expect(
        repository.listJoinable({
          startsAfter: LocalDate.parse('2090-12-31'),
          userId: ana,
          limit: 2,
        }),
      ).resolves.toHaveLength(2);
      expect(joinable[0]?.isTaken(1)).toBe(true);
      expect(joinable[1]?.terms.months).toBe(12);
    });

    it('listJoinable: pagina por offset y filtra la cadencia en SQL (COPAYNI-147)', async () => {
      const ana = await user();
      const startsAfter = LocalDate.parse('2092-12-31');
      const mensuales = [
        await create(Period.of(2093, 1)),
        await create(Period.of(2093, 2)),
        await create(Period.of(2093, 3)),
      ];
      const semanal = await create(Period.of(2093, 4), [], 6, Cadence.weekly);
      const mine = new Set<string>([...mensuales, semanal]);
      const ids = async (limit: number, offset = 0, cadences?: readonly string[]) =>
        (await repository.listJoinable({ startsAfter, userId: ana, limit, offset, cadences })).map(
          ({ id }) => id,
        );

      // El `offset` parte el conjunto ordenado, sin repetir ni saltarse nada. Se comprueba contra
      // la consulta completa y no contra los círculos de este test: otros ficheros dejan juntas
      // en curso con vacantes (COPAYNI-59), que entran en la misma consulta y corren el offset.
      const todas = await ids(500);
      expect([...(await ids(3)), ...(await ids(3, 3))]).toEqual(todas.slice(0, 6));

      // La cadencia se filtra en la consulta, antes del límite: es lo que evita que una ventana
      // se gaste en juntas que el cliente va a descartar igual. Aquí sí se mira solo lo propio.
      const onlyMine = (found: string[]) => found.filter((id) => mine.has(id));
      expect(onlyMine(await ids(500, 0, ['weekly']))).toEqual([semanal]);
      expect(onlyMine(await ids(500, 0, ['monthly']))).toEqual(mensuales);
      // Una lista vacía no significa «ninguna»: significa que no se pidió filtrar.
      expect(onlyMine(await ids(500, 0, []))).toEqual([...mensuales, semanal]);
    });
  });

  /**
   * El emparejamiento con margen, contra PostgreSQL real (COPAYNI-155).
   *
   * Vive aquí y no solo en las pruebas de unidad porque el orden —cercanía primero, antigüedad
   * después— lo decide `ORDER BY abs(...)` en SQL, y el doble en memoria lo reproduce. Si las dos
   * implementaciones se separan, las pruebas de unidad seguirían verdes contra un doble más
   * permisivo que la consulta, que es el fallo que esto cierra.
   */
  describe('findNearestJoinable con margen (COPAYNI-155)', () => {
    /**
     * Pozo pedido, en una banda propia y lejos de los de las demás pruebas. Todos los montos de
     * este bloque son múltiplos de los turnos: `CircleTerms` exige cuotas exactas, y esa
     * exigencia es justamente la que crea las cestas que el margen viene a unir.
     */
    const PEDIDO = 9_000_000;
    /** La banda que ocupa este bloque, que se limpia entre pruebas. */
    const BANDA = { min: 8_000_000, max: 10_000_000 };

    /*
     * Cada prueba parte sin juntas en la banda. Sin esto, la junta exacta que crea una prueba
     * seguiría siendo la mejor candidata de la siguiente —distancia cero gana siempre— y el
     * bloque solo pasaría en orden.
     */
    beforeEach(async () => {
      // Sin filtrar por moneda: la última prueba crea una junta en USD en la misma banda, y
      // dejarla viva la haría candidata de las siguientes si algún día se relajara la moneda.
      await dataSource.query(`DELETE FROM circles WHERE payout_amount BETWEEN $1 AND $2`, [
        BANDA.min,
        BANDA.max,
      ]);
    });

    const create = async (amount: number, startsOn: Period): Promise<string> => {
      const id = randomUUID();
      await repository.create(
        Circle.restore({
          id,
          terms: CircleTerms.create({
            payout: Money.of(amount, 'PEN'),
            turns: 6,
            cadence: Cadence.monthly,
            startsOn,
          }),
          memberships: [],
        }),
      );
      return id;
    };
    const find = (userId: string, toleranceBps: number, months = 6) =>
      repository.findNearestJoinable({
        payout: Money.of(PEDIDO, 'PEN'),
        months,
        cadence: Cadence.monthly,
        startsAfter: LocalDate.parse('2040-01-31'),
        userId,
        payoutToleranceBps: toleranceBps,
      });

    it('sin margen no acepta un pozo vecino', async () => {
      const ana = await user();
      // Seis céntimos menos: el vecino más cercano que sigue dividiéndose en 6 cuotas exactas.
      await create(PEDIDO - 6, Period.of(2040, 3));

      await expect(find(ana, 0)).resolves.toBeNull();
    });

    it('con margen acepta el vecino que entra en la franja y no el que se sale', async () => {
      const ana = await user();
      // 1000 bps sobre 9.000.000 son 900.000: 8.700.000 queda dentro, 8.040.000 fuera.
      const dentro = await create(8_700_000, Period.of(2040, 3));
      await create(8_040_000, Period.of(2040, 2));

      expect((await find(ana, 1_000))?.id).toBe(dentro);
    });

    it('la exacta gana a la cercana aunque la cercana sea más antigua', async () => {
      const ana = await user();
      // La cercana se crea primero, así que por `created_at` ganaría ella.
      await create(8_700_000, Period.of(2040, 2));
      const exacta = await create(PEDIDO, Period.of(2040, 5));

      expect((await find(ana, 1_000))?.id).toBe(exacta);
    });

    it('entre dos cercanas gana la de pozo más parecido, esté por encima o por debajo', async () => {
      const ana = await user();
      await create(8_400_000, Period.of(2040, 2));
      const parecida = await create(9_300_000, Period.of(2040, 6));

      // 300.000 de distancia contra 600.000: gana la de arriba aunque sea la más nueva, que es
      // lo que distingue `abs(...)` de un orden con signo.
      expect((await find(ana, 1_000))?.id).toBe(parecida);
    });

    it('el margen no abre la duración ni la moneda', async () => {
      const ana = await user();
      await create(PEDIDO, Period.of(2040, 3));
      await repository.create(
        Circle.restore({
          id: randomUUID(),
          terms: CircleTerms.create({
            payout: Money.of(PEDIDO, 'USD'),
            turns: 10,
            cadence: Cadence.monthly,
            startsOn: Period.of(2040, 3),
          }),
          memberships: [],
        }),
      );

      // Existe la de 6 turnos en PEN y la de 10 en USD. Pedir 10 turnos en PEN no encuentra
      // ninguna: la franja es del pozo, y duración y moneda siguen siendo exactas.
      await expect(find(ana, 2_000, 10)).resolves.toBeNull();
    });
  });

  describe('listMemberships (COPAYNI-26)', () => {
    const joinCircle = async (userId: string, startsOn: Period, months = 6) => {
      const id = randomUUID();
      await repository.create(
        Circle.restore({
          id,
          terms: CircleTerms.create({ payout: Money.of(1_200_000, 'PEN'), months, startsOn }),
          memberships: [
            { userId, position: 2, idempotencyKey: `k-${id}`, price: frozen(2, months, 1_200_000) },
          ],
        }),
      );
      return id;
    };
    const list = (userId: string, status: 'active' | 'finished', cursor: string | null = null) =>
      repository.listMemberships({
        userId,
        status,
        limit: 2,
        cursor,
      });

    it('filtra por estado y pagina de la unión más reciente a la más antigua', async () => {
      const ana = await user();
      const finished = await joinCircle(ana, Period.of(2026, 4));
      // El ciclo decide cuándo termina un círculo (COPAYNI-56), no las fechas.
      await dataSource.query(`UPDATE circles SET cycle_state = 'finished' WHERE id = $1`, [
        finished,
      ]);
      const lastMonth = await joinCircle(ana, Period.of(2026, 5)); // ya pasó su fecha: activo
      const started = await joinCircle(ana, Period.of(2026, 8));
      const upcoming = await joinCircle(ana, Period.of(2026, 12));
      await joinCircle(await user(), Period.of(2026, 12)); // de otro usuario

      const first = await list(ana, 'active');
      expect(first.items.map(({ circleId }) => circleId)).toEqual([upcoming, started]);
      expect(first.items[0]).toMatchObject({ position: 2 });
      expect(first.items[0]?.terms.startsOnPeriod).toEqual(Period.of(2026, 12));
      expect(first.items[0]?.terms.payout).toEqual(Money.of(1_200_000, 'PEN'));
      expect(first.items[0]?.joinedAt).toBeInstanceOf(Date);
      expect(first.nextCursor).toEqual(expect.any(String));

      const second = await list(ana, 'active', first.nextCursor);
      expect(second.items.map(({ circleId }) => circleId)).toEqual([lastMonth]);
      expect(second.nextCursor).toBeNull();

      const done = await list(ana, 'finished');
      expect(done).toEqual({
        items: [expect.objectContaining({ circleId: finished })],
        nextCursor: null,
      });
    });

    it('el cursor resiste uniones en el mismo instante (desempata por id)', async () => {
      const ana = await user();
      const ids = await Promise.all(
        Array.from({ length: 5 }, () => joinCircle(ana, Period.of(2027, 1))),
      );
      await dataSource.query(
        "UPDATE circle_memberships SET created_at = '2026-10-01T00:00:00.123456Z' WHERE user_id = $1",
        [ana],
      );

      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await list(ana, 'active', cursor);
        seen.push(...page.items.map(({ circleId }) => circleId));
        cursor = page.nextCursor;
      } while (cursor);
      expect([...seen].sort()).toEqual([...ids].sort());
    });

    it('rechaza un cursor ajeno y devuelve vacío para un usuario que no es uuid', async () => {
      const forged = Buffer.from(JSON.stringify(['ayer', 'x'])).toString('base64url');
      for (const cursor of [forged, 'no-es-base64', Buffer.from('{}').toString('base64url')]) {
        await expect(list(randomUUID(), 'active', cursor)).rejects.toMatchObject({
          code: 'VALIDATION_ERROR',
          details: { cursor: 'invalid' },
        });
      }
      await expect(list('user-1', 'active')).resolves.toEqual({ items: [], nextCursor: null });
    });
  });

  /**
   * La morosidad congelada, de vuelta desde SQL (COPAYNI-165).
   *
   * Es la costura que una prueba de unidad no cubre: las columnas viven en `circles`, las escribe
   * el repositorio del **ciclo** y el agregado las lee de `CircleEntity`. Si el mapeo no las trae,
   * `delinquencyUnder` devuelve la vigente y el pagaré vuelve a mentir sin que nada falle.
   */
  describe('la morosidad congelada viaja con el círculo (COPAYNI-165)', () => {
    /** Lo que hace la primera corrida del motor de una junta que ya aporta (COPAYNI-130). */
    const freeze = (id: string, graceDays: number, lateFeeBps: number, refundPenaltyBps: number) =>
      dataSource.query(
        `UPDATE circles SET delinquency_grace_days = $2, delinquency_late_fee_bps = $3,
                delinquency_refund_penalty_bps = $4
           WHERE id = $1`,
        [id, graceDays, lateFeeBps, refundPenaltyBps],
      );

    /** La vigente de las pruebas es 3 días y 300 bps; estas no se parecen a ninguna. */
    const VIGENTE = { graceDays: 3, lateFeeBps: 300, refundPenaltyBps: 500 };

    it('una junta sin congelar se rige por la vigente', async () => {
      const circle = await repository.findById(circleId);

      expect(circle?.delinquencyUnder(VIGENTE)).toEqual(VIGENTE);
    });

    it('una junta que la congeló se rige por la suya, y el cambio vigente no la alcanza', async () => {
      await freeze(circleId, 10, 50, 100);

      const circle = await repository.findById(circleId);

      expect(circle?.delinquencyUnder(VIGENTE)).toEqual({
        graceDays: 10,
        lateFeeBps: 50,
        refundPenaltyBps: 100,
      });
    });

    it('el reintento por clave de idempotencia lee lo mismo', async () => {
      // Por aquí pasa el pagaré reabierto: tiene que ver lo congelado igual que el original.
      const key = randomUUID();
      await repository.addMembership(circleId, {
        userId: await user(),
        position: 4,
        idempotencyKey: key,
        price: frozen(4),
      });
      await freeze(circleId, 7, 25, 100);

      const [byId, byKey] = await Promise.all([
        repository.findById(circleId),
        repository.findByMembershipKey(
          (await repository.findById(circleId))!.memberships.find(({ position }) => position === 4)!
            .userId,
          key,
        ),
      ]);

      expect(byKey?.delinquencyUnder(VIGENTE)).toEqual(byId?.delinquencyUnder(VIGENTE));
      expect(byKey?.delinquencyUnder(VIGENTE)).toEqual({
        graceDays: 7,
        lateFeeBps: 25,
        refundPenaltyBps: 100,
      });
    });
  });

  /**
   * El recuento del tope por cesta (COPAYNI-156), contra SQL.
   *
   * Es donde se ve si «abierta» significa lo mismo que en `joinable()`: ni arrancada ni llena. Un
   * doble más laxo dejaría pasar pruebas de unidad verdes mientras el tope de producción contara
   * juntas que ya no esperan a nadie y bloqueara a quien sí puede abrir otra.
   *
   * No hace falta limpiar nada entre pruebas: el recuento filtra por `originated_by`, y cada
   * prueba usa una cuenta recién creada.
   */
  describe('countOpenOriginated (COPAYNI-156)', () => {
    /** Dos turnos, para poder llenar una junta con dos membresías. */
    const TURNS = 2;
    const PAYOUT = 4_440_000;
    const TERMS = CircleTerms.create({
      payout: Money.of(PAYOUT, 'PEN'),
      turns: TURNS,
      startsOn: Period.of(2027, 6),
    });

    const basketOf = (userId: string) => ({
      payout: Money.of(PAYOUT, 'PEN'),
      months: TURNS,
      cadence: Cadence.monthly,
      startsAfter: LocalDate.parse('2027-01-01'),
      userId,
    });

    /** Una junta de esa cesta, con los términos y el originador que se le digan. */
    const openCircle = async (
      originatedBy: string | null,
      terms: CircleTerms = TERMS,
    ): Promise<string> => {
      const id = randomUUID();
      await repository.create(Circle.open({ id, terms, originatedBy }));
      return id;
    };

    it('cuenta las juntas abiertas de esa cesta que originó la persona', async () => {
      const ana = await user();
      expect(await repository.countOpenOriginated(basketOf(ana))).toBe(0);

      await openCircle(ana);
      expect(await repository.countOpenOriginated(basketOf(ana))).toBe(1);

      await openCircle(ana);
      expect(await repository.countOpenOriginated(basketOf(ana))).toBe(2);
    });

    it('no cuenta las de otra persona, las de otra cesta, las arrancadas ni las llenas', async () => {
      const ana = await user();
      const beto = await user();

      // De otra persona.
      await openCircle(beto);
      // De otra cesta: mismo pozo, otra duración.
      await openCircle(
        ana,
        CircleTerms.create({
          payout: Money.of(PAYOUT, 'PEN'),
          turns: 4,
          startsOn: Period.of(2027, 6),
        }),
      );
      // Sin originador declarado: las juntas anteriores a COPAYNI-152 y el camino de
      // compatibilidad no cuentan para nadie.
      await openCircle(null);
      // Arrancada: su primer cobro es anterior a la fecha que se pregunta.
      await openCircle(
        ana,
        CircleTerms.create({
          payout: Money.of(PAYOUT, 'PEN'),
          turns: TURNS,
          startsOn: Period.of(2026, 11),
        }),
      );
      // Llena: dos turnos, dos personas.
      const llena = await openCircle(ana);
      for (let position = 1; position <= TURNS; position += 1) {
        await repository.addMembership(llena, {
          userId: await user(),
          position,
          idempotencyKey: randomUUID(),
          price: frozen(position, TURNS, PAYOUT),
        });
      }

      expect(await repository.countOpenOriginated(basketOf(ana))).toBe(0);
    });

    it('una junta que alcanzó el umbral deja de bloquear la cesta', async () => {
      // Cuatro turnos para que el 80 % caiga entre dos enteros: con tres de cuatro (75 %) todavía
      // bloquea, y con cuatro ya está llena. El umbral se ve con 80 % sobre 4 = 3,2.
      const ana = await user();
      const terms = CircleTerms.create({
        payout: Money.of(PAYOUT, 'PEN'),
        turns: 4,
        startsOn: Period.of(2027, 6),
      });
      const circleId = await openCircle(ana, terms);
      const basket = { ...basketOf(ana), months: 4 };
      const withOverflow = { ...basket, overflowFillBps: 8_000 };

      // Vacía: bloquea con y sin umbral.
      expect(await repository.countOpenOriginated(basket)).toBe(1);
      expect(await repository.countOpenOriginated(withOverflow)).toBe(1);

      for (let position = 1; position <= 3; position += 1) {
        await repository.addMembership(circleId, {
          userId: await user(),
          position,
          idempotencyKey: randomUUID(),
          price: frozen(position, 4, PAYOUT),
        });
        const taken = position;
        // Sin umbral sigue contando mientras no esté llena; con umbral deja de contar al pasar
        // 3,2 turnos, es decir, con el cuarto.
        expect(await repository.countOpenOriginated(basket)).toBe(1);
        expect(await repository.countOpenOriginated(withOverflow)).toBe(taken >= 4 ? 0 : 1);
      }
      // Con el umbral en cero ninguna junta bloquea: el tope queda inerte.
      expect(await repository.countOpenOriginated({ ...basket, overflowFillBps: 0 })).toBe(0);
    });

    /**
     * Dos peticiones simultáneas crean **una sola** junta (COPAYNI-156).
     *
     * Es el criterio que el ticket señalaba como «el trabajo real», y no se puede comprobar con un
     * doble: lo que lo sostiene es el cerrojo por cesta tomado dentro de la transacción que
     * inserta. Las dos llamadas se lanzan a la vez a propósito; sin cerrojo las dos leen cero
     * juntas abiertas y las dos escriben.
     */
    it('dos aperturas simultáneas de la misma cesta dejan una sola junta', async () => {
      const ana = await user();
      const guard = { criteria: basketOf(ana), limit: 1 };
      const newCircle = () => Circle.open({ id: randomUUID(), terms: TERMS, originatedBy: ana });

      const results = await Promise.allSettled([
        repository.create(newCircle(), guard),
        repository.create(newCircle(), guard),
      ]);

      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected');
      expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(OpenCircleLimitError);
      expect(await repository.countOpenOriginated(basketOf(ana))).toBe(1);
    });

    it('sin guardián no se comprueba el tope, que es como entra quien solo se une', async () => {
      // `create` sin guardián es el camino de quien no declaró originar: el tope no le alcanza, y
      // la barrera final tampoco debe inventarse una regla que la puerta no aplicó.
      const ana = await user();
      await openCircle(ana);
      await expect(openCircle(ana)).resolves.toBeDefined();
      expect(await repository.countOpenOriginated(basketOf(ana))).toBe(2);
    });

    it('el guardián respeta el umbral: con la junta desbordada deja abrir la siguiente', async () => {
      const ana = await user();
      const circleId = await openCircle(ana);
      // Un turno de dos: la mitad, por debajo del 80 %, así que todavía bloquea.
      await repository.addMembership(circleId, {
        userId: await user(),
        position: 1,
        idempotencyKey: randomUUID(),
        price: frozen(1, TURNS, PAYOUT),
      });
      const criteria = { ...basketOf(ana), overflowFillBps: 8_000 };

      await expect(
        repository.create(Circle.open({ id: randomUUID(), terms: TERMS, originatedBy: ana }), {
          criteria,
          limit: 1,
        }),
      ).rejects.toBeInstanceOf(OpenCircleLimitError);

      // El segundo turno la lleva al 100 %: ya no bloquea y la siguiente se puede abrir.
      await repository.addMembership(circleId, {
        userId: await user(),
        position: 2,
        idempotencyKey: randomUUID(),
        price: frozen(2, TURNS, PAYOUT),
      });
      await expect(
        repository.create(Circle.open({ id: randomUUID(), terms: TERMS, originatedBy: ana }), {
          criteria,
          limit: 1,
        }),
      ).resolves.toBeUndefined();
    });
  });
  /**
   * Las juntas privadas no se descubren (COPAYNI-160).
   *
   * Contra PostgreSQL real y no solo contra el doble porque la exclusión **es** la consulta: vive
   * en `joinable()`, el constructor que comparten el carrusel de recomendadas y el emparejamiento
   * automático. Un doble que filtrara por su cuenta dejaría estas pruebas verdes sobre una
   * exclusión que el adaptador no hace, que es justo el fallo que importa.
   *
   * Los dos caminos se comprueban **por separado** porque fallan distinto: en el carrusel la
   * persona al menos elige, y en el emparejamiento no elige nada —se le asigna la junta que
   * cumple las condiciones—, así que una privada ahí mete a un desconocido en una junta familiar
   * sin que nadie lo invitara. Ese es el peor fallo posible de la épica.
   *
   * Cada prueba que empareja usa **su propio pozo**: `findNearestJoinable` devuelve una junta de
   * toda la tabla, no de las que creó la prueba, así que compartir pozo haría que una prueba
   * emparejara con los restos de la anterior. Los tres son múltiplos de 6 turnos —`CircleTerms`
   * exige cuotas exactas— y están por encima de las bandas que ocupan los demás bloques.
   */
  describe('visibilidad de la junta (COPAYNI-160)', () => {
    const TURNS = 6;
    const startsAfter = LocalDate.parse('2095-12-31');

    const termsOn = (amount: number, startsOn: Period) =>
      CircleTerms.create({
        payout: Money.of(amount, 'PEN'),
        turns: TURNS,
        cadence: Cadence.monthly,
        startsOn,
      });

    const openCircle = async (
      amount: number,
      visibility: CircleVisibility,
      startsOn: Period,
      originatedBy: string | null = null,
    ): Promise<string> => {
      const id = randomUUID();
      await repository.create(
        Circle.open({ id, terms: termsOn(amount, startsOn), originatedBy, visibility }),
      );
      return id;
    };

    const basketOf = (amount: number, userId: string) => ({
      payout: Money.of(amount, 'PEN'),
      months: TURNS,
      cadence: Cadence.monthly,
      startsAfter,
      userId,
    });

    /** Lo que el carrusel ofrecería, de lo que creó esta prueba: la consulta ve toda la tabla. */
    const recommended = async (userId: string, mine: Set<string>): Promise<string[]> =>
      (await repository.listJoinable({ startsAfter, userId, limit: 500 }))
        .map(({ id }) => id)
        .filter((id) => mine.has(id));

    /** Con quién emparejaría el pool a quien pide ese pozo con esas condiciones exactas. */
    const matched = (amount: number, userId: string) =>
      repository.findNearestJoinable(basketOf(amount, userId));

    it('la visibilidad sobrevive al viaje de ida y vuelta', async () => {
      const privada = await openCircle(11_100_000, 'private', Period.of(2096, 1));
      const publica = await openCircle(11_100_000, 'public', Period.of(2096, 1));

      expect((await repository.findById(privada))?.visibility).toBe('private');
      expect((await repository.findById(publica))?.visibility).toBe('public');
      // La lista blanca del dominio y la columna dicen lo mismo sobre la misma fila.
      expect((await repository.findById(privada))?.isDiscoverable()).toBe(false);
      expect((await repository.findById(publica))?.isDiscoverable()).toBe(true);
    });

    it('una junta privada no aparece en las recomendaciones', async () => {
      const ana = await user();
      const privada = await openCircle(11_100_000, 'private', Period.of(2096, 2));
      const publica = await openCircle(11_100_000, 'public', Period.of(2096, 3));

      expect(await recommended(ana, new Set([privada, publica]))).toEqual([publica]);
    });

    it('el emparejamiento no asigna una junta privada, aunque coincida al céntimo', async () => {
      // Pozo propio: aquí lo que se afirma es que **no hay** candidata, así que una junta de otra
      // prueba en el mismo pozo haría pasar o fallar esto por el motivo equivocado.
      const PAYOUT = 10_800_000;
      const ana = await user();
      // Solo existe la privada, y con las condiciones exactas que Ana pide: sin la exclusión
      // sería la respuesta obvia de la consulta.
      const privada = await openCircle(PAYOUT, 'private', Period.of(2096, 4));
      expect(await matched(PAYOUT, ana)).toBeNull();

      // Y cuando además hay una pública, se le ofrece esa, aunque la privada sea **más antigua** y
      // por tanto la que el orden por antigüedad elegiría sin la exclusión.
      const publica = await openCircle(PAYOUT, 'public', Period.of(2096, 5));
      const circle = await matched(PAYOUT, ana);
      expect(circle?.id).toBe(publica);
      expect(circle?.id).not.toBe(privada);
    });

    it('una junta privada no consume el tope de juntas abiertas por cesta', async () => {
      // El tope cuenta por `originated_by`, así que una persona nueva aísla esta prueba sola.
      const ana = await user();
      await openCircle(11_100_000, 'private', Period.of(2096, 6), ana);
      await openCircle(11_100_000, 'private', Period.of(2096, 7), ana);
      // El tope protege la densidad del pool público, y estas dos no están en ese pool.
      expect(await repository.countOpenOriginated(basketOf(11_100_000, ana))).toBe(0);

      await openCircle(11_100_000, 'public', Period.of(2096, 8), ana);
      expect(await repository.countOpenOriginated(basketOf(11_100_000, ana))).toBe(1);
    });

    it('sin juntas privadas nada cambia, y con una no se cuela (equivalencia)', async () => {
      const PAYOUT = 11_400_000;
      const ana = await user();
      const primera = await openCircle(PAYOUT, 'public', Period.of(2096, 9), ana);
      const segunda = await openCircle(PAYOUT, 'public', Period.of(2096, 10), ana);
      const mine = new Set([primera, segunda]);

      /*
       * Con todo público, el filtro nuevo no quita nada: el carrusel devuelve las dos en orden de
       * creación y el emparejamiento la más antigua, que es lo que hacían antes de la columna.
       * Se afirma el valor esperado y no solo «lo mismo que antes»: una prueba que se compara
       * consigo misma pasaría igual si las dos respuestas fueran vacías.
       */
      expect(await recommended(ana, mine)).toEqual([primera, segunda]);
      expect((await matched(PAYOUT, ana))?.id).toBe(primera);
      expect(await repository.countOpenOriginated(basketOf(PAYOUT, ana))).toBe(2);

      // Y una privada en la misma cesta no se cuela por ninguno de los tres caminos. Que tampoco
      // **desplace** a una pública lo cubre la prueba del emparejamiento, donde la privada es la
      // más antigua y por tanto la que la consulta elegiría sin la exclusión.
      await openCircle(PAYOUT, 'private', Period.of(2096, 9), ana);

      expect(await recommended(ana, mine)).toEqual([primera, segunda]);
      expect((await matched(PAYOUT, ana))?.id).toBe(primera);
      expect(await repository.countOpenOriginated(basketOf(PAYOUT, ana))).toBe(2);
    });
  });
});
