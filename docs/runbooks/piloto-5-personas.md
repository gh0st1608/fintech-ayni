# Runbook del piloto cerrado: 5 personas contra un backend local

Cómo poner la aplicación en manos de cinco probadores **sin desplegar la infraestructura de
producción en AWS**. El backend corre en una máquina, la app llega a él por un túnel, y los cobros,
la verificación de identidad y el correo funcionan de verdad —o con el sandbox del proveedor—, no
con atajos.

**Qué prueba este piloto:** el ciclo completo del producto. Que una junta se llene, se repartan los
turnos, roten los pozos, y funcionen la retención, la mora y la firma del contrato. Con cobros
reales del sandbox de Mercado Pago, incluidos sus rechazos.

**Qué NO prueba, y conviene no confundirlo:** nada de la infraestructura. No hay balanceador, ni
RDS gestionado, ni autoescalado, ni WAF, ni alarmas. Tampoco prueba carga: son cinco personas
contra un portátil. Y no prueba el despliegue, porque no hay despliegue.

---

## 1. Lo que decide el PO antes de empezar

### 1.1 La duración de la junta

Es la decisión que condiciona todo lo demás. **Las duraciones de producción son 6, 10 y 12 turnos**
(`infra/terraform/modules/app-config/main.tf`), así que **cinco personas no llenan ninguna junta de
producción**. Hay que elegir:

| Opción | `CIRCLE_DURATION_OPTIONS` | Qué se consigue | Qué se pierde |
| --- | --- | --- | --- |
| **A. Que el ciclo se complete** | `5` | Cinco probadores, una junta, un turno cada uno. El ciclo entero de principio a fin, sin nadie sobrando | El piloto nunca ve el caso «este monto no está disponible para esta duración» |
| **B. Que además se vea el filtrado** | `5,6` | Lo anterior, y una junta de 6 que se queda a medias a propósito: sirve para la pantalla de junta incompleta y para el filtrado de montos | Hay que explicarle a los probadores por qué esa segunda junta no arranca |

**Por qué 5 turnos no es una degradación.** Medido sobre el catálogo real de 235 montos, la regla de
cuota exacta choca con la rejilla de 50 000 (= 2⁴ × 5⁵):

| Turnos | Montos ofrecibles |
| --- | --- |
| 2, 4, 5, 8, 10 | 235 de 235 (100 %) |
| 3, 6, 12, 15 | 79 de 235 (33,6 %) |
| 7, 14 | 34 de 235 (14,5 %) |

Los turnos cuyos únicos factores son 2 y 5 conservan el catálogo entero. **Una junta de 5 turnos
ofrece más montos que una de 6 o de 12**, y esa es exactamente la razón por la que el piloto con la
opción A no vería nunca el filtrado: con 5 turnos no hay nada que filtrar.

### 1.2 Si el SMS entra en el piloto

Se puede, y con cinco personas cabe en la prueba gratuita de Infobip. Ver la sección 6. **Si el PO
prefiere dejarlo fuera, el piloto no pierde nada importante**: el modelo de lanzamiento decidido es
correo para todo y teléfono declarado sin verificar (COPAYNI-199), así que un piloto sin SMS prueba
el producto que se va a lanzar, no una versión recortada.

---

## 2. Lo que hay que resolver antes de convocar a nadie

**Los enlaces legales.** La pantalla de registro pide aceptar los Términos de uso y la Política de
privacidad, y `LegalLink` sin dirección los pinta como texto corriente en lugar de enlace: hoy la
app pediría aceptar dos documentos que nadie puede leer. Con cinco personas externas
registrándose, es lo primero que van a ver.

El texto ya está escrito: [aviso-piloto.md](../legal/aviso-piloto.md), con dos secciones y sus
anclas, una por enlace. **No son los Términos ni la Política definitivos** —esos siguen en consulta
con Legal (COPAYNI-185)— y el propio documento lo dice dentro. Antes de publicarlo faltan dos
cosas que el equipo tiene que rellenar: **`[CORREO DE CONTACTO]` y `[RAZÓN SOCIAL Y DOMICILIO]`**.

Para publicarlo:

```bash
python3 scripts/build-legal-site.py   # regenera site/legal/index.html desde el markdown
```

Se commitea el HTML y se lanza a mano el workflow **Publicar avisos legales**, que sube solo
`site/` a GitHub Pages. La primera vez hay que activar Pages en el repositorio: *Settings →
Pages → Source: GitHub Actions*. **Con el repositorio privado, Pages exige un plan de pago**; si
está en el plan gratuito, hay que hacerlo público o alojarlo en otro sitio.

Lo demás es logística:

| Qué | Para qué |
| --- | --- |
| Los **5 correos** de los probadores | Verificarlos en el sandbox de SES (sección 4) |
| Los **5 celulares**, solo si el SMS entra | Verificarlos en el portal de Infobip (sección 6) |
| Cuenta de **ngrok** con dominio estático gratuito | Que la URL no cambie entre reinicios |
| **Expo Go** (SDK 58) en los 5 teléfonos, o un *development build* | Expo Go basta para casi todo; el build propio hace falta para los enlaces `ayni://invite` |

---

## 3. Los contenedores

```bash
cp infra/local/.env.example infra/local/.env     # NGROK_AUTHTOKEN y NGROK_URL
docker compose -f infra/local/compose.yaml --profile tunnel up -d
(cd apps/backend && npm run db:up)
```

El perfil `tunnel` levanta Caddy y ngrok además de floci. Caddy existe porque hace falta **un solo
origen público para dos servicios**: la API firma las URLs de subida de documentos con el host
público, y el gateway reenvía esas subidas a floci sin tocar la ruta ni el `Host`, que es lo que
mantiene válida la firma de S3.

- Inspector de ngrok: <http://localhost:4040>
- El gateway sin túnel: <http://localhost:8080/health/live>

**La base de datos del piloto es la que levanta `npm run db:up`, no RDS.** Es
`postgres:17.6-alpine`, la misma versión mayor que la de producción (ADR 2), así que las
migraciones se comportan igual. El piloto no necesita ninguna base de datos en AWS.

Si el 5432 está ocupado, `DB_PORT=55433 npm run db:up`, y el mismo valor en el `.env`.

---

## 4. El correo: SES real, en sandbox

El sandbox de SES solo entrega a direcciones verificadas. **Para un grupo cerrado de cinco eso no es
una limitación: es justo su caso de uso.** No hace falta pedir acceso de producción.

### 4.1 Que exista el remitente

Hay dos caminos y ninguno exige desplegar la aplicación.

**El bueno** es un apply dirigido a solo la parte de mensajería. Crea la identidad del dominio en
SES con DKIM, en la zona que **ya está delegada**, y nada más: ni RDS, ni ECS, ni balanceador, ni
WAF. El coste es prácticamente cero.

```bash
# Sin esto, Terraform usa el perfil que tenga el shell. Si apunta a otra cuenta, el backend de S3
# falla con AccessDenied al pedir el candado del estado, antes de mirar ningún recurso.
export AWS_PROFILE=ayni-prd AWS_DEFAULT_PROFILE=ayni-prd
aws sts get-caller-identity --query Account --output text   # 079982009754

cd infra/terraform/live/prd/us-east-1/api
terraform plan -var image_tag=$(git rev-parse --short HEAD) \
  -target=module.otp_messaging -target=aws_route53_record.dmarc
```

`image_tag` es obligatoria aunque el target no la use, y exige un SHA de commit. El plan,
ejecutado el 29/12/2026, da `5 to add, 0 to change, 0 to destroy`: la identidad de SES, los tres
CNAME de DKIM y el TXT de `_dmarc` (`v=DMARC1; p=none`, sin `rua` porque `dmarc_report_email`
es `null`). El configuration set ya está aplicado de antes.

> **El `-target` no es opcional.** El estado del stack guarda una base de datos RDS que fue borrada
> fuera de Terraform, así que **un apply sin `-target` recrearía un `db.t4g.small` Multi-AZ**. Con
> `-target`, Terraform también acota el refresco y ni siquiera la mira.

Con eso el remitente es `no-reply@backend-ayni.solutionserj.com` de verdad.

**El rápido** es verificar por CLI una dirección propia como remitente, sin ningún apply. Funciona
hoy, pero los códigos salen de un buzón personal y sin DKIM del dominio.

### 4.2 Verificar a los cinco

```bash
for correo in probador1@ejemplo.com probador2@ejemplo.com ...; do
  aws sesv2 create-email-identity --email-identity "$correo" --profile ayni-prd
done
```

Cada uno recibe un enlace y tiene que pulsarlo. **Hasta que lo pulse, no le llega ningún código.**

### 4.3 La trampa de las credenciales

El adaptador de SES y el de documentos **comparten la cadena de credenciales del SDK**: ninguno pasa
credenciales explícitas. El montaje de desarrollo pide `AWS_ACCESS_KEY_ID=test` para floci, y con
eso el SES real falla de autenticación.

La salida, comprobada contra floci: **floci ignora las credenciales por completo**, así que basta
con quitar `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY` del `.env` y darle al proceso las reales:

```bash
aws sso login --profile ayni-prd
cd apps/backend && AWS_PROFILE=ayni-prd npm run start:dev
```

El perfil va **en el shell que arranca la API**, no en el `.env`. SES real funciona y floci sigue
funcionando igual.

---

## 5. El `.env` del backend

El fichero es `apps/backend/.env`, que es donde lo busca la API al arrancar desde esa carpeta. No
se versiona: `apps/backend/.gitignore` ya lo ignora. Abajo va solo lo que cambia respecto de
`.env.example`; el resto se queda como está.

```bash
NODE_ENV=development            # NO production: con production se rechazan el KYC simulado y la
                                # pasarela falsa, y el piloto no arranca.

# La duración del piloto: la que haya elegido el PO en la sección 1.1.
CIRCLE_DURATION_OPTIONS=5

# Correo real por SES. Sin OTP_SES_ENDPOINT: con él, los códigos se quedan en floci.
OTP_DELIVERY=aws
OTP_EMAIL_FROM=Ayni <no-reply@backend-ayni.solutionserj.com>
OTP_SES_CONFIGURATION_SET=ayni-prd-otp-email
# OTP_DEV_CODE no puede convivir con OTP_DELIVERY=aws: la validación lo rechaza al arrancar.

# Fijo y no efímero. Sin valor se genera uno por proceso, y entonces un reinicio de la API deja
# sin poder verificar los códigos ya enviados. En un piloto de varios días, eso pasa.
OTP_PEPPER=<32 caracteres o más>

# Documentos en floci, servidos por el origen público.
DOCUMENT_STORAGE=s3
DOCUMENTS_BUCKET=ayni-local-documents
DOCUMENTS_S3_ENDPOINT=http://127.0.0.1:4566
DOCUMENTS_S3_PUBLIC_ENDPOINT=https://<tu-dominio>.ngrok-free.app

# Cobros de verdad sin dinero real: credenciales de PRUEBA, nunca APP_USR-.
PAYMENT_GATEWAY=mercadopago
MERCADOPAGO_ACCESS_TOKEN=TEST-...
MERCADOPAGO_WEBHOOK_SECRET=...

KYC_PROVIDER=simulated
KYC_SIMULATED_RESULT=approved
```

Y antes de arrancar, una sola vez. **Los tres son scripts de `apps/backend`**, así que se lanzan
desde esa carpeta: desde la raíz del repositorio npm responde `Missing script`, porque el
`package.json` de la raíz solo tiene `prepare` y `commitlint`.

```bash
cd apps/backend
npm run dev:jwt-key >> .env        # la sesión sobrevive a los reinicios de la API
npm run dev:documents-bucket       # crea el bucket en floci
npm run migrate:dev
```

| Script | Qué pasa si se salta |
| --- | --- |
| `dev:jwt-key` | La API arranca igual, pero genera una clave efímera por proceso (`auth.module.ts:174`) y **cada reinicio echa a todo el mundo fuera**. En un piloto de varios días, eso es a diario |
| `dev:documents-bucket` | **La subida de documentos falla**: con `DOCUMENT_STORAGE=s3` el bucket tiene que existir en floci, y S3 no lo crea solo. Es el paso 2 del guion |
| `migrate:dev` | No hay tablas: la API no sirve nada |

---

## 6. El SMS, si entra

**El spike va primero.** Gastar mensajes de la prueba en el piloto antes de saber si Infobip
siquiera entrega sería al revés: si no entrega, se habrían quemado para nada. Ver
[spike-infobip.md](spike-infobip.md).

El presupuesto de la prueba gratuita son **15 mensajes en 14 días**, a números verificados:

| Concepto | Mensajes |
| --- | --- |
| El spike, uno por operador | 4 |
| Verificación de teléfono, una por probador | 5 |
| Margen para repetir | 6 |

Cabe, pero con una condición que hay que entender: **los cinco comparten la IP del gateway**, y el
tope por número de destino (COPAYNI-201) todavía no existe. El tope por IP de 100 por minuto es la
única barrera y es compartida, así que **el bucle de reintentos de un solo probador puede dejar el
piloto sin SMS en minuto y medio**. Con una cuenta de pago el problema sería la factura; con la
prueba gratuita, es quedarse sin piloto.

Configuración: estas cuatro líneas se **añaden** al mismo `apps/backend/.env` de la sección 5.
`OTP_DELIVERY` se queda en `aws` y no se toca: solo admite `none` o `aws`, y cada canal se
enciende con sus propias variables.

```bash
OTP_SMS_PROVIDER=infobip
OTP_INFOBIP_BASE_URL=https://<su-subdominio>.api.infobip.com
OTP_INFOBIP_SENDER=Ayni
OTP_INFOBIP_API_KEY=<del portal; no se versiona>
```

Los tres `OTP_INFOBIP_*` o ninguno: con dos, el arranque falla a propósito, para que nadie
descubra el canal a medio configurar por un 503. La API Key vive solo en este fichero; en los
ambientes desplegados llega de Secrets Manager y nunca de un `.env`.

---

## 7. La app

Los cinco están cada uno en su casa, así que el QR de `npx expo start` no sirve: hace falta un APK
instalable que ya traiga dentro la dirección del túnel.

### 7.1 Dónde viven las variables

**No en `apps/mobile/.env.local`.** Ese fichero está en `.gitignore`, así que EAS no lo sube y la
compilación no lo ve. Las quince variables que acaban dentro del APK están en el perfil `tunnel` de
`apps/mobile/eas.json`, y ahí es donde hay que tocarlas:

| Variable | Valor |
| --- | --- |
| `EXPO_PUBLIC_APP_ENV` | `dev` |
| `EXPO_PUBLIC_API_URL` | `https://<dominio>.ngrok-free.app/v1` |
| Las diez `EXPO_PUBLIC_*_API` | `http` — AUTH, CIRCLES, DOCUMENTS, HELP, NOTIFICATIONS, PAYMENTS, PAYOUTS, PROFILE, REFERRALS, SAVINGS. Son las que apagan los adaptadores falsos |
| `EXPO_PUBLIC_PAYMENT_TOKENIZER` | `fake` — ver 7.4 |
| `EXPO_PUBLIC_TERMS_URL` y `EXPO_PUBLIC_PRIVACY_URL` | las dos del sitio legal, con su ancla |

`.env.local` sigue siendo lo que lee `npx expo start`, que es para desarrollar en la propia
máquina. Las dos vías no comparten configuración: cambiar una no cambia la otra.

### 7.2 Compilar y repartir

```bash
cd apps/mobile
eas build --platform android --profile tunnel
```

La última tardó **21 minutos** de punta a punta, cola incluida. El plan gratuito da 15
compilaciones de Android al mes, corta a los 45 minutos y en hora punta la cola puede pasar de 90.

Al terminar, la página de la compilación en expo.dev da un enlace de descarga **público**: se les
puede pasar por WhatsApp sin que tengan cuenta de Expo. En el teléfono hay que permitir instalar
desde el navegador o el gestor de archivos («instalar apps desconocidas»), porque no viene de Play.

> **El perfil importa, y es el error fácil.** El perfil `development` produce otra cosa: un
> *development build*, que **no lleva el JavaScript dentro** y al abrirlo pide `npx expo start`. Si
> en el teléfono sale una pantalla pidiendo un servidor de desarrollo, se instaló el APK
> equivocado. En la lista de compilaciones de expo.dev se distinguen por la columna **Profile**:
> tiene que decir `tunnel`. Conviene desinstalar antes de probar otro, porque los dos son
> `com.ayni.mobile`.

### 7.3 Si cambia el túnel, hay que recompilar

`EXPO_PUBLIC_API_URL` va **grabada dentro del APK**, con el dominio de ngrok tal cual. Si el
dominio cambia, los cinco teléfonos dejan de encontrar el backend y no hay nada que tocar desde el
teléfono: toca editar `eas.json`, compilar otra vez y repartir de nuevo. Mismo caso si se mueve el
sitio legal de GitHub Pages: los enlaces de Términos y Privacidad del registro dejarían de abrir.

Es la razón para no reiniciar ngrok sin necesidad durante el piloto.

### 7.4 Los pagos del APK van simulados

El perfil `tunnel` lleva `EXPO_PUBLIC_PAYMENT_TOKENIZER=fake` y el backend `PAYMENT_GATEWAY=fake`:
no se toca Mercado Pago en ningún momento. La tarjeta `4000000000000002` sale siempre rechazada y
cualquier otra sale aprobada, que es lo que permite probar el camino del rechazo sin credenciales.

Si el piloto tiene que ejercitar el sandbox de verdad, hay que cambiar las dos puntas a la vez
—`EXPO_PUBLIC_PAYMENT_TOKENIZER=mercadopago` con su `EXPO_PUBLIC_MERCADOPAGO_PUBLIC_KEY` en el
perfil, y `PAYMENT_GATEWAY=mercadopago` en el `.env` del backend— y volver a compilar. Cambiar solo
una deja la app mandando un token que la otra punta no entiende.

---

## 8. Verificación antes de abrir

No convocar a nadie sin pasar esta lista.

| Comprobación | Cómo |
| --- | --- |
| El túnel responde | `curl https://<dominio>.ngrok-free.app/health/live` da 200 |
| Los canales que anuncia la API | `curl .../v1/auth/channels` dice `email` (y `sms` solo si entra) |
| El correo llega de verdad | Pedir un código a **su propia** dirección verificada y recibirlo |
| El código se verifica tras un reinicio | Pedir código, reiniciar la API, verificarlo. Si falla, `OTP_PEPPER` quedó efímero |
| Las duraciones ofrecidas | Que `/v1/circles/slots` ofrezca la que eligió el PO, y solo esa |
| La subida de un documento | Hacerla desde un teléfono, no desde el portátil: es lo que prueba la firma con el host público |
| Los enlaces legales | Pulsarlos en la app: cada uno tiene que abrir **su** sección del aviso, no el principio |

### 8.1 Dejar la app sin juntas de prueba

Las juntas que quedaron de las pruebas de desarrollo confunden: quien entra por primera vez ve una
junta en dólares, o una de seis turnos que no es la que eligió el PO, y cree que se equivocó. Peor
aún si un probador ya figura como miembro de alguna.

```bash
cd apps/backend
npm run dev:reset-circles              # solo informa: lista lo que borraría
npm run dev:reset-circles -- --si      # borra
```

Sin `--si` no toca nada: enumera las juntas con su monto, moneda, turnos y estado, para mirar antes
de decidir. Con `--si` borra cada junta y lo que cuelga de ella —membresías, contratos, firmas,
retos de firma, cuotas, invitaciones, propuestas de inicio y el aviso de «fulano se unió», que
guarda la junta en un JSON sin clave foránea y si no se borra queda colgado en la bandeja—. Para
borrar solo algunas: `-- --si --id=<uuid> --id=<uuid>`, con los ids que imprime el informe.

Lo que **no** toca: los usuarios registrados, su verificación de identidad ni los parámetros de
negocio. Los cinco probadores siguen entrando con su cuenta, solo que a una app vacía.

Dos cosas que conviene saber:

- **Si la junta ya movió el libro contable, el script se niega** y no borra nada. `ledger_entries`
  y `ledger_transactions` son inmutables incluso con los disparadores apagados. Eso ya no es
  limpieza de datos de prueba: lo decide una persona.
- **Siete tablas son de solo inserción por diseño** (firmas de contrato, asientos y transacciones
  contables, versiones de parámetros, eventos de administración, auditoría del personal y notas de
  soporte). El script apaga dos de esas protecciones **dentro de la transacción**, para que un
  fallo las restaure sola, y al terminar comprueba que los trece disparadores volvieron a estar
  activos. Si alguna vez se hace a mano, esa comprobación no es opcional: dejar uno apagado
  silenciaría la auditoría durante todo el piloto.

Conviene una copia antes, aunque sea una base local:

```bash
docker exec -e PGPASSWORD=ayni ayni-backend-postgres-1 pg_dump -U ayni -d ayni > respaldo.sql
```

El script **solo funciona contra la base local**: se niega si `DB_HOST` no es `127.0.0.1`, y también
si `NODE_ENV=production`. En un ambiente desplegado una junta se cancela o se pausa desde el
back-office, nunca se borra.

Si lo que se quiere es partir de cero del todo, probadores incluidos, es más corto tirar la base
entera:

```bash
cd apps/backend && npm run db:down && docker volume rm ayni-backend_postgres-data
DB_PORT=55433 npm run db:up && npm run migrate:dev
```

Eso obliga a volver a sembrar los parámetros de negocio y a que los cinco se registren de nuevo.

---

## 9. El guion de los cinco

1. Los cinco se registran con su correo y reciben su código.
2. Los cinco suben su documento y quedan aprobados.
3. Uno crea la junta y elige monto y turno.
4. Los otros cuatro se unen desde `/circles/slots` y eligen turno.
5. Con la junta llena, los cinco firman el contrato y el pagaré. **El código de firma va al
   correo**, no al celular, desde la decisión del 29/12/2026.
6. Los cinco pagan su primera cuota con el sandbox: unos con tarjeta aprobada, al menos uno con una
   rechazada, al menos uno con Yape.
7. El ciclo no corre solo: `cd apps/backend && node dist/jobs/circle-cycle.js`.
8. Repetir 6 y 7 hasta completar los cinco turnos.

Conviene que **al menos un probador deje de pagar a propósito**: es la única forma de ver la mora,
la retención y el fondo de garantía funcionando.

---

## 10. El back-office, para mirar lo que pasa

No hace falta Cognito: el piloto usa la identidad de desarrollo, que ya viene configurada en los
dos lados (`STAFF_AUTH_PROVIDER=dev` en el backend y `VITE_AUTH_MODE=dev` en el back-office).

```bash
cd apps/backoffice
npm run dev          # http://localhost:5173
```

El back-office habla con la API **por `localhost`, no por el túnel**: corre en la misma máquina.
Su `.env.local` apunta a `http://localhost:3000` y así debe quedarse; el túnel es solo para los
teléfonos.

### Con qué rol entrar

La pantalla de acceso pide un correo cualquiera y unos roles con casillas. **Marque
`super_admin`.** Viene `operations` por defecto y no basta: deja fuera toda la parte financiera.

| Grupo del backend | Roles que lo cubren |
| --- | --- |
| `CIRCLE_READERS` | support, operations, finance, super_admin |
| `FINANCE_READERS` | finance, super_admin — **operations no entra** |
| `KYC_REVIEWERS` | operations, super_admin |
| `DELINQUENCY_READERS` | finance, operations, super_admin |
| `PARAMETER_READERS` | operations, finance, super_admin |

Con `operations` a secas no se ven las cuotas, los desembolsos ni el fondo de garantía.

### Qué se puede vigilar durante el piloto

Las juntas y sus ciclos, las aprobaciones pendientes, las revisiones de KYC, los parámetros de
negocio y sus propuestas, las cuotas y desembolsos, el fondo de garantía, y la morosidad con sus
condonaciones, bajas en firme, liberaciones de reembolso y reversiones de expulsión.

### Dos cosas que molestan y conviene saber de antemano

**La sesión se cae en cada reinicio de la API.** La clave del personal en modo dev se genera en el
constructor, nueva en cada arranque. No hay variable de entorno que lo arregle, a diferencia de
`JWT_PRIVATE_KEY` para la app: cada vez que `tsc-watch` recompile, hay que volver a entrar. No
rompe nada, solo interrumpe.

**Las acciones de escritura caducan a los cinco minutos.** Las rutas con `stepUp` —aprobar una
condonación, pausar una junta, revelar datos personales— exigen una autenticación reciente, y
`STAFF_STEP_UP_MAX_AGE_SECONDS` son 300 segundos. Mirar tiene el token entero, una hora; para
actuar después de un rato, vuelva a entrar.

---

## 11. Límites conocidos del piloto

- **Su máquina es el servidor.** Portátil dormido o ngrok caído, piloto caído.
- **El límite de peticiones es compartido:** todas las peticiones llegan con la IP del gateway.
- **No hay datos semilla.** Las juntas se crean al unirse; no hay nada que mirar antes.
- **Expo web pasa por el aviso de ngrok** del plan gratuito. La app nativa no.
- **Los enlaces `ayni://invite` y el cambio a árabe (RTL) no funcionan en Expo Go**, que usa
  `exp://`. El APK del perfil `tunnel` sí los resuelve, porque registra el esquema `ayni`: la
  limitación solo alcanza a quien pruebe desde Expo Go en la máquina de desarrollo.
- **La búsqueda de órdenes de Mercado Pago no funciona con credenciales de prueba.** El backend lo
  avisa en el log (`payments.gateway.orders_search_unavailable`) y sigue solo con los pagos.
- **Con la opción A, el filtrado de montos por duración no se prueba.** Ver 1.1.

---

## 12. Cómo se cierra

Un informe con lo que se completó del guion de la sección 9, los defectos encontrados y, de cada
uno, si es de la aplicación o del montaje del piloto. Esa distinción es la que decide si algo
bloquea el lanzamiento: un fallo del túnel o de floci no dice nada del producto.

Y dos cosas que el piloto deja preparadas y conviene no perder: los correos verificados en SES
siguen sirviendo, y la cuenta de Infobip caduca a los 14 días.
