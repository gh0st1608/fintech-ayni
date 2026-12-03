import { SlotPricing, SLOT_TYPES } from '@src/modules/circles/domain/services/slot-pricing';
import {
  slotRestriction,
  type TrustProfile,
  type TrustSettings,
} from '@src/modules/circles/domain/services/trust-policy';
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

/** `fastestMinCompletedCircles` propuesto en R18. */
const TRUST: TrustSettings = { fastestMinCompletedCircles: 1 };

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
): number[] => {
  const slots = pricing(rules);
  return Array.from({ length: turns }, (_unused, index) => index + 1).filter(
    (position) => slotRestriction(slots.typeOf(position, turns), profile, TRUST) === null,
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
