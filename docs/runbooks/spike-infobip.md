# Guion del spike: ¿entrega Infobip un SMS a un celular peruano? (COPAYNI-200)

Cómo comprobar, en una o dos sesiones de trabajo y **sin gastar dinero**, si Infobip Perú puede
entregar el código de verificación a un celular peruano real sin tramitar un short code.

**Lo primero, porque ahorra tiempo:** esto **no es una integración**. No se escribe código de la
aplicación, no se toca el repositorio y no se guarda ninguna credencial en él. Son unas cuantas
llamadas con `curl` y una conversación con el equipo comercial de Infobip. Si al final del guion la
respuesta es «no entrega», el spike ha cumplido su función y ha costado dos días.

**Por qué importa tanto:** el PO no autorizó el gasto del short code de AWS (COPAYNI-198). Con esa
vía cerrada, **este spike es el único camino que le queda al producto para tener SMS**. Un «no» aquí
no tiene plan B: significa que el producto vive sin SMS por tiempo indefinido y que COPAYNI-199 pasa
a ser el modelo definitivo, no un rodeo temporal.

---

## 1. Qué responde este spike, y qué no

Responde seis preguntas. Las seis van al comentario de cierre de COPAYNI-200, **con evidencia, no con
impresiones**:

| # | Pregunta | Por qué decide algo |
| --- | --- | --- |
| 1 | ¿Llega un SMS a un número peruano real **sin short code ni trámite previo**? | Es la pregunta. Si es «no», se acabó |
| 2 | ¿Qué remitente ve quien lo recibe: la marca o un número? | La tabla de países de AWS dice que Perú no admite sender ID; **está por ver si eso es de AWS o del país** |
| 3 | Si la marca no se puede, ¿entrega igual con un número compartido, y con qué fiabilidad? | Sin plan B, «no con marca pero sí con número» es la diferencia entre tener SMS y no tenerlo |
| 4 | ¿Cuánto tarda, medido? | Un OTP que tarda dos minutos no sirve, aunque llegue |
| 5 | ¿Llega en Claro, Movistar, Entel y Bitel? | Las rutas, la fiabilidad y el precio pueden variar por operador |
| 6 | ¿Cuál es la tarifa **real** para Perú, por escrito? | Tener el único camino disponible no obliga a tomarlo a cualquier precio |

**No responde** si la integración es viable técnicamente: eso ya está decidido y no depende de la
prueba. El adaptador entra como un `OtpSenderPort` más, hermano del de SES, sin tocar dominio ni
política. Tampoco responde si el canal es sostenible en volumen: 15 mensajes de prueba demuestran
entrega, no capacidad.

---

## 2. Antes de tocar nada

**No inicie la solicitud del short code de AWS mientras este spike esté abierto.** El cargo mensual
de AWS corre desde que se inicia el trámite, no desde que el short code queda activo. Si Infobip
entrega, ese trámite no se va a usar y habría empezado a facturar para nada.

**La API Key no entra en el repositorio, ni en un `.env` versionado, ni en un `tfvars`.** Durante el
spike vive en una variable de entorno de su terminal y nada más. Cuando llegue la integración, irá a
Secrets Manager y se inyectará por la variable `secrets` del módulo `service-runtime`, que ya valida
que el valor sea un ARN de `secretsmanager` o `ssm`. El precedente a copiar es VerificaID.

**La URL base es propia de su cuenta.** Infobip no usa un dominio genérico: la suya aparece en el
portal, con la forma `https://<algo>.api.infobip.com`. No invente una ni copie la de un ejemplo.

---

## 3. Paso 1 — la cuenta de prueba

1. Cree la cuenta de prueba en Infobip. Según la documentación que aportó el PO, da **14 días y 15
   mensajes gratuitos a números previamente verificados**.
2. Anote del portal, sin pegarlos en ningún fichero del repositorio:
   - la **Base URL** de su cuenta;
   - la **API Key**.
3. Exporte las dos en la terminal desde la que va a trabajar:

```bash
export INFOBIP_BASE_URL="https://REEMPLACE.api.infobip.com"   # la de su cuenta, del portal
read -rs INFOBIP_API_KEY && export INFOBIP_API_KEY            # se teclea, no queda en el historial
```

`read -rs` evita que la clave quede en el historial del shell, que es por donde se filtran estas
cosas.

> **15 mensajes no son muchos.** Planifique el reparto antes de gastarlos: deje al menos uno por
> operador (paso 6) y guarde dos o tres de margen para repetir una prueba que salga rara.

---

## 4. Paso 2 — verificar el número de pruebas

En la cuenta de prueba solo se puede enviar a números verificados de antemano. Verifique en el
portal **el celular peruano con el que va a probar**, que tiene que ser un celular real: ni un
simulador, ni un número de otro país.

Ese es justamente el punto donde AWS no podía ayudar. En AWS, verificar un destino real exige tener
ya un originador en estado `Active`, es decir el short code que no se autorizó: por eso su sandbox no
servía de marcha blanca. Aquí no hace falta.

---

## 5. Paso 3 — mandar el primer mensaje

El objetivo es solo ver si llega, así que use el camino más corto que tenga documentado.

> **Sobre qué API usar.** La documentación que aportó el PO describe la **API de 2FA**
> (`/2fa/2/...`), y para esta prueba sirve: lo que se mide es la entrega al teléfono, no quién genera
> el código. **La integración NO usa 2FA**, sino la **SMS API v3** (`POST /sms/3/messages`), porque
> nuestro backend ya es dueño del ciclo del OTP —`AuthChallenge`, el hasheado, los intentos, los
> reenvíos y la política R10— y 2FA lo duplicaría, generando su propio PIN y su propio contador. Ese
> adaptador ya está construido y probado (§10); lo que este spike decide es si se enciende.

> **Las dos llamadas que siguen también están como colección de Postman**, en
> `spike-infobip.postman_collection.json` y `spike-infobip.postman_environment.json`, en esta misma
> carpeta. Guardan los dos identificadores solas, comprueban que el marcador `{{pin}}` no se
> pierda y vigilan que el texto siga sin tildes. El environment se versiona con la clave
> **vacía**: se rellena en Postman y no se exporta con ella dentro. Ninguna de sus llamadas
> envía un SMS.

Con la API de 2FA, siguiendo los pasos de la documentación del PO:

```bash
# 3.1 Crear la aplicación 2FA. Devuelve applicationId.
curl -sS -X POST "$INFOBIP_BASE_URL/2fa/2/applications" \
  -H "Authorization: App $INFOBIP_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{
        "name": "Ayni spike COPAYNI-200",
        "configuration": {
          "pinAttempts": 5,
          "allowMultiplePinVerifications": false,
          "pinTimeToLive": "5m",
          "verifyPinLimit": "1/3s",
          "sendPinPerApplicationLimit": "100/1d",
          "sendPinPerPhoneNumberLimit": "5/1d"
        }
      }'
```

Los valores de `configuration` copian a propósito nuestra política R10 (`OTP_CODE_TTL_SECONDS=300`,
`OTP_MAX_ATTEMPTS=5`), para que la prueba se parezca a lo que haría el producto. `sendPinPerApplicationLimit`
va bajo adrede: son 15 mensajes, no hace falta más y así un error de guion no los quema.

```bash
# 3.2 Crear la plantilla. Devuelve messageId.
curl -sS -X POST "$INFOBIP_BASE_URL/2fa/2/applications/APPLICATION_ID/messages" \
  -H "Authorization: App $INFOBIP_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{
        "pinType": "NUMERIC",
        "messageText": "Tu codigo de verificacion es {{pin}}",
        "pinLength": 4,
        "senderId": "Ayni"
      }'
```

**El texto va sin tildes a propósito, y no es un descuido.** Un SMS se factura por segmento de 160
caracteres en GSM-7, pero **un solo acento o una «ñ» bajan el límite a 70** y el mismo mensaje pasa a
facturar doble. Escribir «código» en lugar de «codigo» duplica la factura del canal entero. Si
alguien lo «corrige» más adelante, eso es lo que pasa.

**`pinLength` es 4 porque el producto genera códigos de cuatro dígitos**, no de seis: lo fija
`randomInt(0, 10_000).toString().padStart(4, '0')` en
`apps/backend/src/modules/auth/infrastructure/crypto/otp.adapters.ts:17`. La longitud es lo único de
esta configuración que la persona llega a ver en el teléfono, así que conviene que la prueba se
parezca al producto también en eso.

`senderId: "Ayni"` es lo que pone a prueba la pregunta 2. Si Infobip lo rechaza o lo sustituye, es un
hallazgo, no un error: anótelo y siga.

```bash
# 3.3 Enviar el código al número verificado. Devuelve pinId.
curl -sS -X POST "$INFOBIP_BASE_URL/2fa/2/pin" \
  -H "Authorization: App $INFOBIP_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{
        "applicationId": "APPLICATION_ID",
        "messageId": "MESSAGE_ID",
        "from": "Ayni",
        "to": "51REEMPLACE"
      }'
```

**El número va en E.164 sin el `+`**: `51987654321`, no `+51987654321`. Es el formato que pide la API
según la documentación del PO, y es distinto del que usa nuestro dominio, así que el día de la
integración la conversión va **en el adaptador**, nunca en el dominio.

---

## 6. Paso 4 — medir, mirar el teléfono y anotar

En cuanto lance 3.3, **mire el reloj y el teléfono**. Anote:

| Qué | Cómo se anota |
| --- | --- |
| Si llegó | Sí / No |
| Cuánto tardó | Segundos, desde que el `curl` respondió hasta que sonó el teléfono |
| Qué remitente se ve | Literalmente lo que muestra el teléfono: «Ayni», un número, «InfoSMS»… |
| Qué texto se ve | Copie el mensaje tal cual, para comprobar que no se partió en dos |
| Operador | Claro, Movistar, Entel o Bitel |

**Una captura de pantalla del teléfono vale más que cualquier descripción**, sobre todo para la
pregunta 2. Adjúntela al comentario de COPAYNI-200.

Si el mensaje llegó partido en dos, mire si el texto se coló con alguna tilde: eso confirma el
problema de los segmentos y es un requisito que hay que dejar escrito en el ticket del adaptador.

---

## 7. Paso 5 — los cuatro operadores

Repita el paso 3.3 con un número de cada operador, si consigue acceso a ellos. Con cuatro números
verificados y un mensaje a cada uno se gastan 4 de los 15.

Si no consigue los cuatro, **dígalo en el cierre en lugar de extrapolar**. «Probado en Claro y Entel,
sin acceso a Movistar ni Bitel» es un resultado honesto; «funciona en Perú» a partir de un operador no
lo es.

---

## 8. Paso 6 — las preguntas al equipo comercial

Esta parte no la resuelve ningún `curl` y suele ser la que más tarda, así que **empiécela el primer
día**, en paralelo con las pruebas.

Lo caro de estos contratos rara vez es el mensaje; es la mensualidad. Pida por escrito:

1. **Tarifa para Perú de mensajes de verificación**, no la tarifa publicada de SMS. La pública,
   consultada el 28/12/2026, era **US$ 0.19919 por SMS** (€0.18590); sirve de referencia, no de
   cotización.
2. **Tarifa por operador** —Claro, Movistar, Entel, Bitel—, si difieren.
3. **Pago por uso sin mínimo mensual.** Pregúntelo explícitamente.
4. **Si hay cargo de plataforma por 2FA**, aunque vayamos a usar la SMS API.
5. **Si hay alquiler mensual de remitente.** Y si en Perú no se admite remitente alfanumérico, si el
   número compartido que lo sustituya tiene coste fijo.
6. **Descuentos por volumen** y a partir de qué volumen.

---

## 9. Cómo se cierra el spike

Un comentario en COPAYNI-200 con las **seis preguntas respondidas**, la captura del teléfono y la
respuesta del comercial. Y una recomendación explícita, de estas tres:

| Si | Entonces |
| --- | --- |
| Entrega bien y a precio razonable | **Se integra.** Arrancan las fases 1 a 3: adaptador, secretos, encender el canal. COPAYNI-199 se cierra sin construirse y COPAYNI-198 se cierra por innecesario |
| Entrega, pero la tarifa real está muy por encima de lo publicado | **Vuelve al PO.** La decisión de coste se tomó con US$ 0.199 sobre la mesa; con otro número hay que volver a tomarla |
| No entrega, o tarda demasiado, o solo en un operador | **No hay SMS.** COPAYNI-199 pasa a ser el modelo definitivo y hay que reescribirlo como permanente, no como provisional |

En los tres casos, **cierre también la cuenta de prueba o déjela sin credenciales activas**. Una API
Key de prueba olvidada en el portal es una credencial viva.

---

## 10. Lo que ya está hecho, para que no se rehaga

No hace falta construir nada de esto: existe y está probado.

| Pieza | Dónde |
| --- | --- |
| El puerto de envío, con su contrato | `apps/backend/src/modules/auth/application/ports/auth.ports.ts` |
| Dos adaptadores de referencia, con tiempos de espera y errores que no filtran el destino | `.../infrastructure/messaging/aws-otp-senders.ts` |
| La selección de canal por configuración, que apaga el canal sin proveedor | `.../infrastructure/messaging/otp-sender.factory.ts` |
| El aviso a la app de qué canales hay | `GET /v1/auth/channels`, ya consumido por la app |
| El ciclo del OTP: desafío, intentos, reenvíos, caducidad, hasheado | `apps/backend/src/modules/auth/domain/entities/auth-challenge.ts` |
| La política R10 | `apps/backend/src/config/env.validation.ts` (`OTP_*`) |
| **El adaptador de Infobip**, con la SMS API v3, el número sin `+` y el rechazo de un 200 con el mensaje rechazado | `.../infrastructure/messaging/infobip-otp-sender.ts` |
| **Su configuración**, con las tres variables o ninguna | `env.validation.ts` (`OTP_SMS_PROVIDER`, `OTP_INFOBIP_*`) |
| **Su Terraform**, que no crea nada en AWS | `infra/terraform/modules/otp-messaging` (variable `infobip`) |

Lo único que añadía la integración era un adaptador más y su configuración, y **ya está añadido**
(29/12/2026). El canal queda apagado: lo que falta no es código, es la evidencia que produce este
guion.

**Y una cosa que sí hay que construir antes de encender el canal:** el tope de envíos por número de
destino (COPAYNI-201). Hoy el límite se cuenta por usuario y el usuario se crea antes de comprobarlo,
así que cada número nuevo arranca el contador en cero; por encima solo queda el tope por IP de 100
por minuto. Con el correo eso era inofensivo. A US$ 0.199 el mensaje, **una sola IP puede gastar US$
19.90 por minuto**. Ese tope hace falta con cualquier proveedor, y no depende del resultado de este
spike: se puede construir mientras tanto.
