import {
  canApproveParameter,
  canProposeParameter,
  PARAMETER_CATALOG,
  PARAMETER_DOMAIN_PROPOSERS,
  PARAMETER_DOMAINS,
  type ParameterDefinition,
  type ParameterDomain,
  parameterDefinition,
  RETROACTIVITY_GROUPS,
} from '@src/modules/parameters/domain/catalog';

/**
 * Quién propone y quién aprueba cada parámetro (COPAYNI-141).
 *
 * El ticket pide una prueba por cada combinación de rol y grupo, y aquí está la matriz completa:
 * 5 roles × 5 dominios para proponer, y 5 roles × 5 dominios × 3 grupos para decidir. Se recorre
 * en lugar de enumerarse a mano, porque lo que hay que fijar es la **tabla**, y una lista escrita
 * a mano se desincroniza de ella en el primer cambio.
 */
const ROLES = ['support', 'operations', 'finance', 'admin', 'super_admin'] as const;

/** Una definición cualquiera con el dominio y el grupo que la prueba necesita. */
const definitionOf = (
  domain: ParameterDomain,
  group: (typeof RETROACTIVITY_GROUPS)[number],
): ParameterDefinition => ({
  key: 'PRUEBA',
  domain,
  group,
  type: 'integer',
  editable: true,
});

describe('Permisos por dominio y por retroactividad (COPAYNI-141)', () => {
  it('cada parámetro del catálogo declara su dominio', () => {
    // Lo garantiza el tipo; la prueba fija que ninguno quede en un dominio inventado.
    for (const definition of PARAMETER_CATALOG) {
      expect(PARAMETER_DOMAINS).toContain(definition.domain);
    }
    expect(PARAMETER_CATALOG).toHaveLength(55);
  });

  describe('proponer: la matriz de rol × dominio', () => {
    it.each(PARAMETER_DOMAINS)('%s solo lo propone quien declara la tabla', (domain) => {
      const allowed = PARAMETER_DOMAIN_PROPOSERS[domain];
      for (const role of ROLES) {
        expect(canProposeParameter(definitionOf(domain, 'entry_gate'), [role])).toBe(
          allowed.includes(role),
        );
      }
    });

    it('soporte no propone nada, en ningún dominio', () => {
      for (const domain of PARAMETER_DOMAINS) {
        expect(canProposeParameter(definitionOf(domain, 'entry_gate'), ['support'])).toBe(false);
      }
    });

    it('un parámetro no configurable sigue teniendo dueño de dominio', () => {
      /*
       * `canProposeParameter` responde solo por el dominio: que nadie pueda cambiarlo en caliente
       * es una propiedad del parámetro, no una falta de permiso, y la rechaza la validación con su
       * motivo. Responder 403 a algo que nadie puede cambiar le mentiría a quien pregunta.
       */
      const closed = { ...definitionOf('risk', 'read_at_runtime'), editable: false };
      expect(canProposeParameter(closed, ['finance'])).toBe(true);
      expect(canProposeParameter(closed, ['operations'])).toBe(false);
    });
  });

  describe('decidir: hacen falta el dominio y la retroactividad', () => {
    it('quien gestiona el catálogo comercial no aprueba lo que alcanza a lo ya firmado', () => {
      // `operations` propone el catálogo comercial…
      expect(canProposeParameter(definitionOf('commercial', 'entry_gate'), ['operations'])).toBe(
        true,
      );
      // …y no decide uno que se congela al aceptar, aunque sea de su dominio.
      expect(
        canApproveParameter(definitionOf('commercial', 'frozen_on_accept'), ['operations']),
      ).toBe(false);
    });

    it('tener la retroactividad sin el dominio tampoco alcanza', () => {
      // `finance` aprueba la puerta de entrada por retroactividad…
      expect(canApproveParameter(definitionOf('commercial', 'entry_gate'), ['finance'])).toBe(true);
      // …pero identidad no es su dominio, así que no la decide.
      expect(canApproveParameter(definitionOf('identity', 'entry_gate'), ['finance'])).toBe(false);
    });

    it.each(RETROACTIVITY_GROUPS)('super_admin decide cualquier dominio en %s', (group) => {
      for (const domain of PARAMETER_DOMAINS) {
        expect(canApproveParameter(definitionOf(domain, group), ['super_admin'])).toBe(true);
      }
    });

    it('la matriz completa de rol × dominio × grupo no tiene sorpresas', () => {
      // Lo que se fija: decidir **nunca** es más permisivo que proponer.
      for (const domain of PARAMETER_DOMAINS) {
        for (const group of RETROACTIVITY_GROUPS) {
          for (const role of ROLES) {
            const definition = definitionOf(domain, group);
            if (canApproveParameter(definition, [role])) {
              expect(canProposeParameter(definition, [role])).toBe(true);
            }
          }
        }
      }
    });
  });

  describe('los parámetros reales caen donde deben', () => {
    const domainOf = (key: string): ParameterDomain => parameterDefinition(key)!.domain;

    it('el cargo por mora es de riesgo y no lo propone quien gestiona la oferta', () => {
      expect(domainOf('LATE_FEE_BPS')).toBe('risk');
      expect(canProposeParameter(parameterDefinition('LATE_FEE_BPS')!, ['operations'])).toBe(false);
      expect(canProposeParameter(parameterDefinition('LATE_FEE_BPS')!, ['finance'])).toBe(true);
    });

    it('los planes de ahorro son catálogo comercial y el cargo por mora no', () => {
      // Es el ejemplo del ticket: «quien gestiona el ahorro no pueda cambiar el cargo por mora».
      expect(domainOf('SAVING_PLANS')).toBe('commercial');
      expect(canProposeParameter(parameterDefinition('SAVING_PLANS')!, ['operations'])).toBe(true);
      expect(canProposeParameter(parameterDefinition('LATE_FEE_BPS')!, ['operations'])).toBe(false);
    });

    it('los gastos de administración son de precio, no de catálogo', () => {
      expect(domainOf('ADMIN_FEE_BPS')).toBe('pricing');
      expect(canProposeParameter(parameterDefinition('ADMIN_FEE_BPS')!, ['operations'])).toBe(
        false,
      );
    });

    it('la zona de negocio y los plazos del personal son operativos, no catálogo', () => {
      // Si fueran catálogo, quien gestiona la oferta podría mover la zona horaria del producto.
      expect(domainOf('BUSINESS_TIME_ZONE')).toBe('operational');
      expect(domainOf('STAFF_APPROVAL_TTL_HOURS')).toBe('operational');
    });
  });
});
