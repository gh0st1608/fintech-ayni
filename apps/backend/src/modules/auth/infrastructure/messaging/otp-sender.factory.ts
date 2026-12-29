import { type OtpSenderPort } from '../../application/ports/auth.ports';
import { DevOtpSender, UnavailableOtpSender } from '../crypto/otp.adapters';
import { ChannelOtpSender, SesEmailOtpSender, SmsOtpSender } from './aws-otp-senders';
import { InfobipSmsOtpSender } from './infobip-otp-sender';

/** Configuración validada del envío (config/env.validation.ts). */
export interface OtpDeliverySettings {
  delivery: 'none' | 'aws';
  devCode?: string;
  region: string;
  codeTtlSeconds: number;
  emailFrom?: string;
  sesConfigurationSet?: string;
  sesEndpoint?: string;
  smsOriginationIdentity?: string;
  smsConfigurationSet?: string;
  /**
   * Quién entrega el SMS. Sin valor, AWS: es lo que había antes de que existiera esta opción y
   * ningún despliegue cambia de proveedor por actualizar.
   */
  smsProvider?: 'aws' | 'infobip';
  infobipBaseUrl?: string;
  infobipApiKey?: string;
  infobipSender?: string;
}

/**
 * Espera máxima del envío por Infobip, igual que la de los adaptadores de AWS: la solicitud del
 * código espera a que termine, así que un proveedor lento no debe dejarla colgada.
 */
const INFOBIP_TIMEOUT_MS = 5_000;

export interface OtpSenderSelection {
  sender: OtpSenderPort;
  /** Canales que envían de verdad; el resto responde 503 (o nada, con el código de desarrollo). */
  activeChannels: ('email' | 'sms')[];
}

/**
 * Elige cómo se envía el OTP:
 * - `OTP_DEV_CODE`: no envía nada (solo desarrollo; la validación lo prohíbe con `aws`).
 * - `aws`: email por SES y SMS por End User Messaging SMS, cada uno si tiene su configuración.
 * - Sin proveedor: 503, nunca un código dado por enviado que no llega.
 */
export function selectOtpSender(settings: OtpDeliverySettings): OtpSenderSelection {
  if (settings.devCode) return { sender: new DevOtpSender(), activeChannels: [] };
  if (settings.delivery === 'none') {
    return { sender: new UnavailableOtpSender(), activeChannels: [] };
  }
  const unavailable = new UnavailableOtpSender();
  const ttlSeconds = settings.codeTtlSeconds;
  const email = settings.emailFrom
    ? new SesEmailOtpSender({
        region: settings.region,
        fromAddress: settings.emailFrom,
        ttlSeconds,
        ...(settings.sesConfigurationSet && { configurationSet: settings.sesConfigurationSet }),
        ...(settings.sesEndpoint && { endpoint: settings.sesEndpoint }),
      })
    : null;
  const sms = selectSmsSender(settings, ttlSeconds);
  return {
    sender: new ChannelOtpSender({ email: email ?? unavailable, sms: sms ?? unavailable }),
    activeChannels: [...(email ? ['email' as const] : []), ...(sms ? ['sms' as const] : [])],
  };
}

/**
 * El canal de SMS, o `null` si su proveedor no está configurado del todo.
 *
 * Cada proveedor necesita sus propios datos y no hay mezcla posible: con `infobip` faltando
 * cualquiera de los tres, el canal se queda apagado y responde 503, que es preferible a dar por
 * enviado un código que no sale. La validación de la configuración ya lo impide antes de arrancar
 * (config/env.validation.ts); esto es la segunda red.
 */
function selectSmsSender(settings: OtpDeliverySettings, ttlSeconds: number): OtpSenderPort | null {
  if (settings.smsProvider === 'infobip') {
    const { infobipBaseUrl, infobipApiKey, infobipSender } = settings;
    if (!infobipBaseUrl || !infobipApiKey || !infobipSender) return null;
    return new InfobipSmsOtpSender({
      baseUrl: infobipBaseUrl,
      apiKey: infobipApiKey,
      sender: infobipSender,
      ttlSeconds,
      timeoutMs: INFOBIP_TIMEOUT_MS,
    });
  }
  if (!settings.smsOriginationIdentity) return null;
  return new SmsOtpSender({
    region: settings.region,
    originationIdentity: settings.smsOriginationIdentity,
    ttlSeconds,
    ...(settings.smsConfigurationSet && { configurationSet: settings.smsConfigurationSet }),
  });
}
