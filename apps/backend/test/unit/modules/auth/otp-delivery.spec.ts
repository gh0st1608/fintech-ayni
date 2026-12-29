import {
  ConflictException,
  type SendTextMessageCommand,
  type SendTextMessageCommandOutput,
} from '@aws-sdk/client-pinpoint-sms-voice-v2';
import {
  MessageRejected,
  type SendEmailCommand,
  type SendEmailCommandOutput,
} from '@aws-sdk/client-sesv2';
import { Logger } from '@nestjs/common';

import {
  DevOtpSender,
  UnavailableOtpSender,
} from '@src/modules/auth/infrastructure/crypto/otp.adapters';
import {
  ChannelOtpSender,
  providerFailure,
  SesEmailOtpSender,
  SmsOtpSender,
} from '@src/modules/auth/infrastructure/messaging/aws-otp-senders';
import { resolveOtpLanguage } from '@src/modules/auth/application/ports/auth.ports';
import { InfobipSmsOtpSender } from '@src/modules/auth/infrastructure/messaging/infobip-otp-sender';
import {
  otpEmail,
  otpSmsText,
  otpTtlMinutes,
} from '@src/modules/auth/infrastructure/messaging/otp-messages';
import { selectOtpSender } from '@src/modules/auth/infrastructure/messaging/otp-sender.factory';
import { InfrastructureError } from '@src/shared/errors/app-error';

const CODE = '4821';
const EMAIL = 'ana@correo.pe';
const PHONE = '+51987654321';

/** Todo lo que el sender escribió en los logs, para comprobar que no filtra el código ni el destino. */
function captureLogs(): { text: () => string } {
  const calls: unknown[] = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, method).mockImplementation((...args: unknown[]) => {
      calls.push(args);
    });
  }
  return { text: () => JSON.stringify(calls) };
}

afterEach(() => jest.restoreAllMocks());

describe('Textos del OTP', () => {
  it('redondea la vigencia a minutos, con un mínimo de 1', () => {
    expect(otpTtlMinutes(300)).toBe(5);
    expect(otpTtlMinutes(301)).toBe(6);
    expect(otpTtlMinutes(20)).toBe(1);
  });

  it('el SMS cabe en un segmento GSM-7: sin tildes y hasta 160 caracteres', () => {
    const text = otpSmsText({ code: CODE, ttlSeconds: 300, language: 'es' });
    expect(text).toContain(CODE);
    expect(text).toContain('5 min');
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).toMatch(/^[\x20-\x7E]+$/);
  });

  it('en inglés, el SMS también cabe en un segmento y el email cambia de idioma', () => {
    const sms = otpSmsText({ code: CODE, ttlSeconds: 300, language: 'en' });
    expect(sms).toContain(`code is ${CODE}`);
    expect(sms.length).toBeLessThanOrEqual(160);
    expect(sms).toMatch(/^[ -~]+$/);
    const email = otpEmail({ code: CODE, ttlSeconds: 300, language: 'en' });
    expect(email.subject).toBe('Your Ayni verification code');
    expect(email.html).toContain('<html lang="en">');
    expect(email.text).toContain('5 minutes');
  });

  it('el email trae el código en texto y HTML, y no lo pone en el asunto', () => {
    const email = otpEmail({ code: CODE, ttlSeconds: 600, language: 'es' });
    expect(email.subject).not.toContain(CODE);
    expect(email.text).toContain(CODE);
    expect(email.text).toContain('10 minutos');
    expect(email.html).toContain(`>${CODE}<`);
  });
});

describe('providerFailure', () => {
  it('conserva el nombre y el motivo, nunca el mensaje', () => {
    const error = new ConflictException({
      message: `El número ${PHONE} se dio de baja`,
      $metadata: {},
      Reason: 'DESTINATION_PHONE_NUMBER_OPTED_OUT',
      ResourceType: 'opt-out-list',
      ResourceId: 'default',
    });
    expect(providerFailure(error)).toEqual({
      error: 'ConflictException',
      reason: 'DESTINATION_PHONE_NUMBER_OPTED_OUT',
    });
    expect(providerFailure(new TypeError('x'))).toEqual({ error: 'TypeError' });
    expect(providerFailure('texto')).toEqual({ error: 'Unknown' });
  });
});

describe('SesEmailOtpSender', () => {
  const options = {
    region: 'us-east-1',
    fromAddress: 'Ayni <no-reply@ayni.pe>',
    ttlSeconds: 300,
  };

  it('envía el email al destino con el remitente y el configuration set', async () => {
    const logs = captureLogs();
    const send = jest.fn<Promise<SendEmailCommandOutput>, [SendEmailCommand]>(() =>
      Promise.resolve({ MessageId: 'ses-1', $metadata: {} }),
    );
    const sender = new SesEmailOtpSender({ ...options, configurationSet: 'ayni-otp' }, { send });

    await sender.send({ channel: 'email', destination: EMAIL, code: CODE, language: 'es' });

    const input = send.mock.calls[0]?.[0].input;
    expect(input).toMatchObject({
      FromEmailAddress: 'Ayni <no-reply@ayni.pe>',
      Destination: { ToAddresses: [EMAIL] },
      ConfigurationSetName: 'ayni-otp',
    });
    expect(input?.Content?.Simple?.Body?.Text?.Data).toContain(CODE);
    expect(logs.text()).toContain('ses-1');
    expect(logs.text()).not.toContain(CODE);
    expect(logs.text()).not.toContain(EMAIL);
  });

  it('sin configuration set no lo manda', async () => {
    captureLogs();
    const send = jest.fn(() => Promise.resolve({ MessageId: 'ses-2', $metadata: {} }));
    await new SesEmailOtpSender(options, { send }).send({
      channel: 'email',
      destination: EMAIL,
      code: CODE,
      language: 'es',
    });
    expect(send.mock.calls[0]).toBeDefined();
    expect((send.mock.calls[0] as unknown as [SendEmailCommand])[0].input).not.toHaveProperty(
      'ConfigurationSetName',
    );
  });

  it('si SES rechaza, responde 503 sin filtrar el destino ni el código', async () => {
    const logs = captureLogs();
    const send = jest.fn(() =>
      Promise.reject(
        new MessageRejected({ message: `Email address is not verified: ${EMAIL}`, $metadata: {} }),
      ),
    );
    const failure = new SesEmailOtpSender(options, { send }).send({
      channel: 'email',
      destination: EMAIL,
      code: CODE,
      language: 'es',
    });

    await expect(failure).rejects.toBeInstanceOf(InfrastructureError);
    await expect(failure).rejects.toThrow('El envío del código por email falló (MessageRejected)');
    expect(logs.text()).toContain('auth.otp_send_failed');
    expect(logs.text()).not.toContain(EMAIL);
    expect(logs.text()).not.toContain(CODE);
  });

  it('sin cliente propio crea el del SDK con el endpoint del emulador', () => {
    expect(
      () => new SesEmailOtpSender({ ...options, endpoint: 'http://localhost:4566' }),
    ).not.toThrow();
  });
});

describe('SmsOtpSender', () => {
  const options = { region: 'us-east-1', originationIdentity: 'pool-abc', ttlSeconds: 300 };

  it('envía un SMS transaccional desde la identidad registrada', async () => {
    const logs = captureLogs();
    const send = jest.fn<Promise<SendTextMessageCommandOutput>, [SendTextMessageCommand]>(() =>
      Promise.resolve({ MessageId: 'sms-1', $metadata: {} }),
    );
    await new SmsOtpSender({ ...options, configurationSet: 'ayni-sms' }, { send }).send({
      channel: 'sms',
      destination: PHONE,
      code: CODE,
      language: 'es',
    });

    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      DestinationPhoneNumber: PHONE,
      OriginationIdentity: 'pool-abc',
      MessageType: 'TRANSACTIONAL',
      ConfigurationSetName: 'ayni-sms',
      MessageBody: otpSmsText({ code: CODE, ttlSeconds: 300, language: 'es' }),
    });
    expect(logs.text()).toContain('sms-1');
    expect(logs.text()).not.toContain(PHONE);
    expect(logs.text()).not.toContain(CODE);
  });

  it('si el número se dio de baja, responde 503 con el motivo en el log, sin el número', async () => {
    const logs = captureLogs();
    const send = jest.fn(() =>
      Promise.reject(
        new ConflictException({
          message: `Opted out: ${PHONE}`,
          $metadata: {},
          Reason: 'DESTINATION_PHONE_NUMBER_OPTED_OUT',
          ResourceType: 'opt-out-list',
          ResourceId: 'default',
        }),
      ),
    );
    const failure = new SmsOtpSender(options, { send }).send({
      channel: 'sms',
      destination: PHONE,
      code: CODE,
      language: 'es',
    });

    await expect(failure).rejects.toThrow('El envío del código por SMS falló (ConflictException)');
    expect(logs.text()).toContain('DESTINATION_PHONE_NUMBER_OPTED_OUT');
    expect(logs.text()).not.toContain(PHONE);
  });

  it('sin cliente propio crea el del SDK', () => {
    expect(() => new SmsOtpSender(options)).not.toThrow();
  });
});

describe('ChannelOtpSender', () => {
  it('manda cada canal a su proveedor', async () => {
    const email = { send: jest.fn(() => Promise.resolve()) };
    const sms = { send: jest.fn(() => Promise.resolve()) };
    const sender = new ChannelOtpSender({ email, sms });

    await sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' });
    await sender.send({ channel: 'email', destination: EMAIL, code: CODE, language: 'es' });

    expect(sms.send).toHaveBeenCalledWith({
      channel: 'sms',
      destination: PHONE,
      code: CODE,
      language: 'es',
    });
    expect(email.send).toHaveBeenCalledWith({
      channel: 'email',
      destination: EMAIL,
      code: CODE,
      language: 'es',
    });
  });
});

describe('InfobipSmsOtpSender', () => {
  const options = {
    baseUrl: 'https://ejemplo.api.infobip.com',
    apiKey: 'clave-de-prueba-con-mas-de-32-caracteres',
    sender: 'Ayni',
    ttlSeconds: 300,
    timeoutMs: 5_000,
  };

  /** Respuesta de `POST /sms/3/messages` con la forma que documenta Infobip. */
  function respuesta(groupName: string, httpStatus = 200): Response {
    return {
      ok: httpStatus < 400,
      status: httpStatus,
      json: () =>
        Promise.resolve({
          bulkId: '2034072219640523072',
          messages: [
            {
              messageId: '2250be2d4219-3af1-78856-aabe-1362af1edfd2',
              destination: '51987654321',
              status: { groupId: 1, groupName, id: 26, name: `${groupName}_ACCEPTED` },
              details: { messageCount: 1 },
            },
          ],
        }),
    } as unknown as Response;
  }

  it('manda el texto a /sms/3/messages con el número sin el «+»', async () => {
    const http = jest.fn<Promise<Response>, Parameters<typeof fetch>>(() =>
      Promise.resolve(respuesta('PENDING')),
    );
    const sender = new InfobipSmsOtpSender(options, http);

    await sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' });

    const [url, init] = http.mock.calls[0] ?? [];
    expect(url).toBe('https://ejemplo.api.infobip.com/sms/3/messages');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      Authorization: `App ${options.apiKey}`,
      'Content-Type': 'application/json',
    });
    // La forma del cuerpo es la de la SMS API v3: sender, destinations[].to y content.text.
    expect(JSON.parse(init?.body as string)).toEqual({
      messages: [
        {
          sender: 'Ayni',
          destinations: [{ to: '51987654321' }],
          content: { text: otpSmsText({ code: CODE, ttlSeconds: 300, language: 'es' }) },
        },
      ],
    });
  });

  it('no registra el código, el destino ni la API Key', async () => {
    const logs = captureLogs();
    const http = jest.fn(() => Promise.resolve(respuesta('PENDING')));
    const sender = new InfobipSmsOtpSender(options, http);

    await sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' });

    expect(logs.text()).toContain('auth.otp_sent');
    expect(logs.text()).not.toContain(CODE);
    expect(logs.text()).not.toContain(PHONE);
    expect(logs.text()).not.toContain('51987654321');
    expect(logs.text()).not.toContain(options.apiKey);
  });

  it('un 200 con el mensaje rechazado no se da por enviado', async () => {
    // Infobip responde 200 aunque rechace el mensaje: quedarse en el código HTTP dejaría a la
    // persona esperando un SMS que no va a llegar.
    const logs = captureLogs();
    const http = jest.fn(() => Promise.resolve(respuesta('REJECTED')));
    const sender = new InfobipSmsOtpSender(options, http);

    await expect(
      sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' }),
    ).rejects.toBeInstanceOf(InfrastructureError);
    expect(logs.text()).toContain('REJECTED');
    expect(logs.text()).not.toContain(PHONE);
  });

  it('una respuesta sin la forma documentada tampoco se da por enviada', async () => {
    const http = jest.fn(
      () =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
        }) as unknown as Promise<Response>,
    );
    const sender = new InfobipSmsOtpSender(options, http);

    await expect(
      sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' }),
    ).rejects.toThrow('sin estado');
  });

  it('un error HTTP falla sin filtrar el cuerpo', async () => {
    const logs = captureLogs();
    const http = jest.fn(() => Promise.resolve(respuesta('REJECTED', 401)));
    const sender = new InfobipSmsOtpSender(options, http);

    await expect(
      sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' }),
    ).rejects.toThrow('HTTP 401');
    expect(logs.text()).not.toContain(options.apiKey);
  });

  it('un vencimiento no se reintenta: un segundo intento sería un segundo SMS cobrado', async () => {
    const timeout = Object.assign(new Error(`timeout de ${options.baseUrl}`), {
      name: 'TimeoutError',
    });
    const http = jest.fn(() => Promise.reject(timeout));
    const sender = new InfobipSmsOtpSender(options, http);

    await expect(
      sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' }),
    ).rejects.toThrow('TimeoutError');
    expect(http).toHaveBeenCalledTimes(1);
  });
});

describe('selectOtpSender', () => {
  const base = { region: 'us-east-1', codeTtlSeconds: 300 };

  it('con el código de desarrollo no envía nada', () => {
    const selection = selectOtpSender({ ...base, delivery: 'none', devCode: '1234' });
    expect(selection.sender).toBeInstanceOf(DevOtpSender);
    expect(selection.activeChannels).toEqual([]);
  });

  it('sin proveedor responde 503', async () => {
    const selection = selectOtpSender({ ...base, delivery: 'none' });
    expect(selection.sender).toBeInstanceOf(UnavailableOtpSender);
    await expect(
      selection.sender.send({ channel: 'email', destination: EMAIL, code: CODE, language: 'es' }),
    ).rejects.toBeInstanceOf(InfrastructureError);
  });

  it('con aws activa solo los canales configurados; el otro sigue en 503', async () => {
    const onlyEmail = selectOtpSender({
      ...base,
      delivery: 'aws',
      emailFrom: 'no-reply@ayni.pe',
      sesConfigurationSet: 'ayni-otp',
      sesEndpoint: 'http://localhost:4566',
    });
    expect(onlyEmail.activeChannels).toEqual(['email']);
    await expect(
      onlyEmail.sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' }),
    ).rejects.toThrow('No hay proveedor de envío de OTP configurado');

    const both = selectOtpSender({
      ...base,
      delivery: 'aws',
      emailFrom: 'no-reply@ayni.pe',
      smsOriginationIdentity: 'pool-abc',
      smsConfigurationSet: 'ayni-sms',
    });
    expect(both.activeChannels).toEqual(['email', 'sms']);
    expect(both.sender).toBeInstanceOf(ChannelOtpSender);
  });

  it('con infobip el SMS va por Infobip y el email se queda en SES', () => {
    const selection = selectOtpSender({
      ...base,
      delivery: 'aws',
      emailFrom: 'no-reply@ayni.pe',
      smsProvider: 'infobip',
      infobipBaseUrl: 'https://ejemplo.api.infobip.com',
      infobipApiKey: 'clave-de-prueba-con-mas-de-32-caracteres',
      infobipSender: 'Ayni',
      // La identidad de AWS sigue puesta y no se usa: manda el proveedor, no lo que sobra.
      smsOriginationIdentity: 'pool-abc',
    });

    expect(selection.activeChannels).toEqual(['email', 'sms']);
    const senders = (selection.sender as unknown as { senders: Record<string, unknown> }).senders;
    expect(senders.sms).toBeInstanceOf(InfobipSmsOtpSender);
    expect(senders.email).toBeInstanceOf(SesEmailOtpSender);
  });

  it('con un dato de Infobip a medias el SMS queda apagado, no a medio configurar', async () => {
    const selection = selectOtpSender({
      ...base,
      delivery: 'aws',
      emailFrom: 'no-reply@ayni.pe',
      smsProvider: 'infobip',
      infobipBaseUrl: 'https://ejemplo.api.infobip.com',
      infobipSender: 'Ayni',
    });

    expect(selection.activeChannels).toEqual(['email']);
    await expect(
      selection.sender.send({ channel: 'sms', destination: PHONE, code: CODE, language: 'es' }),
    ).rejects.toThrow('No hay proveedor de envío de OTP configurado');
  });
});

describe('resolveOtpLanguage', () => {
  it('usa la preferencia guardada, luego el idioma de la petición y, si no, español', () => {
    expect(resolveOtpLanguage('en', 'es')).toBe('en');
    expect(resolveOtpLanguage(null, 'en-US,en;q=0.9')).toBe('en');
    expect(resolveOtpLanguage('pt', 'EN_gb')).toBe('en');
    expect(resolveOtpLanguage(undefined, 'fr')).toBe('es');
    expect(resolveOtpLanguage()).toBe('es');
  });
});
