import { SlotPricing, SLOT_TYPES } from '@src/modules/circles/domain/services/slot-pricing';
import {
  slotRestriction,
  type TrustProfile,
  type TrustSettings,
} from '@src/modules/circles/domain/services/trust-policy';
import { type CircleVisibility } from '@src/modules/circles/domain/value-objects/circle-visibility';
import {
  SlotPricingRules,
  type SlotPricingRulesProps,
} from '@src/modules/circles/domain/value-objects/slot-pricing-rules';

/**
 * Toda duración que se ofrece deja al menos un puesto que una cuenta nueva puede tomar
 * (COPAYNI-150, decisión del PO del 2026-12-02 de ofrecer 4, 6, 8, 10 y 12 turnos).
 *
 * Es la invariante que hace **construible** una junta, y es independiente de la divisibilidad que
 * fija `divisibility-catalog.spec.ts`: un monto puede dar cuota exacta para una duración y aun así
 * esa duración ser inservible si ningún puesto es tomable. Las dos condiciones tienen que valer.
 *
 * El caso que la rompía era el reparto de `tiers` con pocos turnos, arreglado en COPAYNI-124: el
 * reparto proporcional a secas dejaba los dos grupos en cero y entonces todos los puestos eran
 * `lowest_fees`, el único tipo que exige ingreso declarado. Esta prueba fija la consecuencia de
 * negocio de ese arreglo, no su aritmética, para que no se pierda al tocar `tiers` o al cambiar
 * las proporciones.
 */

/** Parámetros de prueba: no son las reglas de negocio (pending-scope R1 y R4). */
const RULES: SlotPricingRulesProps = {
  fastestShareBps: 2_500,
  highestShareBps: 2_500,
  maxFeeBps: 1_000,
  maxDiscountBps: 500,
  adminFeeBps: 1_200,
  adminFeeMode: 'added_to_installments',
};

const pricing = (overrides: Partial<SlotPricingRulesProps> = {}): SlotPricing =>
  new SlotPricing(SlotPricingRules.create({ ...RULES, ...overrides }));

/**
 * El perfil **público** es el propuesto en R18: Fastest Payout pide 1 círculo completado y el
 * turno intermedio pide comprobante de ingresos. El **privado** es el que decidió COPAYNI-168 el
 * 2026-12-12: ninguno de los dos.
 *
 * Se usa el 1 propuesto y no el 0 configurado hoy a propósito: con 0 la relajación de la privada
 * no se notaría en ninguna de estas pruebas, y la invariante que importa es que el grupo invitado
 * pueda llenar su junta **aunque** Riesgo suba el umbral público.
 */
const TRUST: TrustSettings = {
  fastestMinCompletedCircles: { public: 1, private: 0 },
  lowestFeesRequiresIncome: { public: true, private: false },
};

/**
 * Una cuenta recién verificada: identidad hecha, ningún círculo completado y sin ingreso
 * declarado. Es el perfil con el que entra la mayoría, y el más restringido que puede unirse:
 * sin identidad no puede tomar ningún puesto de ningún tipo.
 */
const NEW_ACCOUNT: TrustProfile = {
  completedCircles: 0,
  identityVerified: true,
  incomeDeclared: false,
};

/** Los puestos de una junta de `turns` turnos que `profile` puede tomar. */
const takeablePositions = (
  turns: number,
  profile: TrustProfile,
  rules: Partial<SlotPricingRulesProps> = {},
  visibility: CircleVisibility = 'public',
  trust: TrustSettings = TRUST,
): number[] => {
  const slots = pricing(rules);
  return Array.from({ length: turns }, (_unused, index) => index + 1).filter(
    (position) =>
      slotRestriction(slots.typeOf(position, turns), profile, trust, visibility) === null,
  );
};

/** Las duraciones que decidió el PO el 2026-12-02 (`CIRCLE_DURATION_OPTIONS`). */
const OFFERED = [4, 6, 8, 10, 12] as const;

describe('Toda duración ofrecida es tomable por una cuenta nueva (COPAYNI-150)', () => {
  it.each(OFFERED)(
    'con %i turnos, una cuenta recién verificada puede tomar algún puesto',
    (turns) => {
      expect(takeablePositions(turns, NEW_ACCOUNT)).not.toHaveLength(0);
    },
  );

  it.each(OFFERED)('con %i turnos, el puesto tomable es el de retorno, el último', (turns) => {
    // El único tipo que una cuenta nueva puede tomar es `highest_return`: `fastest_payout` exige
    // círculos completados y `lowest_fees` exige ingreso declarado. Por eso COPAYNI-124 hace que
    // ceda el grupo rápido y sobreviva el de retorno cuando no caben los dos.
    const positions = takeablePositions(turns, NEW_ACCOUNT);
    expect(positions).toContain(turns);
    expect(pricing().typeOf(turns, turns)).toBe('highest_return');
  });

  it('también vale para las duraciones que la lista no ofrece hoy, de 2 a 12', () => {
    // El rango de COPAYNI-125 puede sustituir la lista y ofrecerlas todas, así que la invariante
    // no debe depender de qué duraciones estén configuradas.
    const turns = Array.from({ length: 11 }, (_unused, index) => index + 2);
    const broken = turns.filter((count) => takeablePositions(count, NEW_ACCOUNT).length === 0);
    expect(broken).toEqual([]);
  });

  it('una cuenta sin identidad verificada no puede tomar ningún puesto de ninguna duración', () => {
    // No es un defecto de las duraciones: es la puerta de entrada del producto, y conviene que
    // esta prueba lo distinga para que un fallo arriba no se confunda con este caso.
    const unverified: TrustProfile = { ...NEW_ACCOUNT, identityVerified: false };
    for (const turns of OFFERED) {
      expect(takeablePositions(turns, unverified)).toHaveLength(0);
    }
  });

  it('con ingreso declarado se abren además los puestos intermedios', () => {
    const withIncome: TrustProfile = { ...NEW_ACCOUNT, incomeDeclared: true };
    // 10 turnos reparten 2 rápidos, 6 intermedios y 2 de retorno: 8 tomables.
    expect(pricing().tiers(10)).toEqual({ fastest: 2, highest: 2 });
    expect(takeablePositions(10, withIncome)).toHaveLength(8);
  });

  it('con un círculo completado se abren todos los puestos', () => {
    const trusted: TrustProfile = {
      completedCircles: 1,
      identityVerified: true,
      incomeDeclared: true,
    };
    for (const turns of OFFERED) {
      expect(takeablePositions(turns, trusted)).toHaveLength(turns);
    }
  });

  it('la invariante depende de que el grupo de retorno tenga proporción: sin ella se rompe', () => {
    // Documenta el acoplamiento en lugar de dejarlo implícito. Con `highestShareBps` en cero y sin
    // ingreso declarado no queda ningún puesto para una cuenta nueva, y eso sería una decisión de
    // negocio con esta consecuencia, no un descuido.
    expect(takeablePositions(10, NEW_ACCOUNT, { highestShareBps: 0 })).toHaveLength(0);
  });

  it('los tres tipos de puesto siguen siendo los que conoce la política de confianza', () => {
    // Si alguien añade un tipo de puesto, `slotRestriction` tiene que decidir sobre él y esta
    // prueba falla hasta que lo haga.
    expect([...SLOT_TYPES]).toEqual(['fastest_payout', 'lowest_fees', 'highest_return']);
  });
});

/**
 * La invariante de arriba dice que toda duración deja **un** puesto tomable, y eso basta para una
 * persona suelta que entra a una junta de desconocidos. Un grupo entero necesita otra cosa: tantos
 * puestos tomables como personas. Es lo que medía COPAYNI-168 el 2026-12-11 y lo que decidió el
 * 2026-12-12.
 */
describe('Un grupo de cuentas nuevas puede llenar su junta privada (COPAYNI-168)', () => {
  const DURATIONS = Array.from({ length: 11 }, (_unused, index) => index + 2);

  it.each(DURATIONS)(
    'con %i turnos, una cuenta recién verificada puede tomar **todos** los puestos de una privada',
    (turns) => {
      expect(takeablePositions(turns, NEW_ACCOUNT, {}, 'private')).toHaveLength(turns);
    },
  );

  it('una familia de tres cuentas nuevas llena su junta de tres turnos', () => {
    // El caso del ticket. En la pública el primero entra y el segundo recibe `income_required`.
    expect(takeablePositions(3, NEW_ACCOUNT, {}, 'private').length).toBeGreaterThanOrEqual(3);
    expect(takeablePositions(3, NEW_ACCOUNT, {}, 'public')).toHaveLength(1);
  });

  /** Los puestos de retorno de una junta de `turns` turnos: uno o dos según el reparto. */
  const returnPositions = (turns: number): number[] =>
    Array.from({ length: turns }, (_unused, index) => index + 1).filter(
      (position) => pricing().typeOf(position, turns) === 'highest_return',
    );

  it.each(DURATIONS)('con %i turnos, la junta pública no cambia de comportamiento', (turns) => {
    // La prueba de equivalencia que pide el ticket: lo relajado es la privada y nada más. Una
    // cuenta nueva sigue teniendo en una pública exactamente los puestos de retorno, que a partir
    // de 8 turnos son dos y no uno.
    expect(takeablePositions(turns, NEW_ACCOUNT, {}, 'public')).toEqual(returnPositions(turns));
  });

  it('la identidad verificada no se relaja: sin ella no hay puesto en una privada tampoco', () => {
    // Es la puerta de entrada del producto y no depende de quién invite. Si esta prueba falla, la
    // relajación se fue de lo que se decidió.
    const unverified: TrustProfile = { ...NEW_ACCOUNT, identityVerified: false };
    for (const turns of DURATIONS) {
      expect(takeablePositions(turns, NEW_ACCOUNT, {}, 'private')).toHaveLength(turns);
      expect(takeablePositions(turns, unverified, {}, 'private')).toHaveLength(0);
    }
  });

  it('la diferencia está en configuración: con los dos perfiles iguales, la privada no se relaja', () => {
    // Lo que pide el criterio de que los dos perfiles se lean de configuración. Si alguien
    // escribiera la excepción en el código, esta prueba seguiría viendo una privada relajada.
    const strict: TrustSettings = {
      fastestMinCompletedCircles: { public: 1, private: 1 },
      lowestFeesRequiresIncome: { public: true, private: true },
    };
    expect(takeablePositions(10, NEW_ACCOUNT, {}, 'private', strict)).toEqual(returnPositions(10));
    expect(takeablePositions(10, NEW_ACCOUNT, {}, 'public', strict)).toEqual(returnPositions(10));
  });

  it('el comprobante de ingresos es lo único que separa a los dos perfiles con el umbral en cero', () => {
    // Deja escrito cuál de los dos ajustes hace el trabajo a cada duración: con el umbral rápido
    // en cero en las dos, la pública todavía pierde los puestos intermedios y la privada no.
    const zeroFastest: TrustSettings = {
      fastestMinCompletedCircles: { public: 0, private: 0 },
      lowestFeesRequiresIncome: { public: true, private: false },
    };
    // 10 turnos: 2 rápidos, 6 intermedios, 2 de retorno.
    expect(takeablePositions(10, NEW_ACCOUNT, {}, 'public', zeroFastest)).toHaveLength(4);
    expect(takeablePositions(10, NEW_ACCOUNT, {}, 'private', zeroFastest)).toHaveLength(10);
  });
});
