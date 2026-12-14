import { GetOriginationPermissionUseCase } from '@src/modules/circles/application/use-cases/get-origination-permission.use-case';
import {
  assertCanOriginate,
  type OriginateNotAllowedError,
  type OriginatorSettings,
} from '@src/modules/circles/domain/services/originator-policy';
import { type InstallmentRecord } from '@src/modules/circles/domain/services/payment-streak';
import { TestClock } from '@test/support/create-test-app';
import {
  assignmentResolver,
  cycleSettingsResolver,
  historyWith,
  JOIN_NOW,
  originatorResolver,
  paidInstallmentsBefore,
} from '@test/support/join-circle.fixture';

/**
 * Saber **antes** del flujo si puedo abrir una junta (COPAYNI-154).
 *
 * Lo que se fija aquí es que la respuesta diga el motivo con sus dos cifras y que sean las mismas
 * que devolvería el rechazo al confirmar: una pantalla que promete «puedes» y un confirmar que
 * responde «todavía no» es exactamente el recorrido que el ticket existe para evitar.
 */
const ANA = { userId: 'ana' };

/** Los umbrales decididos por el PO: 6 cuotas, 1 junta terminada en la pública, 0 en la privada. */
const DECIDED: Partial<OriginatorSettings> = {};

function setup(options: {
  completed?: number;
  installments?: readonly InstallmentRecord[];
  expulsions?: number;
  originator?: Partial<OriginatorSettings>;
}) {
  return new GetOriginationPermissionUseCase(
    historyWith(
      options.completed ?? 0,
      options.installments ?? paidInstallmentsBefore(6),
      options.expulsions ?? 0,
    ),
    originatorResolver(options.originator ?? DECIDED),
    cycleSettingsResolver(),
    assignmentResolver(),
    new TestClock(JOIN_NOW),
  );
}

describe('GetOriginationPermissionUseCase (COPAYNI-154)', () => {
  it('quien cumple el perfil puede abrir las dos clases de junta', async () => {
    const permission = await setup({ completed: 1 }).execute(ANA);

    expect(permission).toEqual({
      public: { allowed: true, reason: null, required: null, current: null },
      private: { allowed: true, reason: null, required: null, current: null },
    });
  });

  it('con las cuotas pero sin junta terminada, la privada sí y la pública no', async () => {
    // El caso que la épica existe para habilitar (COPAYNI-163): una familia de cuentas nuevas
    // abre su junta entre ellas, y la pública le sigue pidiendo una junta terminada.
    const permission = await setup({ completed: 0 }).execute(ANA);

    expect(permission.private).toMatchObject({ allowed: true, reason: null });
    expect(permission.public).toEqual({
      allowed: false,
      reason: 'completed_circle_required',
      required: 1,
      current: 0,
    });
  });

  it('a quien le faltan cuotas se le dice cuántas tiene y cuántas se piden', async () => {
    // Las dos cifras son el ticket entero: con «no puedes» la app escribe un mensaje genérico, y
    // con `required` y `current` escribe «te faltan 2».
    const permission = await setup({
      completed: 1,
      installments: paidInstallmentsBefore(4),
    }).execute(ANA);

    for (const visibility of ['public', 'private'] as const) {
      expect(permission[visibility]).toEqual({
        allowed: false,
        reason: 'payment_history_required',
        required: 6,
        current: 4,
      });
    }
  });

  it('a quien ya expulsaron se le dice eso y no que le faltan cuotas', async () => {
    // Es el único motivo que no se arregla esperando, y por eso va primero (COPAYNI-163):
    // mandarle a pagar seis meses para volver al mismo sitio sería mentirle.
    const permission = await setup({
      completed: 1,
      installments: paidInstallmentsBefore(0),
      expulsions: 1,
    }).execute(ANA);

    expect(permission.public).toEqual({
      allowed: false,
      reason: 'clean_record_required',
      required: 0,
      current: 1,
    });
    expect(permission.private).toMatchObject({ reason: 'clean_record_required' });
  });

  it('con los umbrales en cero, cualquiera puede abrir las dos', async () => {
    // El valor por omisión del catálogo, que es con el que corre el producto hasta que Riesgo
    // encienda la puerta: esta respuesta no puede inventarse un requisito que no está puesto.
    const permission = await setup({
      installments: paidInstallmentsBefore(0),
      originator: { minPaidInstallments: 0, minCompletedCircles: { public: 0, private: 0 } },
    }).execute(ANA);

    expect(permission.public.allowed).toBe(true);
    expect(permission.private.allowed).toBe(true);
  });

  it('dice exactamente lo mismo que el rechazo al confirmar', async () => {
    /*
     * El guardián de la promesa: las dos respuestas salen de `originatorGap`, así que si alguien
     * recalcula una de las dos por su cuenta, esta prueba cae. Compara contra los detalles del
     * 422, que son los que la app lee hoy en el camino de confirmar.
     */
    const profile = { paidInstallments: 4, completedCircles: 0, expulsions: 0 };
    const settings = {
      minPaidInstallments: 6,
      minCompletedCircles: { public: 1, private: 0 },
      maxExpulsions: 0,
    };
    const permission = await setup({
      completed: profile.completedCircles,
      installments: paidInstallmentsBefore(profile.paidInstallments),
    }).execute(ANA);

    let thrown: OriginateNotAllowedError | null = null;
    try {
      assertCanOriginate(profile, settings, 'public');
    } catch (error) {
      thrown = error as OriginateNotAllowedError;
    }

    expect(thrown?.details).toEqual({
      reason: permission.public.reason,
      required: String(permission.public.required),
      current: String(permission.public.current),
    });
  });
});
