# Arquitectura de los canales del OTP: antes, hoy y lo construido

**Fecha:** 29 de diciembre de 2026.
**Tickets:** COPAYNI-190, COPAYNI-198, COPAYNI-199, COPAYNI-200, COPAYNI-201 y COPAYNI-89.

Qué cambió al dejar el OTP solo en correo, qué relación tenía el correo con AWS —DKIM y DMARC— y qué
cambiaría con Infobip.

---

## 0. Lo primero: tres estados, y solo uno está desplegado

Es fácil mezclarlos y conviene no hacerlo, porque **solo uno de los tres existe en la cuenta de AWS**:

| | Estado | Dónde existe |
| --- | --- | --- |
| **A** | Diseño original: correo y SMS, con el SMS preferido en la firma | **En el código, nunca desplegado**. La pila `api` de Terraform está aplicada solo parcialmente |
| **B** | Hoy: solo correo, y la firma también por correo | **En el código y en la configuración.** En AWS, nada: `_dmarc` no existe y la identidad de SES tampoco |
| **C** | Propuesto: el SMS vuelve, pero por Infobip | **No existe.** Depende del spike COPAYNI-200, que no se ha ejecutado |

De A a B hubo **una decisión de producto y un cambio de código de una línea**. De B a C hay un spike
sin ejecutar. Dibujar C como «el después» sería inventarlo, así que va marcado como propuesta.

Y una advertencia que atraviesa todo el documento: **lo que cambió no fue la arquitectura.** El puerto,
el ciclo del desafío, la política y el aviso a la app son los mismos en los tres estados. Lo que cambia
es **qué adaptador está enchufado**, y eso se decide por configuración.

---

## 1. Estado A — el diseño original

Los dos canales activos, cada uno con su adaptador y su recurso en AWS.

```mermaid
flowchart TB
  subgraph cliente["App movil"]
    AP["Pantalla de ingreso"]
  end

  subgraph api["API NestJS"]
    CH["GET /v1/auth/channels"]
    ST["POST /v1/auth/start"]
    UC["StartAuthenticationUseCase"]
    AC["AuthChallenge<br/>codigo hasheado, intentos, caducidad"]
    PORT{{"OTP_SENDER<br/>OtpSenderPort"}}
    SEL["ChannelOtpSender<br/>reparte por canal"]
    SES_A["SesEmailOtpSender"]
    SMS_A["SmsOtpSender"]
  end

  subgraph aws["Cuenta AWS"]
    SESV2["Amazon SES v2<br/>config set ayni-prd-otp-email<br/>TLS REQUIRE, supresion de rebotes"]
    EUM["End User Messaging SMS<br/>config set ayni-prd-otp-sms<br/>TRANSACTIONAL"]
    ORIG["Identidad de origen<br/>short code, sender ID o pool"]
    R53["Route 53<br/>zona backend-ayni.solutionserj.com"]
  end

  BUZON["Buzon del destinatario"]
  CEL["Celular"]

  AP -->|"1. que canales hay"| CH
  CH -->|"email y sms"| AP
  AP -->|"2. identificador"| ST
  ST --> UC
  UC --> AC
  UC --> PORT
  PORT --> SEL
  SEL -->|"canal email"| SES_A
  SEL -->|"canal sms"| SMS_A
  SES_A --> SESV2
  SMS_A --> EUM
  EUM --> ORIG
  SESV2 -->|"firmado con DKIM"| BUZON
  ORIG --> CEL
  SESV2 -.->|"3 CNAME de DKIM"| R53

  style ORIG fill:#ffe6e6,stroke:#c00
```

**La caja roja es donde se rompió todo.** `ORIG` no la crea el módulo de Terraform a propósito: su
registro depende del país y tiene trámite propio. Y en Perú, según la tabla de países de AWS:

| Tipo de originador | Perú |
| --- | --- |
| Short code | Sí, **8–12 semanas sin SLA** y con cargo desde que se inicia la solicitud |
| Long code | **No** |
| Sender ID | **No** |

Sin originador no hay SMS, y el sandbox de AWS tampoco servía de ensayo: verificar un número de
destino real exige **tener ya un originador en estado `Active`**, es decir el short code que faltaba.

---

## 2. Estado B — hoy: solo correo

El PO decidió lanzar solo con correo (COPAYNI-190) y **no autorizó el gasto del short code**
(COPAYNI-198). El cambio en el sistema es sorprendentemente pequeño:

```mermaid
flowchart TB
  subgraph cliente["App movil"]
    AP["Pantalla de ingreso<br/>oculta el campo de telefono"]
  end

  subgraph api["API NestJS"]
    CH["GET /v1/auth/channels"]
    ST["POST /v1/auth/start"]
    SEL["ChannelOtpSender"]
    SES_A["SesEmailOtpSender"]
    UNAV["UnavailableOtpSender<br/>responde 503"]
  end

  subgraph aws["Cuenta AWS"]
    SESV2["Amazon SES v2<br/>config set ayni-prd-otp-email"]
    R53["Route 53"]
    NADA["Nada de SMS:<br/>sin config set, sin permiso<br/>sms-voice:SendTextMessage"]
  end

  BUZON["Buzon del destinatario"]

  AP -->|"1. que canales hay"| CH
  CH -->|"solo email"| AP
  AP -->|"2. identificador"| ST
  ST --> SEL
  SEL -->|"canal email"| SES_A
  SEL -->|"canal sms"| UNAV
  SES_A --> SESV2
  SESV2 -->|"firmado con DKIM"| BUZON
  SESV2 -.->|"3 CNAME de DKIM"| R53

  style UNAV fill:#fff4e6,stroke:#d60
  style NADA fill:#eee,stroke:#999,stroke-dasharray: 5 5
```

### Cómo se apaga un canal: por ausencia, no por bandera

No hay ningún `if (smsDisabled)`. En
[`otp-sender.factory.ts`](../apps/backend/src/modules/auth/infrastructure/messaging/otp-sender.factory.ts),
**cada canal se enciende solo si tiene su configuración**, y el que no la tiene cae en el adaptador
que responde 503:

```ts
const sms = settings.smsOriginationIdentity
  ? new SmsOtpSender({ ... })
  : null;
return {
  sender: new ChannelOtpSender({ email: email ?? unavailable, sms: sms ?? unavailable }),
  activeChannels: [...(email ? ['email'] : []), ...(sms ? ['sms'] : [])],
};
```

Y como el `otp_messaging` del `terraform.tfvars` de prd **no tiene bloque `sms`**, el módulo no crea
ni el configuration set de SMS ni el permiso `sms-voice:SendTextMessage`. El canal no está «apagado»:
sencillamente no existe, y eso es mejor, porque no hay un permiso colgando sin uso.

El valor que lo decide todo es `OTP_SMS_ORIGINATION_IDENTITY`. La validación del entorno lo exige
junto a `OTP_EMAIL_FROM` con un «uno de los dos o ambos», nunca ninguno:

```
OTP_DELIVERY=aws requiere OTP_EMAIL_FROM, OTP_SMS_ORIGINATION_IDENTITY o ambos
```

**Esa es la pieza bien diseñada de todo esto:** la API no puede arrancar prometiendo un canal que no
tiene proveedor, y `GET /v1/auth/channels` se lo dice a la app, que oculta el campo. Nadie llega a
pedir un código que no va a llegar.

### El cambio de una línea: la firma del acuerdo

Había un segundo consumidor del OTP que no se ve desde el flujo de ingreso, y es el que de verdad
costaba dinero.

```mermaid
sequenceDiagram
  autonumber
  participant App as App movil
  participant Ag as Firma del acuerdo
  participant U as Usuario del dominio
  participant P as OTP_SENDER

  App->>Ag: POST /v1/me/agreements/{id}/signature-code
  Ag->>U: destinationOf(userId)
  Note over U: ANTES: loginIdentifier('sms') ?? loginIdentifier('email')<br/>HOY: loginIdentifier('email') ?? loginIdentifier('sms')
  U-->>Ag: identificador y canal
  Ag->>P: send(canal, destino, codigo, idioma)
  Ag-->>App: maskedDestination
  Note over App: La copia dice "Te enviamos un codigo al {{destination}}",<br/>asi que la app no supo nunca el canal
```

Por qué importaba: **la firma ocurre cada vez que alguien se une a una junta**, no una vez por
persona. Con el SMS preferido era el mayor consumidor de SMS del producto. A unos US$ 0.199 el
mensaje, invertir ese `??` convierte el SMS de gasto recurrente en gasto único.

Lo que se cedió: un código al teléfono prueba la presencia algo mejor que uno al correo, y en una
firma con valor legal eso cuenta. **Es una decisión de riesgo legal, no técnica**, y está registrada
en COPAYNI-89.

---

## 3. La cadena de confianza del correo: para qué sirven DKIM y DMARC

Esta es la parte que no tiene equivalente en el SMS, y conviene entender por qué.

```mermaid
sequenceDiagram
  autonumber
  participant API as API - SesEmailOtpSender
  participant SES as Amazon SES v2
  participant DNS as Route 53 - zona backend-ayni
  participant MB as Buzon del destinatario

  API->>SES: SendEmail desde no-reply@backend-ayni.solutionserj.com
  SES->>SES: firma el cuerpo y las cabeceras con la clave privada DKIM (RSA 2048)
  SES->>MB: entrega con la cabecera DKIM-Signature
  MB->>DNS: consulta TXT de TOKEN._domainkey.backend-ayni.solutionserj.com
  DNS-->>MB: CNAME a TOKEN.dkim.amazonses.com, que resuelve a la clave publica
  MB->>MB: verifica la firma con esa clave
  alt la firma cuadra
    MB->>DNS: consulta TXT de _dmarc.backend-ayni.solutionserj.com
    DNS-->>MB: el valor v=DMARC1#59; p=none
    MB->>MB: dominio de la firma alineado con el del remitente
    MB-->>API: entrega en bandeja de entrada
  else la firma no cuadra
    MB->>MB: aplica la politica DMARC del dominio
    MB-->>API: p=none significa "entrega igual, pero anotalo"
  end
```

Qué hace cada pieza, en una frase:

| Pieza | Para qué | Dónde vive |
| --- | --- | --- |
| **Easy DKIM 2048** | SES firma cada correo con una clave privada que solo él tiene | `aws_sesv2_email_identity.domain`, con `next_signing_key_length = "RSA_2048_BIT"` |
| **Los 3 CNAME** | Publican las claves públicas para que el buzón de destino pueda verificar la firma | `aws_route53_record.dkim`, `count = 3` |
| **DMARC** | Le dice al buzón qué hacer si la firma no cuadra o el dominio no está alineado | `aws_route53_record.dmarc`, en la pila `api` |
| **Configuration set** | Exige TLS hacia el destino, mide reputación y manda rebotes y quejas a la lista de supresión | `aws_sesv2_configuration_set.otp` |

**Por qué no hay SPF.** No se configuró un MAIL FROM propio, así que el sobre sale por
`amazonses.com`. La alineación de DMARC la aporta DKIM, que es suficiente: el comentario del propio
Terraform lo dice, «la alineación la da DKIM, así que no hace falta SPF».

**Por qué `p=none` y no `p=reject`.** Se empieza observando. Endurecer la política antes de saber qué
se firma bien convierte un fallo de configuración en correos rechazados, y para un OTP eso es dejar a
gente fuera de su cuenta.

> **Hoy esto no está desplegado.** Se verificó el 29/12: `nslookup -type=TXT
> _dmarc.backend-ayni.solutionserj.com` responde `Non-existent domain`, y el dominio no resuelve a
> ninguna IP. La zona **sí** existe y GoDaddy la delega, porque se aplicó con
> `terraform apply -target=aws_route53_zone.api` para obtener su id. Todo lo demás de la pila `api`
> está sin aplicar, **así que la identidad de SES tampoco existe** y COPAYNI-190 no puede empezar
> hasta que se aplique (COPAYNI-12).

### La asimetría que explica el problema entero

**El SMS no tiene nada de esto.** No hay forma de firmar un SMS ni de publicar una política en el DNS.
La única garantía de origen que existe en SMS es **el originador registrado**: el short code, el
sender ID o el número largo. Por eso:

| | Correo | SMS |
| --- | --- | --- |
| Prueba de origen | Criptográfica: DKIM, verificable por cualquiera | Administrativa: un originador registrado ante los operadores |
| Quién la concede | Nosotros, publicando un registro en el DNS | **El país y sus operadores**, con un trámite |
| Coste de obtenerla | Un `apply` de Terraform | 8–12 semanas y una factura mensual |
| Coste por mensaje | Céntimos por millar | ~US$ 0.199 por mensaje |

Dicho de otra forma: **el correo se puede encender solo; el SMS hay que pedirlo permiso.** Eso, y no
una limitación técnica nuestra, es lo que dejó al producto sin canal de SMS.

---

## 4. Estado C — construido y apagado: el SMS vuelve, por Infobip

**El código existe desde el 29/12/2026 y el canal está apagado.** El adaptador, su configuración y su
Terraform están escritos y probados; lo que falta no es construcción, es evidencia: que el spike
COPAYNI-200 responda que Infobip **entrega de verdad** a un celular peruano, con qué remitente y a qué
precio. Hasta entonces, `OTP_SMS_PROVIDER` se queda en `aws` sin identidad de origen, que es como
decir «sin SMS», y `GET /auth/channels` sigue ofreciendo solo el correo.

Antes de encenderlo hace falta además el tope de envíos por número de destino (COPAYNI-201): hoy el
contador va por usuario y el usuario se crea antes de comprobarlo, así que cada número nuevo arranca
en cero.

```mermaid
flowchart TB
  subgraph api["API NestJS"]
    SEL["ChannelOtpSender"]
    SES_A["SesEmailOtpSender"]
    INFO["InfobipSmsOtpSender<br/>NUEVO, un OtpSenderPort mas"]
    CAP["Tope por numero de destino<br/>COPAYNI-201, requisito previo"]
  end

  subgraph aws["Cuenta AWS"]
    SESV2["Amazon SES v2"]
    R53["Route 53: DKIM y DMARC"]
    SM["Secrets Manager<br/>INFOBIP_API_KEY"]
    NAT["Salida a internet"]
    MUERTO["End User Messaging SMS<br/>queda sin uso"]
  end

  IB["Infobip<br/>https://CUENTA.api.infobip.com"]
  BUZON["Buzon"]
  CEL["Celular peruano"]

  SEL -->|"canal email"| SES_A
  SEL -->|"canal sms"| CAP
  CAP --> INFO
  SES_A --> SESV2
  SESV2 --> BUZON
  SESV2 -.-> R53
  SM -->|"inyectada por la variable secrets<br/>de service-runtime"| INFO
  INFO --> NAT --> IB --> CEL

  style INFO fill:#e6f3ff,stroke:#06c
  style CAP fill:#ffe6e6,stroke:#c00
  style MUERTO fill:#eee,stroke:#999,stroke-dasharray: 5 5
```

### Lo que NO cambia, que es casi todo

- **El puerto.** `InfobipSmsOtpSender` implementa el mismo `OtpSenderPort` que `SesEmailOtpSender`.
- **El dominio.** `AuthChallenge` sigue generando el código, hasheándolo, contando intentos y
  caducando. La política R10 sigue en un solo sitio.
- **La app.** `GET /v1/auth/channels` vuelve a devolver `['email','sms']` y la app muestra el campo de
  teléfono. **No hay que tocar la aplicación móvil.**
- **DKIM y DMARC.** Son del correo. Infobip no los toca y no los necesita.

### Por qué la SMS API y no la API de 2FA

La documentación de Infobip ofrece un producto de 2FA que se hace cargo del ciclo completo: genera el
PIN, lo guarda, cuenta intentos, lo caduca y lo valida. **Ese ciclo ya lo tenemos construido y
probado**, y su contrato es incompatible con el nuestro:

```ts
send(message: { channel; destination; code; language }): Promise<void>
```

Nuestro puerto recibe **el código que el backend ya generó**. La API de 2FA no acepta un código: lo
crea ella y devuelve un `pinId`. Usarla obligaría a bifurcar la autenticación por canal, dejar
`AuthChallenge` sin usar en SMS y mantener la política R10 en dos sitios, con valores que ya se
solapan uno a uno (`pinTimeToLive: 5m` contra `OTP_CODE_TTL_SECONDS=300`, `pinAttempts: 5` contra
`OTP_MAX_ATTEMPTS=5`).

La API de 2FA sería la elección correcta si no tuviéramos nada construido.

### Lo que sí hay que construir antes de encender el canal

**El tope por número de destino (COPAYNI-201), y es de dinero.** En
[`otp.use-cases.ts`](../apps/backend/src/modules/auth/application/use-cases/otp.use-cases.ts) el
usuario se crea **antes** de comprobar el límite, y el límite se cuenta **por usuario**:

```ts
const user = await this.users.findOrRegister(identifier);   // crea el usuario primero
const recent = await this.challenges.issuedSince(user.id, ...);  // cuenta por usuario
```

Cada número nuevo es un usuario nuevo, así que **el contador arranca en cero con cada número**. Por
encima solo queda el tope global de `RATE_LIMIT_MAX = 100` cada `RATE_LIMIT_TTL = 60000` ms, **por IP
y por endpoint**. Con el correo era inofensivo. A US$ 0.199 el mensaje, **una sola IP puede gastar
US$ 19.90 por minuto**.

Hace falta con cualquier proveedor, así que no depende del spike y se puede construir mientras tanto.

---

## 5. Resumen: qué cambió en cada capa

| Capa | A → B (hecho) | B → C (construido, apagado) |
| --- | --- | --- |
| Dominio (`AuthChallenge`, política R10) | Sin cambios | Sin cambios |
| Puerto `OtpSenderPort` | Sin cambios | Sin cambios |
| Adaptadores | Ninguno nuevo; el de SMS deja de instanciarse | **Uno nuevo**: `InfobipSmsOtpSender` |
| Preferencia de canal de la firma | **`sms ?? email` → `email ?? sms`** (una línea) | Se queda como está |
| Configuración | Desaparece `OTP_SMS_ORIGINATION_IDENTITY` | Entran `OTP_SMS_PROVIDER`, `OTP_INFOBIP_BASE_URL`, `OTP_INFOBIP_API_KEY` y `OTP_INFOBIP_SENDER`. **Sin plantilla**: la SMS API no la usa |
| Terraform | El bloque `sms` sale del `tfvars` | Un secreto más; **ningún recurso nuevo de AWS** |
| DKIM y DMARC | Sin cambios; pendientes de aplicar | Sin cambios |
| App móvil | Nada: `GET /auth/channels` ya la adapta | Nada, por lo mismo |
| Tope de envíos | No hacía falta | **Requisito previo** (COPAYNI-201) |

El resumen del resumen: **la arquitectura aguantó el golpe.** Perder un canal de mensajería en
producción no obligó a tocar el dominio, ni el puerto, ni la aplicación móvil. Se cayó un adaptador y
el sistema lo dijo en voz alta por `GET /auth/channels`, que es exactamente lo que un puerto bien
puesto tiene que conseguir.

Lo que sí quedó al descubierto fueron dos cosas que la arquitectura no podía resolver sola: que
**preferir un canal caro en un flujo frecuente es una decisión de negocio** disfrazada de `??`, y que
**un tope por usuario no protege de un gasto por destino**.
