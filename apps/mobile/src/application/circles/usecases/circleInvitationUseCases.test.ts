import {
  InvalidInvitationCodeError,
  InvitationNotFoundError,
  InvitationNotUsableError,
} from '@/domain/circles/CircleInvitation';
import { NationalIdRequiredError } from '@/domain/circles/JoinedCircle';
import { AppError } from '@/domain/shared/errors/AppError';
import { InMemoryCircleInvitationsRepository } from '@/infrastructure/circles/InMemoryCircleInvitationsRepository';
import { FakeIdGenerator } from '@test/fakes/ports';

import {
  AcceptCircleInvitationUseCase,
  CapturePendingInvitationUseCase,
  DeclineCircleInvitationUseCase,
  PreviewCircleInvitationUseCase,
  TakePendingInvitationUseCase,
} from './circleInvitationUseCases';

const CODE = 'AYNA2345';
const TERMS = '2026-11';

function setup() {
  const repository = new InMemoryCircleInvitationsRepository({ latencyMs: 0, currency: 'PEN' });
  const ids = new FakeIdGenerator();
  return {
    repository,
    ids,
    preview: new PreviewCircleInvitationUseCase(repository),
    accept: new AcceptCircleInvitationUseCase(repository, ids),
    decline: new DeclineCircleInvitationUseCase(repository),
  };
}

/** Un almacenamiento de código pendiente, con el mínimo del puerto. */
function pendingStore(initial: string | null = null) {
  let code = initial;
  return {
    get: () => Promise.resolve(code),
    save: (value: string) => {
      code = value;
      return Promise.resolve();
    },
    clear: () => {
      code = null;
      return Promise.resolve();
    },
    get current() {
      return code;
    },
  };
}

describe('Mirar la invitación (COPAYNI-162)', () => {
  it('normaliza lo que se teclea al dictado antes de pedirla', async () => {
    const { preview, repository } = setup();
    const spy = jest.spyOn(repository, 'preview');

    await preview.execute('  ayna-2345 ');

    expect(spy).toHaveBeenCalledWith(CODE, undefined);
  });

  it('un código que no cabe en el alfabeto no llega al servidor', async () => {
    const { preview, repository } = setup();
    const spy = jest.spyOn(repository, 'preview');

    // Una O en vez de un cero: adivinarla podría llevar a la junta de otra persona.
    await expect(preview.execute('AYNAO345')).rejects.toThrow(InvalidInvitationCodeError);
    expect(spy).not.toHaveBeenCalled();
  });

  it('«no existe» llega como un error de dominio, no como un 404 suelto', async () => {
    const { preview } = setup();

    await expect(preview.execute('ZZZZ2345')).rejects.toThrow(InvitationNotFoundError);
  });
});

describe('Entrar con la invitación (COPAYNI-162)', () => {
  it('reintentar el mismo turno repite la clave; cambiar de turno genera otra', async () => {
    const { accept, repository } = setup();
    const spy = jest.spyOn(repository, 'accept');

    await accept.execute(CODE, 6, TERMS);
    await accept.execute(CODE, 6, TERMS);
    await accept.execute(CODE, 5, TERMS);

    const keys = spy.mock.calls.map(([, , key]) => key);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('los cuatro motivos salen con su razón, para poder decir cuál pasó', async () => {
    const { accept } = setup();

    // 'AYNA2346' es la sembrada como anulada.
    await expect(accept.execute('AYNA2346', 6, TERMS)).rejects.toMatchObject({
      code: 'INVITATION_NOT_USABLE',
      reason: 'revoked',
    });
  });

  it('un motivo que la app no conoce no acusa a nadie: se queda en «la usó otra persona»', async () => {
    const { accept, repository } = setup();
    jest.spyOn(repository, 'accept').mockRejectedValueOnce(
      new AppError('conflict', 'Nope', {
        code: 'INVITATION_NOT_USABLE',
        fieldErrors: { reason: 'quien_sabe' },
      }),
    );

    const error = await accept.execute(CODE, 6, TERMS).catch((one: unknown) => one);

    expect(error).toBeInstanceOf(InvitationNotUsableError);
    expect((error as InvitationNotUsableError).reason).toBe('alreadyUsed');
  });

  it('la invitación no exime las reglas del producto: sus rechazos llegan traducidos', async () => {
    const { accept, repository } = setup();
    jest
      .spyOn(repository, 'accept')
      .mockRejectedValueOnce(new AppError('validation', 'Nope', { code: 'NATIONAL_ID_REQUIRED' }));

    await expect(accept.execute(CODE, 6, TERMS)).rejects.toThrow(NationalIdRequiredError);
  });
});

describe('Rechazar la invitación (COPAYNI-162)', () => {
  it('rechazar dos veces dice que ya se rechazó', async () => {
    const { decline } = setup();

    await decline.execute(CODE);

    await expect(decline.execute(CODE)).rejects.toMatchObject({
      code: 'INVITATION_NOT_USABLE',
      reason: 'declined',
    });
  });
});

describe('El código de un enlace abierto sin sesión (COPAYNI-162)', () => {
  it('se guarda normalizado y se recoge una sola vez', async () => {
    const pending = pendingStore();
    const capture = new CapturePendingInvitationUseCase(pending);
    const take = new TakePendingInvitationUseCase(pending);

    expect(await capture.execute('ayna-2345')).toBe(true);
    expect(pending.current).toBe(CODE);

    expect(await take.execute()).toBe(CODE);
    // Se consume al recogerlo: no vuelve a llevar a la invitación en cada arranque.
    expect(await take.execute()).toBeNull();
  });

  it('un enlace con un código roto no rompe la navegación', async () => {
    const pending = pendingStore();
    const capture = new CapturePendingInvitationUseCase(pending);

    expect(await capture.execute('AYNAO345')).toBe(false);
    expect(await capture.execute(undefined)).toBe(false);
    expect(pending.current).toBeNull();
  });

  it('un almacenamiento que falla no impide entrar a la app', async () => {
    const broken = {
      get: () => Promise.reject(new Error('nope')),
      save: () => Promise.reject(new Error('nope')),
      clear: () => Promise.resolve(),
    };

    expect(await new CapturePendingInvitationUseCase(broken).execute(CODE)).toBe(false);
    expect(await new TakePendingInvitationUseCase(broken).execute()).toBeNull();
  });
});
