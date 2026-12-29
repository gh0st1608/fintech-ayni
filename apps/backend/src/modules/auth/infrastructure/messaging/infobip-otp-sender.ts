import { Logger } from '@nestjs/common';

import { InfrastructureError } from '../../../../shared/errors/app-error';
import { type OtpSenderPort } from '../../application/ports/auth.ports';
import { otpSmsText } from './otp-messages';

type OtpMessage = Parameters<OtpSenderPort['send']>[0];
type Fetch = typeof fetch;

export interface InfobipSmsOtpSenderOptions {
  /**
   * La de la cuenta, del portal: `https://<algo>.api.infobip.com`. Infobip no tiene una URL
   * genérica y usar la de un ejemplo no funciona.
   */
  baseUrl: string;
  /** API Key de Infobip, con el permiso `sms:message:send`. Es un secreto: nunca se registra. */
  apiKey: string;
  /**
   * Remitente que ve quien recibe el mensaje. En Perú puede no admitirse uno alfanumérico como
   * «Ayni»: eso es justo lo que responde la pregunta 2 del spike (COPAYNI-200). Durante la prueba
   * gratuita, la documentación de Infobip indica que funciona el remitente `ServiceSMS`.
   */
  sender: string;
  /** Vigencia del código, para el texto del mensaje. */
  ttlSeconds: number;
  timeoutMs: number;
}

/** Resultado de un mensaje. Todo opcional: no se confía en la forma de lo que llegue. */
interface SendSmsResult {
  messageId?: string;
  destination?: string;
  status?: { groupName?: string; name?: string; description?: string };
}

/** Respuesta documentada de `POST /sms/3/messages`. */
interface SendSmsBody {
  bulkId?: string;
  messages?: SendSmsResult[];
}

/**
 * Grupos de estado que significan «Infobip se hizo cargo del mensaje».
 *
 * `PENDING` es el que devuelve el envío correcto según la documentación; `DELIVERED` cubre el caso
 * de que conteste ya entregado. Cualquier otro grupo —y en particular un rechazo— se trata como
 * fallo, porque **Infobip responde 200 aunque rechace el mensaje**: quedarse en el código HTTP
 * daría por enviado un código que nunca sale, y la persona se quedaría esperando un SMS que no
 * llega. [verificar con Infobip la lista completa de grupos: la documentación consultada solo
 * muestra PENDING en su ejemplo]
 */
const ACCEPTED_STATUS_GROUPS = new Set(['PENDING', 'DELIVERED']);

/**
 * SMS del OTP con la SMS API de Infobip (COPAYNI-200, fase 1).
 *
 * Usa la **SMS API v3** (`POST /sms/3/messages`) y no la API de 2FA, aunque el spike se probara con
 * 2FA: nuestro backend ya es dueño del ciclo del código —`AuthChallenge`, el hasheado, los intentos,
 * los reenvíos y la política R10— y 2FA lo duplicaría, generando su propio PIN y su propio contador.
 * Este adaptador solo entrega el texto de un código que ya existe, que es lo que pide
 * `OtpSenderPort`.
 *
 * Nunca registra el código, el número de destino ni la API Key.
 */
export class InfobipSmsOtpSender implements OtpSenderPort {
  private readonly logger = new Logger('Auth');

  constructor(
    private readonly options: InfobipSmsOtpSenderOptions,
    private readonly http: Fetch = fetch,
  ) {}

  async send({ destination, code, language }: OtpMessage): Promise<void> {
    const response = await this.post({
      messages: [
        {
          sender: this.options.sender,
          // Infobip pide E.164 **sin** el `+`, y nuestro dominio lo guarda con él. La conversión
          // vive aquí, en el adaptador, y no en el dominio: es un detalle de este proveedor.
          destinations: [{ to: destination.replace(/^\+/, '') }],
          // El texto ya viene en GSM-7 sin tildes (otp-messages.ts): un solo acento bajaría el
          // segmento de 160 a 70 caracteres y facturaría doble.
          content: { text: otpSmsText({ code, ttlSeconds: this.options.ttlSeconds, language }) },
        },
      ],
    });

    if (!response.ok) {
      // Solo el estado: el cuerpo del error puede traer el número de destino.
      this.logger.error({
        event: 'auth.otp_send_failed',
        channel: 'sms',
        provider: 'infobip',
        status: response.status,
      });
      throw new InfrastructureError(`El envío del código por SMS falló (HTTP ${response.status})`);
    }

    const result = await this.firstResult(response);
    const group = result?.status?.groupName;

    if (!group || !ACCEPTED_STATUS_GROUPS.has(group)) {
      this.logger.error({
        event: 'auth.otp_send_failed',
        channel: 'sms',
        provider: 'infobip',
        status: response.status,
        statusGroup: group ?? 'desconocido',
        // El nombre del estado dice por qué se rechazó; no lleva el destino.
        statusName: result?.status?.name,
      });
      throw new InfrastructureError(`El envío del código por SMS falló (${group ?? 'sin estado'})`);
    }

    this.logger.log({
      event: 'auth.otp_sent',
      channel: 'sms',
      provider: 'infobip',
      language,
      messageId: result?.messageId,
      statusGroup: group,
    });
  }

  private async post(body: unknown): Promise<Response> {
    try {
      return await this.http(`${this.options.baseUrl}/sms/3/messages`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `App ${this.options.apiKey}`,
        },
        body: JSON.stringify(body),
        // Sin reintento, a diferencia de los adaptadores de AWS: una petición que venció puede
        // haber salido igual, y repetirla manda —y cobra— un segundo SMS. Quien reintenta es la
        // persona, con el reenvío, que sí pasa por el cooldown y el contador de la política R10.
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      // Solo el nombre del error (p. ej. TimeoutError): el mensaje puede traer la URL.
      throw new InfrastructureError(
        `El envío del código por SMS falló (${(error as { name?: string } | null)?.name ?? 'error'})`,
      );
    }
  }

  /** El resultado del único mensaje enviado. `null` si la respuesta no tiene la forma documentada. */
  private async firstResult(response: Response): Promise<SendSmsResult | null> {
    try {
      const body = (await response.json()) as SendSmsBody;
      return body.messages?.[0] ?? null;
    } catch {
      return null;
    }
  }
}
