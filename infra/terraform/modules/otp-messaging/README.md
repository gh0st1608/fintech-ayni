# Módulo `otp-messaging`

Envío del código de verificación (OTP) de la API (pending-scope T6): email con **Amazon SES v2** y SMS con **AWS End User Messaging SMS** o con la **SMS API de Infobip**. Crea solo lo que se usa en cada canal y entrega a la API el permiso mínimo para enviar y las variables de entorno correspondientes.

- **Email:** identidad del dominio remitente con Easy DKIM de 2048 bits. Un configuration set exige TLS, registra métricas de reputación y manda rebotes y quejas a la lista de supresión. Si se pasa la zona de Route 53, también publica los 3 registros DKIM.
- **SMS con AWS (`sms`):** configuration set con mensajes transaccionales. La identidad de origen (número, pool o sender ID) **no** la crea el módulo: su registro depende del país y tiene un trámite propio.
- **SMS con Infobip (`infobip`):** **no crea nada en AWS**. El envío sale por HTTPS con una API Key, así que no hay identidad de origen que registrar ni permiso de IAM que conceder; el módulo solo entrega las variables de entorno. La API Key es un secreto y se inyecta aparte, por la variable `secrets` del stack (COPAYNI-200).
- **`sms` e `infobip` son excluyentes:** son dos proveedores del mismo canal y configurar los dos es un error de la variable, no una preferencia.
- **Permisos:** `ses:SendEmail` solo desde el dominio verificado (condición `ses:FromAddress`) y `sms-voice:SendTextMessage` solo desde la identidad registrada, cada uno con su configuration set. No incluye permisos para administrar identidades.

## Ejemplo

```hcl
module "otp_messaging" {
  source = "../../../../modules/otp-messaging"

  name = "ayni-prd"
  email = {
    domain          = "mail.ayni.pe"
    from_address    = "Ayni <no-reply@mail.ayni.pe>"
    route53_zone_id = aws_route53_zone.mail.zone_id # opcional
  }
  # Un proveedor de SMS, no los dos. Con AWS:
  sms = {
    origination_identity_arn = "arn:aws:sms-voice:us-east-1:123456789012:pool/pool-abc123"
  }
  # …o con Infobip, que no exige trámite de short code:
  # infobip = {
  #   base_url = "https://abc123.api.infobip.com" # la de la cuenta, del portal
  #   sender   = "Ayni"
  # }
}
```

La API recibe `module.otp_messaging.app_environment` en sus variables de entorno, y `send_policy_json` como política del rol de la tarea.

## Entradas

| Nombre  | Obligatoria | Descripción                                                                                       |
| ------- | ----------- | ------------------------------------------------------------------------------------------------- |
| `name`  | **sí**      | Prefijo de los recursos.                                                                          |
| `email` | no          | `{ domain, from_address, route53_zone_id? }`. El remitente debe ser del dominio. null: sin email. |
| `sms`   | no          | `{ origination_identity_arn }`: ARN de un número, pool o sender ID ya registrado. null: sin SMS.  |
| `infobip` | no        | `{ base_url, sender }`: la Base URL de la cuenta en Infobip y el remitente. Excluyente con `sms`. |
| `tags`  | no          | Etiquetas adicionales.                                                                            |

## Salidas

| Nombre             | Descripción                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `send_policy_json` | Política mínima para enviar. null si no hay ningún canal.                                                                                       |
| `app_environment`  | `OTP_DELIVERY`, `OTP_EMAIL_FROM`, `OTP_SES_CONFIGURATION_SET`, y según el proveedor de SMS: `OTP_SMS_ORIGINATION_IDENTITY` y `OTP_SMS_CONFIGURATION_SET`, o `OTP_SMS_PROVIDER`, `OTP_INFOBIP_BASE_URL` y `OTP_INFOBIP_SENDER`. |
| `dkim_records`     | Registros CNAME de DKIM. Cargarlos en el DNS del dominio cuando no se pasa `route53_zone_id`.                                                   |

## Pasos fuera de Terraform

Son pasos de cuenta y de trámite; ninguno se ejecuta desde una laptop contra prd.

1. **Salir del sandbox de SES:** en sandbox, SES solo envía a direcciones verificadas. El acceso de producción se pide en la consola de SES, con el caso de uso (códigos de verificación) y el manejo de rebotes.
2. **DMARC del dominio remitente:** un registro `_dmarc` en el DNS del dominio, a cargo de quien lo administra.
3. **Identidad de origen del SMS (solo con `sms`):** el tipo de origen (número largo, sender ID o pool) y su registro dependen de los países de destino. Para Perú, la tabla de AWS no admite sender ID ni número largo: queda el short code, cuyo cargo mensual **el PO no autorizó** (COPAYNI-198). Por eso existe el camino de Infobip.
4. **Límite de gasto de SMS (solo con `sms`):** la cuota mensual de End User Messaging SMS de la cuenta parte baja. Se sube con una solicitud de cuota y conviene una alarma de costos.
5. **Salir del sandbox de SMS (solo con `sms`):** las cuentas nuevas solo envían a números de destino verificados hasta pedir el acceso de producción.
6. **Cuenta y API Key de Infobip (solo con `infobip`):** la cuenta se crea en el portal, que da la Base URL propia y la API Key con el permiso `sms:message:send`. La clave se carga en el secreto de la API bajo `otp_infobip_api_key`, fuera del estado de Terraform, igual que las demás. **Que Infobip entregue de verdad en Perú, con qué remitente y a qué precio, está por comprobar: es el spike COPAYNI-200.**

## Pruebas

`terraform test` con provider simulado: [otp-messaging.tftest.hcl](tests/otp-messaging.tftest.hcl).
