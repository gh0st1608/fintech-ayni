# API de administración (back-office)

Endpoints `/admin/v1` para el personal interno ([backoffice-plan.md](../backoffice-plan.md)). No usan el token de la app: usan el **token del personal**, con otro emisor, otra audiencia y otras claves. No deben publicarse en el ALB público (BO8).

## Identidad del personal

`STAFF_AUTH_PROVIDER` define cómo se valida el token:

| Valor          | Uso                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `unconfigured` | Por defecto. Rechaza toda la API de administración con 401                                                                     |
| `oidc`         | Proveedor OIDC con MFA, recomendado Amazon Cognito (BO2). Valida firma RS256 o ES256 con su JWKS, emisor, audiencia y vigencia |
| `dev`          | Solo local. `POST /admin/v1/dev/sessions` emite tokens con el rol pedido. **Prohibido en production**: la API no arranca       |

Con `oidc`:

| Variable                 | Valor                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `STAFF_OIDC_ISSUER`      | Emisor, p. ej. `https://cognito-idp.us-east-1.amazonaws.com/<user-pool-id>`               |
| `STAFF_OIDC_AUDIENCE`    | Client id de la app del back-office. Se compara con `aud` o, si no viene, con `client_id` |
| `STAFF_OIDC_JWKS_URL`    | Opcional. Por defecto `<issuer>/.well-known/jwks.json`, la ruta de Cognito                |
| `STAFF_OIDC_ROLES_CLAIM` | Claim con los roles; por defecto `cognito:groups`. Los grupos que no son roles se ignoran |

- **Step-up:** las acciones críticas exigen `auth_time` de hace menos de `STAFF_STEP_UP_MAX_AGE_SECONDS` (300 s). Sin `auth_time`, se usa `iat`.
- **Claves:** se reutilizan 10 minutos. Un `kid` desconocido (rotación) vuelve a descargarlas, como mucho cada 30 segundos. Si la descarga falla, se conservan las anteriores.
- **Roles:** `support`, `operations`, `finance`, `admin` y `super_admin` ([matriz](../backoffice-plan.md#5-roles-y-permisos)).

## Endpoints

| Método y ruta                                          | Roles                                             | Respuesta                                               |
| ------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------- |
| `GET /admin/v1/me`                                     | Todos                                             | `{ staffId, email, roles, authenticatedAt }`            |
| `POST /admin/v1/dev/sessions`                          | — (solo con `dev`)                                | `{ accessToken, expiresIn }`                            |
| `GET /admin/v1/circles?state=&cadence=&limit=&cursor=` | `support`, `operations`, `finance`, `super_admin` | `{ items, nextCursor }`. **Auditada** (`circle.search`) |
| `GET /admin/v1/circles/:circleId`                      | `support`, `operations`, `finance`, `super_admin` | Detalle. **Auditada** (`circle.view`)                   |
| `POST /admin/v1/circles/:circleId/pause`               | `super_admin`, con step-up                        | Ver [circles.md](circles.md#pausa-copayni-61)           |
| `POST /admin/v1/circles/:circleId/resume`              | `super_admin`, con step-up                        | Igual                                                   |
| `GET /admin/v1/parameters`                             | `operations`, `finance`, `super_admin`            | `{ items, asOf }`                                       |
| `GET /admin/v1/parameters/:key/versions?asOf=`         | `operations`, `finance`, `super_admin`            | `{ items }`                                             |
| `POST /admin/v1/parameters/:key/preview`               | `finance`, `super_admin`                          | `{ impact, violations }`                                |
| `POST /admin/v1/parameters/:key/proposals`             | `finance`, `super_admin`                          | `{ proposal, impact }`                                  |
| `GET /admin/v1/parameter-proposals?status=`            | `operations`, `finance`, `super_admin`            | `{ items, nextCursor }`                                 |
| `POST /admin/v1/parameter-proposals/:id/approve`       | según el grupo, con step-up                       | La propuesta decidida                                   |
| `POST /admin/v1/parameter-proposals/:id/reject`        | según el grupo, con step-up                       | La propuesta decidida                                   |

- `POST /admin/v1/dev/sessions` recibe `{ email, roles }`. Sin el modo `dev` responde 404.
- **Listado:** del más nuevo al más antiguo. `limit` entre 1 y 100 (25 por defecto). `nextCursor` es `null` en la última página; un cursor alterado responde `VALIDATION_ERROR`.
- **Detalle:** suma `currentPeriod`, `pausedOn`, `memberships` y `startProposal` (`round`, `payout`, `months`, `respondBy`, `accepted`, `withdrawn`).
- **Datos personales enmascarados:** cada miembro trae `name` (`Juana P.`), `email` (`j***@mail.com`) y `phone` (`+51******321`). Revelar el dato completo será otra acción, con motivo y auditoría.
- **Cadencia (COPAYNI-118):** `cadence` filtra el listado por frecuencia (`monthly`, `biweekly`, `weekly`) y cada fila la trae, junto con `turns` y `startsOnDate`, el día real del primer turno. `months` sigue siendo el alias de `turns`. Operar sin ver la cadencia mezcla ciclos de distinta frecuencia en la misma pantalla.

Errores: `UNAUTHORIZED` (401) sin token, con token inválido o sin autenticación reciente; `FORBIDDEN` (403) si el rol no alcanza; `VALIDATION_ERROR` (400); `CIRCLE_NOT_FOUND` (404).

## Revisión manual del KYC

Con `KYC_PROVIDER=manual`, cada documento queda `in_review` hasta que el personal lo resuelve (fase 2 de [backoffice-plan.md](../backoffice-plan.md)). Roles: `operations` y `super_admin`; soporte y finanzas no ven documentos.

| Endpoint                                                 | Qué hace                                                                                                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/v1/kyc/reviews?status=&type=&limit=&cursor=` | La cola. `status` es `in_review` por defecto (del más antiguo al más nuevo); `approved` y `rejected` van del más reciente al más antiguo |
| `GET /admin/v1/kyc/reviews/:id`                          | El documento, sus páginas (`pageFiles`) y la persona enmascarada                                                                         |
| `GET /admin/v1/kyc/reviews/:id/pages/:page/url`          | URL de lectura de **60 s** para ver una página en el navegador. **Auditada** (`kyc.document.view`)                                       |
| `POST /admin/v1/kyc/reviews/:id/approve`                 | `{ monthlyIncome?, note? }`. **Auditada** (`kyc.approve`)                                                                                |
| `POST /admin/v1/kyc/reviews/:id/reject`                  | `{ reason, note? }`. **Auditada** (`kyc.reject`)                                                                                         |

- **Motivo del rechazo:** `reason` es un código de un catálogo fijo; la persona ve su texto en la app para corregir y reenviar. El personal no escribe texto que llegue al usuario.

  | Código            | Texto que ve la persona                                          |
  | ----------------- | ---------------------------------------------------------------- |
  | `illegible`       | El documento no se pudo leer: vuelve a escanearlo                |
  | `incomplete`      | Faltan páginas o partes del documento: vuelve a subirlo completo |
  | `expired`         | El documento está vencido: sube uno vigente                      |
  | `data_mismatch`   | Los datos del documento no coinciden con los de tu perfil        |
  | `not_recent`      | El comprobante no es reciente: sube uno de los últimos 3 meses   |
  | `income_mismatch` | El ingreso declarado no coincide con el comprobante              |
  | `wrong_document`  | El archivo no corresponde al documento pedido                    |

  Los textos son provisionales hasta que UX y Legal los revisen.

- **Nota interna (`note`):** solo queda en la auditoría.
- **Ingreso corregido:** al aprobar un comprobante de ingresos, `monthlyIncome` (unidades menores) reemplaza al declarado si el documento dice otro. Es el que usa el límite mensual. En otro tipo de documento responde `INCOME_ADJUSTMENT_NOT_ALLOWED` (422).
- **Una sola decisión:** si dos personas resuelven el mismo documento a la vez, solo una lo logra; la otra recibe `KYC_ALREADY_REVIEWED` (409) con el estado que quedó.
- **`superseded`:** la persona envió después otro documento del mismo tipo; conviene revisar el más nuevo.
- **Sin step-up (supuesto):** aprobar o rechazar no exige autenticación reciente, para no frenar la cola. Se puede exigir si Seguridad lo pide.
- **Quién lo resolvió:** queda en `reviewedBy` (el id del personal) y en la auditoría.

Errores: `KYC_REVIEW_NOT_FOUND` y `KYC_PAGE_NOT_FOUND` (404), además de los comunes.

## Búsqueda de personas

Para soporte (fase 2 de [backoffice-plan.md](../backoffice-plan.md)). Roles: `support`, `operations`, `finance` y `super_admin`.

| Endpoint                      | Qué hace                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/v1/users?query=`  | Busca por **email completo**, **teléfono con código de país** (`+51…`, admite espacios y guiones) o **id**. **Auditada** (`user.search`) |
| `GET /admin/v1/users/:userId` | Perfil, estado del último documento de cada tipo (`kyc`) y juntas (`circles`). **Auditada** (`user.view`)                                |

- **Solo coincidencia exacta:** una búsqueda parcial (`rosa`, `987654321`) responde `VALIDATION_ERROR` con `details.query`. Así no se puede recorrer la base con datos personales.
- **Enmascarado:** `name`, `email` y `phone` salen enmascarados, igual que en juntas.
- **Auditoría sin el dato buscado:** la búsqueda queda registrada con el actor, pero sin el email ni el teléfono que se buscó.
- `kyc` usa los mismos valores que `GET /v1/me/documents`: `not_submitted`, `in_review`, `approved` o `rejected`.

Errores: `USER_NOT_FOUND` (404), además de los comunes.

### Acciones de soporte

| Endpoint                                       | Roles                                        | Qué hace                                                                                                             |
| ---------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `POST /admin/v1/users/:userId/sessions/revoke` | `support`, `operations`, `super_admin`       | `{ reason }`. Cierra todas las sesiones abiertas (`revokedSessions`). La persona puede volver a entrar               |
| `POST /admin/v1/users/:userId/block`           | Los mismos                                   | `{ reason }`. Cierra sus sesiones y le impide abrir otra: verificar el código y renovar responden `403 USER_BLOCKED` |
| `POST /admin/v1/users/:userId/unblock`         | Los mismos, **con step-up**                  | `{ reason }`                                                                                                         |
| `POST /admin/v1/users/:userId/pii/reveal`      | `operations`, `super_admin`, **con step-up** | `{ reason }`. Devuelve email, teléfono y nombre completos                                                            |
| `GET /admin/v1/users/:userId/notes`            | El personal operativo                        | Notas de soporte, de la más reciente a la más antigua                                                                |
| `POST /admin/v1/users/:userId/notes`           | `support`, `operations`, `super_admin`       | `{ body }` (hasta 2000 caracteres). **De solo inserción**: no se editan ni se borran                                 |

- **Todas quedan en la auditoría** con el motivo (`user.sessions.revoke`, `user.block`, `user.unblock`, `user.pii.reveal`, `user.note.add`). El motivo no se escribe en los logs de la aplicación.
- **Bloqueo:** `block` y `unblock` son idempotentes (`changed: false` si ya estaba así). El perfil (`GET /admin/v1/users/:userId`) incluye `blocked: { at, reason }` o `null`; el motivo es interno.
- **Access token vigente:** bloquear o revocar no invalida el access token que la persona ya tiene; vence solo (`ACCESS_TOKEN_TTL_SECONDS`, 15 minutos por defecto). Lo que se corta es la renovación.
- **Supuesto:** las notas de soporte no están en la matriz del plan. Las leen todos los que ven a la persona y las escriben quienes atienden (`support`, `operations` y `super_admin`).

## Cuenta de cobro

COPAYNI-81: la cuenta donde la persona recibe su pozo la registra el personal ([payouts.md](payouts.md#cuenta-de-cobro-copayni-81)).

| Endpoint                                     | Roles                                             | Qué hace                                                                                                     |
| -------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `GET /admin/v1/users/:userId/payout-account` | `support`, `operations`, `finance`, `super_admin` | `{ current, history, banks }`: la vigente, todas las anteriores y los bancos admitidos, enmascaradas         |
| `PUT /admin/v1/users/:userId/payout-account` | `operations`, `super_admin`, **con step-up**      | Registra o reemplaza la cuenta. Cada elemento trae además `registeredBy`, `registeredByEmail` y `replacedAt` |

## Finanzas (solo lectura)

Fase 3 de [backoffice-plan.md](../backoffice-plan.md). Roles: `finance` y `super_admin`. **Ninguno mueve dinero:** el capital semilla y las correcciones pasan por la [doble aprobación](#doble-aprobación-del-fondo-de-garantía).

| Endpoint                                                                     | Qué hace                                                                                                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/v1/finance/installments?status=&period=&cadence=&limit=&cursor=` | Cuotas del vencimiento más reciente al más antiguo, con `totals` (cantidad y suma por estado, **cadencia** y moneda). `period` es `AAAA-MM` |
| `GET /admin/v1/finance/payouts?limit=&cursor=`                               | Pozos entregados, del más reciente al más antiguo                                                                                           |
| `GET /admin/v1/finance/guarantee-fund?limit=&cursor=`                        | `balances` por moneda (saldo, círculos en curso, `minimum` y `belowMinimum`), `totals` por cadencia y los movimientos del fondo             |

- **Estados de cuota:** `pending`, `paid`, `overdue`, `defaulted`, `retained` y `deducted`, como en el ciclo mensual.
- **Persona:** solo `userId` y el nombre enmascarado; finanzas no necesita email ni teléfono.
- **Mínimo del fondo:** `GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE` cuotas base por círculo en curso (R18), la misma regla que la alerta del backend.
- **Movimientos:** importe positivo entra al fondo y negativo sale. `reason` solo viene en los movimientos manuales (`seed_capital`, `adjustment`).
- **Datos simulados:** mientras el ciclo use `CIRCLE_PAYMENTS_ADAPTER=fake` y la tarea diaria siga apagada en prd, estas vistas muestran lo que haya en la base, sin conciliar contra la pasarela.

### Cadencia en finanzas (COPAYNI-118)

Agrupar solo por mes mezcla una junta mensual con cuatro semanas de otra: la cifra sale sumada y la conciliación deja de cuadrar a simple vista. Por eso:

- `totals` de cuotas agrupa por estado, **cadencia** y moneda. Con solo juntas mensuales sale una fila por estado, como antes, y además dice de qué cadencia es. `cadence` en la consulta acota tanto el listado como los totales.
- Cada cuota trae `turn` (el turno del ciclo) y `cadence`, además de `period` y `dueOn`. El mes no identifica una cuota fuera de la cadencia mensual: en una junta semanal hay cuatro cuotas en el mismo mes.
- Cada pozo entregado trae `turn` y `cadence`.
- El fondo de garantía expone `totals`: aporte y uso **por cadencia y moneda**, leídos por separado y no como un neto. Los movimientos manuales no tienen junta y por tanto tampoco cadencia: salen en su propia fila con `cadence: null` y no se reparten entre las demás. Cada movimiento trae además la `cadence` de su junta.

## Doble aprobación del fondo de garantía

COPAYNI-73. Una persona propone el capital semilla o una corrección y **otra** la aprueba; recién entonces se registra en el libro contable del fondo. **Regla provisional hasta cerrar BO6:** proponen y deciden `finance` y `super_admin`, y nunca la misma persona.

| Endpoint                                         | Roles                       | Qué hace                                                                                               |
| ------------------------------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `POST /admin/v1/guarantee-fund/movements`        | `finance`, `super_admin`    | `{ kind, amount, currency, reason }`. Crea la propuesta **pendiente** (201). No mueve dinero           |
| `GET /admin/v1/approvals?status=&limit=&cursor=` | `finance`, `super_admin`    | Propuestas de la más reciente a la más antigua. `status`: `pending`, `approved`, `rejected`, `expired` |
| `POST /admin/v1/approvals/:approvalId/approve`   | Los mismos, **con step-up** | Cierra la propuesta y registra el movimiento                                                           |
| `POST /admin/v1/approvals/:approvalId/reject`    | Los mismos                  | `{ reason }`. Cierra la propuesta sin mover dinero                                                     |

- **Propuesta:** `kind` es `seed_capital` (monto positivo) o `adjustment` (positivo entra, negativo sale). `amount` en unidades menores, entero, distinto de cero y hasta 1.000.000.000. `currency` debe ser una moneda operada.
- **Respuesta:** `{ id, action, movement: { kind, amount: { amount, currency }, reason }, status, proposedBy, proposedAt, expiresAt, decidedBy, decidedAt, decisionReason }`. `proposedBy` y `decidedBy` traen `{ staffId, email }`.
- **Vencimiento:** una propuesta sin decidir vence a las `STAFF_APPROVAL_TTL_HOURS` (72 por defecto) y se lista como `expired`; no se puede aprobar.
- **Cuatro ojos:** quien propuso no puede aprobar ni rechazar (`403 APPROVAL_SELF_DECISION`). Se compara el id del personal y, si ambos lo traen, el email. La base lo refuerza con una restricción sobre el id.
- **Idempotencia y atomicidad:** primero se cierra la propuesta (solo si sigue pendiente y vigente) y después se registra el movimiento con la clave `kind:approvalId`. Si el registro falla, la propuesta vuelve a pendiente para reintentar; dos aprobaciones simultáneas no duplican el movimiento.
- **Nunca se edita ni se borra:** un error se corrige con otra propuesta de `adjustment`.
- **Auditoría:** `guarantee_fund.movement.propose` (con tipo, monto, moneda y motivo), `approval.approve` y `approval.reject` (con el motivo), cada intento con su resultado.

Errores: `VALIDATION_ERROR` (400), `APPROVAL_SELF_DECISION` o `FORBIDDEN` (403), `APPROVAL_NOT_FOUND` (404), `APPROVAL_NOT_PENDING` (409, `details.status` dice si ya se aprobó, se rechazó o venció).

## Mora

COPAYNI-94. `GET /admin/v1/delinquency?view=grace|expelled|debts|refunds&limit=&cursor=`, de lectura, para `finance`, `operations` y `super_admin`. Responde `{ items, nextCursor, pending, writtenOff }`; `pending` suma por moneda lo que queda por cobrar en toda la vista —monto más cargo, **menos lo condonado** (COPAYNI-143) y **menos lo quitado** (COPAYNI-144)— y `writtenOff` suma lo quitado, que tiene total propio porque una quita no es un cobro.

| Vista      | Qué lista                                                                                | `amount`   | `lateFee`      | `waived`     | `writtenOff` | `settledAt`                |
| ---------- | ---------------------------------------------------------------------------------------- | ---------- | -------------- | ------------ | ------------ | -------------------------- |
| `grace`    | Cuotas vencidas sin pagar dentro de la gracia (`DELINQUENCY_GRACE_DAYS`), sin expulsados | La cuota   | `null`         | `null`       | `null`       | `null`; trae `graceEndsOn` |
| `expelled` | Todas las expulsiones                                                                    | Lo vencido | Cargo por mora | Lo condonado | Lo quitado   | Deuda saldada              |
| `debts`    | Expulsiones con deuda (vencido más cargo mayor que cero)                                 | Lo vencido | Cargo por mora | Lo condonado | Lo quitado   | Deuda saldada              |
| `refunds`  | Expulsiones con cuotas a devolver (salieron antes de su turno)                           | A devolver | `null`         | `null`       | `null`       | Devolución pagada          |

- Cada ítem trae `id` (cuota o expulsión), `circleId`, `member` (`userId` y el nombre enmascarado), `period` y `date` (vencimiento o expulsión).
- `waived` y `writtenOff` **no** están descontados de `amount` ni de `lateFee`: la fila sigue mostrando la deuda que se registró al expulsar, y lo que viene neto es `pending`.
- `writtenOffAt` lleva la fecha en que la deuda quedó **cerrada por quita**, que no es lo mismo que saldada: nadie pagó, se dejó de cobrar.
- `refundFrozenAt` lleva la fecha en que la devolución quedó **retenida por deuda viva** (opción X, ver abajo). En `refunds` separa dos filas que de otro modo se leen igual: la retenida y la que solo espera a que la junta cierre.
- De lo más reciente a lo más antiguo; `limit` entre 1 y 100 (25 por defecto).
- Back-office: sección "Mora" con las cuatro vistas y enlaces a la persona y a la junta.

### De qué se compone una deuda (COPAYNI-142)

`GET /admin/v1/delinquency/debts/:expulsionId`, mismos roles. El total que lista la vista `debts` es un número que operaciones no puede defender en una conversación: a la persona le parece que se le cobra por meses en los que ya no está en la junta. Esto lo descompone.

Responde `{ id, circleId, member, period, expelledOn, settledAt, total, lateFee, breakdown, waived, writtenOff, outstanding, waivers, writeOffs, closedByWriteOff, paid, refund }`. **`total` es el guardado y no cambia**; `breakdown` solo lo descompone:

| Campo                                | Qué es                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------- |
| `overdue[]`                          | Cuotas ya vencidas el día de la expulsión. Al menos una: la que la causó      |
| `upcoming[]`                         | Cuotas que aún no vencían. Vacío para quien salió antes de su turno           |
| `overdueSubtotal`, `upcomingSubtotal`| Suma de cada sección, con las cuotas enteras                                  |
| `principal`                          | Capital: los dos subtotales menos `retention`                                 |
| `lateFee`                            | Cargo por mora, **aparte** del capital: son dos conceptos y se negocian distinto |
| `retention`                          | Lo retenido del pozo, que ya fue al fondo (COPAYNI-60)                        |
| `total`                              | `principal + lateFee`, igual al `total` de arriba                             |

Cada cuota de las dos listas trae `turn` (ordinal, **no** un mes), `label` («Mes 4 · 2027-04-01», en la unidad de la cadencia), `dueOn` y `amount`; `lateFee` solo en la que causó la expulsión, porque sobre las que nunca vencieron no se devengó ninguno. El turno y el día identifican la cuota en lugar del mes porque en semanal y quincenal el mes mezcla varias (COPAYNI-118).

**Qué entra en la deuda no es siempre lo mismo.** R20 dice que incluye todas las cuotas restantes, y eso vale para **quien ya cobró el pozo**: debe los turnos que le quedaban, menos la retención. A quien fue expulsado **antes de su turno** se le debe lo contrario: su deuda es la única cuota impaga, y lo pagado se le devuelve menos la penalidad al cerrar la junta. Por eso un desglose trae siete cuotas futuras y otro ninguna, y ambos están bien.

**El desglose se recompone, no se lee.** Las cuotas que lo forman no existen como filas: al expulsar se dejan de abrir, así que los turnos pendientes nunca llegaron a `circle_installments`. Se recompone de tres datos congelados —el precio del slot (`circle_memberships.price`, el mismo que usó la expulsión), el arranque y la cadencia de la junta— y se entrega **solo si suma exactamente `total`**. Si no suma, `breakdown` es `null` y queda el total: antes que un desglose que invite a negociar sobre una cifra equivocada, ninguno. Con el esquema de hoy no debería ocurrir (el precio es obligatorio desde COPAYNI-131), así que un `null` señala una incoherencia que merece mirarse.

Las secciones se separan por la **fecha de la expulsión**, no por hoy: la deuda quedó fijada ese día, y medirlas contra hoy haría que «lo vencido» creciera solo con el calendario sin que nadie cobre nada.

`lateFee` va además fuera del desglose: es el cargo **aplicado**, tal como está guardado, y hay que conocerlo aunque el desglose no se haya podido recomponer, porque es el techo de una condonación.

Errores: `VALIDATION_ERROR` (400, `expulsionId` no es un UUID), `FORBIDDEN` (403), `DEBT_NOT_FOUND` (404).

### Condonar el cargo por mora (COPAYNI-143)

Cuando la pasarela falla un cobro por su cuenta, el cargo por mora se aplica igual. Esto lo excepciona, y es lo único que la pantalla de mora escribe.

**No se edita el cargo: se registra la excepción.** El cargo original sigue intacto en `circle_expulsions`, y la condonación se guarda aparte, con su motivo, en `delinquency_waivers`. La diferencia importa en una auditoría: un revisor tiene que poder ver que la regla se aplicó y que alguien la excepcionó por un motivo, no un cero sin explicación en la fila de esa persona. Por eso el detalle devuelve las tres cosas: `lateFee` (lo que la regla aplicó), `waived` (lo condonado) y `outstanding` (`total - waived - writtenOff`, lo que queda por cobrar); `waivers[]` trae cada una con `amount`, `reasonCode`, `note`, `createdAt` y `approvedBy`.

**No hay asiento de condonación en el ledger, y no es un olvido.** El ledger es de doble entrada y sus asientos suman cero entre dos cuentas reales; la deuda de un expulsado no está asentada —vive en `circle_expulsions` y solo su cobro genera un movimiento (`debt_recovered`)—, así que condonar un cargo que nunca se asentó no tiene contrapartida que abonar. Lo que sí cambia es **lo que entra al fondo al saldar**: se recupera `vencido + cargo − condonado − quitado`, porque asentar la deuda entera diría que entró un dinero que nadie cobró. La deuda que ve la persona en la app baja igual.

- `POST /admin/v1/delinquency/debts/:expulsionId/late-fee-waivers` (`finance` y `super_admin`; operaciones ve la mora pero no excepciona reglas de dinero). Cuerpo: `amount` en unidades menores, `reasonCode` del catálogo cerrado —`gateway_failure`, `ayni_error`, `goodwill`, `legal_resolution`— y `note` opcional. **No cambia la deuda**: deja una propuesta pendiente en el mismo riel de `staff_approvals` que el fondo (COPAYNI-73).
- `GET /admin/v1/delinquency/late-fee-waivers?status=&limit=&cursor=` (los mismos roles que leen la mora): las propuestas, de la más reciente. Filtra por acción, así que no mezcla con las del fondo ni con las de parámetros.
- `POST /admin/v1/delinquency/late-fee-waivers/:approvalId/approve` **exige autenticación reciente** (step-up) y que decida otra persona. Aquí es donde la deuda baja.
- `POST .../reject` con `reason`: el cargo se queda como está y el motivo queda en la auditoría.

Reglas: lo condonado nunca supera el cargo aplicado **menos lo ya condonado** (dos condonaciones parciales no pueden sumar más que el cargo), solo se condona el cargo y nunca el capital —eso es una quita de deuda, abajo—, y mientras una propuesta espera decisión no se abre otra sobre la misma deuda, porque cada una se comprueba contra lo aprobado y ninguna vería a la otra. El techo se comprueba al proponer **y** al aprobar: entre las dos cosas la deuda pudo saldarse o condonarse por otra vía, y entonces se niega la aprobación y la propuesta sigue pendiente, para que una persona decida si la cierra o la reescribe.

**Idempotencia:** `delinquency_waivers.approval_id` es único. Una aprobación produce una condonación y solo una, así que dos personas aprobando a la vez no condonan dos veces, y si el registro falla la propuesta vuelve a pendiente: aprobada sin condonación sería una mentira en la auditoría.

Errores: `VALIDATION_ERROR` (400, con `amount: exceeds_late_fee` y `available` para que la pantalla diga cuánto queda), `FORBIDDEN` (403, o `APPROVAL_SELF_DECISION` si la propuso la misma persona), `DEBT_NOT_FOUND` y `APPROVAL_NOT_FOUND` (404), `DEBT_ALREADY_SETTLED`, `WAIVER_PROPOSAL_PENDING` y `APPROVAL_NOT_PENDING` (409).

### Quitar la deuda (COPAYNI-144)

Hay deudas que no se van a cobrar: la persona es ilocalizable, gestionarlo cuesta más que el importe, o se llega a un acuerdo por menos. Esto las cierra sin dejar la cifra abierta para siempre, con el mismo patrón de excepción registrada que la condonación.

**La deuda original no se toca.** Sigue intacta en `circle_expulsions` y la quita se guarda aparte, con su motivo, en `debt_writeoffs`. El detalle devuelve `writtenOff` (lo quitado), `writeOffs[]` (cada una con `amount`, `reasonCode`, `note`, `createdAt` y `approvedBy`) y `closedByWriteOff`. La vista de mora añade la columna `writtenOff` por fila, el total propio `writtenOff` por moneda —aparte de `pending`, porque una quita no es un cobro y finanzas tiene que poder decir cuánta deuda se dejó de cobrar— y `writtenOffAt` cuando la deuda quedó cerrada.

**Tabla propia y no una columna más en `delinquency_waivers`.** Se parecen y no son lo mismo: el techo de la condonación es el cargo por mora y su catálogo habla de por qué el cargo no debió aplicarse; el de la quita es el saldo entero, capital incluido, y su catálogo habla de por qué esa deuda no se va a cobrar. Compartir tabla obligaría a un `CHECK` condicional por ámbito, que es la forma elegante de no comprobar nada.

**`written_off_at` y no `settled_at`.** `settled_at` significa cobrado: lo escribe el pago y alimenta el asiento `debt_recovered`. Reutilizarlo diría que entró al fondo un dinero que nadie pagó. La columna nueva dice lo otro —cerrada sin cobrar— y es lo que permite que el índice parcial de deudas abiertas siga siendo parcial: `openDebtsOf` está en el camino de unirse a una junta y se consulta en cada intento. Una deuda cerrada por quita **deja de bloquear** esa unión.

- `POST /admin/v1/delinquency/debts/:expulsionId/write-offs` (`finance` y `super_admin`). Cuerpo: `amount` en unidades menores, `reasonCode` del catálogo cerrado —`unlocatable`, `cost_exceeds_debt`, `settlement_agreement`, `ayni_error`, `legal_resolution`— y `note` opcional. **No cambia el saldo**: deja una propuesta pendiente en el mismo riel de `staff_approvals`.
- `GET /admin/v1/delinquency/write-offs?status=&limit=&cursor=` (los mismos roles que leen la mora): las propuestas, de la más reciente. Filtra por acción.
- `POST /admin/v1/delinquency/write-offs/:approvalId/approve` **exige autenticación reciente** (step-up) y que decida otra persona. Aquí es donde el saldo baja y, si llega a cero, la deuda queda cerrada por quita, en la misma transacción que el registro.
- `POST .../reject` con `reason`: la deuda se queda viva y el motivo queda en la auditoría.

#### El piso del 5 %, y cuándo muerde de verdad

El PO fijó (R20) que la penalidad de devolución no baja del 5 % de lo pagado, y la regla de esta historia es que una quita no puede dejar al expulsado **recuperando más** de lo que ese piso permite. Conviene decir con precisión cuándo se activa, porque no es siempre.

Lo que la persona recupera en neto es su devolución congelada menos lo que siga debiendo: `recuperado = devolución − (saldo − quita)`, y el piso exige `recuperado ≤ pagado − 5 % de pagado`. Como la devolución se calcula al expulsar **ya neta** de la penalidad congelada de esa junta, y esa penalidad no baja del piso mientras la valide el back-office, la desigualdad se cumple sola para cualquier quita que no supere el saldo: **el caso normal nunca la viola**, y una quita total deja a la persona perdiendo exactamente el 5 %.

Muerde en el caso que sí importa: una junta que congeló una penalidad **por debajo** del piso. El `CHECK` de `circles.delinquency_refund_penalty_bps` admite de 0 a 10 000 y la validación del piso solo mira los valores nuevos, así que una junta antigua puede llevar una penalidad menor. Ahí la devolución ya recupera más de lo que el piso permite, y la comprobación es lo que impide que una quita lo agrave. Quien **ya cobró el pozo** no tiene devolución que inflar, así que su techo es el saldo entero.

Reglas: la quita nunca supera el saldo pendiente —que ya viene neto de lo condonado y de lo ya quitado— ni el techo del piso, y mientras una propuesta espera decisión no se abre otra sobre la misma deuda. Los dos techos se comprueban al proponer **y** al aprobar; si entre las dos cosas la deuda se cobró o se cerró, se niega la aprobación y la propuesta sigue pendiente.

**Idempotencia:** `debt_writeoffs.approval_id` es único. Una aprobación produce una quita y solo una, el reintento devuelve la que había sin volver a cerrar nada, y si el registro falla la propuesta vuelve a pendiente.

Errores: `VALIDATION_ERROR` (400, con `amount: exceeds_outstanding` o `amount: breaches_penalty_floor`, y `available` para que la pantalla diga hasta cuánto llega), `FORBIDDEN` (403, o `APPROVAL_SELF_DECISION`), `DEBT_NOT_FOUND` y `APPROVAL_NOT_FOUND` (404), `DEBT_ALREADY_SETTLED`, `DEBT_ALREADY_WRITTEN_OFF`, `WRITEOFF_PROPOSAL_PENDING` y `APPROVAL_NOT_PENDING` (409).

### La devolución se congela mientras la deuda siga viva (opción X)

El PO decidió el 14/11/2026 que deuda y devolución **no se compensan** (pending-scope R20-4 y §3.1): la devolución se **congela** mientras la deuda esté activa y se libera **automáticamente** al pagarla. La decisión llegó después de cerrar COPAYNI-57, que es donde habría entrado, así que durante un tiempo no estuvo implementada: al cerrar la junta se pagaba toda devolución con `paid` y `refund`, sin mirar la deuda. Esto la implementa, y es lo que COPAYNI-145 presupone para poder liberar una congelada a mano.

**Dónde se decide:** al cerrar la junta, devolución por devolución (`CircleCycle.decideRefunds`), con el saldo de ese momento ya neto de condonaciones (COPAYNI-143) y quitas (COPAYNI-144). La deuda de quien se expulsó en esa misma corrida es la que la expulsión acaba de registrar.

**Qué cambia en el ledger.** Congelar no es compensar: los montos no se tocan. De los tres asientos de una devolución, el cierre emite siempre los dos primeros y retiene el tercero:

| Asiento       | De              | A               | Congelada | Liberada |
| ------------- | --------------- | --------------- | --------- | -------- |
| `refund_due`  | fondo           | `refunds_payable` | sí      | sí       |
| `penalty`     | `refunds_payable` | fondo         | sí        | sí       |
| `refund_paid` | `refunds_payable` | `external`    | **no**    | sí       |

El fondo pierde lo mismo en los dos casos y se queda con la penalidad en los dos: lo que cambia es que el dinero espera en `refunds_payable`, con dueño y nombre, en vez de salir. Por eso el balance del fondo del ejemplo de §3.1 sigue cerrando en +600.

**Cómo se libera.** Cobrar la deuda emite ese tercer asiento y paga, sin que nadie apruebe nada (`SettleMemberDebtUseCase`): la escritura de la deuda y la de la devolución van en la misma transacción, porque partirlas dejaría a alguien con la deuda saldada y el dinero retenido. La transferencia va después y es idempotente por (`circleId`, `userId`), y la clave del asiento, `refund_paid:<circleId>:<userId>`, es la misma que usaría el cierre: un reintento no paga dos veces. Liberarla **sin** cobrar la deuda es una excepción con motivo y doble aprobación, y va por COPAYNI-145.

**Por qué una columna y no un estado derivado.** `circle_expulsions.refund_frozen_at` existe porque `refunded_at IS NULL` significaba dos cosas que la vista necesita separar: que la junta no cerró, o que cerró y la devolución quedó retenida. Derivarlo de la deuda tampoco sirve: la congelación se decide al cerrar y con el saldo de ese momento, y pagar la deuda después es justo lo que la libera; si el estado se recalculase, una deuda saldada borraría la prueba de que llegó a congelarse.

**Dónde no alcanza.** Quien **ya cobró su pozo** no tiene devolución que congelar, y es justo quien deja la deuda grande. La opción X no protege en el escenario de mayor pérdida (pending-scope P6); eso se contiene con la retención del payout (COPAYNI-60) y el tope del pozo.

### Liberar una devolución retenida (COPAYNI-145)

La opción X la suelta sola al cobrar la deuda. Esto es la otra puerta, la de los casos que no terminan en cobro: la deuda se cerró por quita, la pasarela falló y la devolución quedó colgada, hay una resolución judicial o un acuerdo de pago, o el error fue de Ayni. Pagar aunque la deuda siga viva es exactamente lo que la opción X prohíbe por defecto, así que aquí es una **excepción registrada**, con motivo y doble aprobación, sobre el mismo riel que la condonación y la quita.

**No se elige el importe.** Una devolución es una transferencia, no un saldo que se vaya consumiendo: se paga entera, por lo que diga `refund_amount`, que ya viene neto de la penalidad congelada de esa junta. Dejar elegir cuánto abriría una vía para devolver de más y partir una transferencia no significaría nada. Por eso el cuerpo solo lleva el motivo.

**La deuda no cambia.** Liberar no es compensar ni cobrar: el saldo sigue igual, la deuda sigue bloqueando unirse a otra junta y para cerrarla hay que saldarla (COPAYNI-57) o quitarla (COPAYNI-144). El detalle de la deuda devuelve `refundReleases[]` (`amount`, `reasonCode`, `note`, `createdAt`, `approvedBy`), y `frozenRefund` pasa a `null` en cuanto se paga.

- `POST /admin/v1/delinquency/debts/:expulsionId/refund-release` (`finance` y `super_admin`). Cuerpo: `reasonCode` del catálogo cerrado —`debt_written_off`, `gateway_failure`, `legal_resolution`, `settlement_agreement`, `ayni_error`— y `note` opcional. **No paga nada**: deja una propuesta pendiente con el importe retenido.
- `GET /admin/v1/delinquency/refund-releases?status=&limit=&cursor=` (los mismos roles que leen la mora): las propuestas, de la más reciente. Filtra por acción.
- `POST /admin/v1/delinquency/refund-releases/:approvalId/approve` **exige autenticación reciente** (step-up) y que decida otra persona. Aquí es donde sale el dinero: el registro, la fecha de pago y el asiento `refund_paid` se escriben en una transacción, y la transferencia se pide después.
- `POST .../reject` con `reason`: la devolución se queda retenida y el motivo queda en la auditoría.

**Las cuatro negativas se distinguen a propósito.** `CIRCLE_NOT_FINISHED` (la devolución se calcula al cerrar: antes no existe la cifra), `NO_REFUND_TO_RELEASE` (esa persona ya había cobrado su pozo), `REFUND_NOT_FROZEN` (cerró sin deuda, así que se pagó sin más) y `REFUND_ALREADY_PAID` (ya salió: por el cobro de la deuda o por una liberación anterior). Un «no se puede» a secas obligaría a quien atiende el caso a adivinar cuál de los cuatro es.

**Idempotencia, que aquí cuesta dinero.** Esta aprobación termina en una transferencia real, así que el corte está en cuatro sitios: `refund_releases.approval_id` es único, el `UPDATE` que marca `refunded_at` solo toca la fila que **sigue retenida y sin pagar**, el asiento lleva la clave `refund_paid:<circleId>:<userId>` y el pago es idempotente por (`circleId`, `userId`). Solo si el `UPDATE` marcó la fila se pide la transferencia: un reintento no marca nada y por tanto no paga. Un índice único por expulsión remata que una devolución se libera una sola vez. Si el registro falla, la propuesta vuelve a pendiente, porque aprobada sin pago sería una mentira en la auditoría.

Entre proponer y aprobar la devolución pudo pagarse sola, así que la condición se comprueba otra vez al aprobar; si ya no está retenida, se niega la aprobación y la propuesta sigue pendiente para que una persona decida si la cierra.

Errores: `VALIDATION_ERROR` (400, `reasonCode: invalid`), `FORBIDDEN` (403, o `APPROVAL_SELF_DECISION`), `DEBT_NOT_FOUND` y `APPROVAL_NOT_FOUND` (404), los cuatro de arriba más `RELEASE_PROPOSAL_PENDING` y `APPROVAL_NOT_PENDING` (409).

### Revertir la expulsión (COPAYNI-146)

Las otras tres excepciones de esta sección parten de que la expulsión fue correcta y discuten el dinero: se condona el cargo, se quita la deuda, se libera la devolución. Esta parte de lo contrario, y es el riesgo P12 del pending-scope: el cobro falló por algo ajeno al miembro —la pasarela se cayó, el abono venía en camino, la gracia venció en feriado, el error fue de Ayni— y la expulsión **no debió ocurrir**. Revertirla no perdona nada: deshace lo que se hizo.

**No se elige qué se deshace.** El cuerpo solo lleva el motivo, porque los efectos los determina la expulsión y van juntos o no van:

1. **El miembro vuelve con su turno**, poniendo `circle_memberships.expelled_at` a `NULL`.
2. **La cuota vuelve a ser cobrable**: de `defaulted` a `overdue`, **sin el cargo por mora**, y se puede pagar desde la app o por webhook como cualquier otra.
3. **La deuda deja de existir y de bloquear**: una expulsión con `reverted_at` no cuenta en `openDebtsOf` ni en el pendiente de las vistas de mora, y deja de impedir unirse a otra junta.
4. **La retención vuelve del fondo**, si la hubo: a quien ya había cobrado su pozo, expulsarle aplicó la retención y emitió `retention_to_fund`, dinero real que pasó al fondo de garantía. La reversión emite el asiento inverso, `retention_returned:<circleId>:<userId>` (fondo → `retention_held`), porque el fondo no se queda con un dinero que no le toca. El importe se **lee del ledger**, no se recalcula: el precio del slot guarda la retención del turno, no la parte que se llegó a aplicar.

**La cuota revertida no vuelve a expulsar.** Devolverla a `overdue` sin más la dejaría a merced de la siguiente corrida del ciclo, que volvería a expulsar por lo mismo. La reversión guarda su `installment_id` y el ciclo la excluye de `defaultedInstallments`: la inmunidad es **de esa cuota**, no de la persona, así que si otra cuota falla más adelante se expulsa con normalidad.

**El límite real es el turno, no un plazo.** No hay ventana de días para revertir: lo que lo cierra es que otro miembro haya tomado ese turno (COPAYNI-59), porque el turno es de quien lo tomó y quitárselo para deshacer un error de Ayni sería cambiar una injusticia por otra. Lo garantiza el único parcial `uq_circle_memberships_position`, no una lectura previa: reponer es `expelled_at = NULL` y revienta si el turno está ocupado. El caso de uso lo comprueba antes solo para poder decirlo con todas las letras.

Es la **única** operación de mora que también decide `operations`: quien atiende el reclamo de una expulsión indebida es operaciones, y lo que se deshace no es una regla de dinero sino un error de cobro.

- `POST /admin/v1/delinquency/expulsions/:expulsionId/reversal` (`finance`, `operations` y `super_admin`). Cuerpo: `reasonCode` del catálogo cerrado —`gateway_outage`, `payment_in_transit`, `grace_on_holiday`, `ayni_error`, `legal_resolution`— y `note` opcional. **No deshace nada**: deja una propuesta pendiente.
- `GET /admin/v1/delinquency/expulsion-reversals?status=&limit=&cursor=` (los mismos roles que leen la mora): las propuestas, de la más reciente. Filtra por acción.
- `POST /admin/v1/delinquency/expulsion-reversals/:approvalId/approve` **exige autenticación reciente** (step-up) y que decida otra persona. Aquí se deshace, entero y en una transacción.
- `POST .../reject` con `reason`: la expulsión se mantiene, la persona sigue fuera y el motivo queda en la auditoría. Rechazar no la cierra: se puede volver a proponer.

**Las negativas se distinguen a propósito**, igual que en la liberación: `TURN_ALREADY_TAKEN` (con la `position` en los detalles), `CIRCLE_ALREADY_FINISHED` (la junta repartió sus pozos y liquidó sus devoluciones: reponer a un miembro cambiaría cifras ya pagadas), `EXPULSION_ALREADY_REVERTED`, `DEBT_ALREADY_CLOSED` (con `how`: `settled` o `written_off`; el cobro ya entró al fondo y la quita ya se registró, así que deshacer la expulsión dejaría esos movimientos apuntando a algo que oficialmente no pasó) y `NO_DEFAULTED_INSTALLMENT`. El detalle de la deuda las adelanta en `reversible` (`can` y `blockedBy`) para que el back-office no ofrezca un botón que va a fallar, y devuelve `revertedAt` y `expulsionReversals[]` (`installmentId`, `reasonCode`, `note`, `retentionReturned`, `createdAt`, `approvedBy`). La fila **no desaparece** del listado: la expulsión ocurrió y su rastro importa; lo que cambia es que sale marcada con `revertedAt` y no suma en el pendiente.

**Idempotencia.** `circle_expulsion_reversals.approval_id` es único y el `INSERT` lleva `ON CONFLICT DO NOTHING RETURNING id`: solo si insertó se aplican los cuatro efectos, así que un reintento devuelve la reversión que ya había sin devolver la retención dos veces. Un índice único por expulsión remata que una expulsión se revierte una sola vez. Si aplicar falla —el turno lo tomaron entre proponer y aprobar—, la propuesta vuelve a pendiente, porque aprobada sin deshacer sería una mentira en la auditoría.

Errores: `VALIDATION_ERROR` (400), `FORBIDDEN` (403, o `APPROVAL_SELF_DECISION`), `DEBT_NOT_FOUND` y `APPROVAL_NOT_FOUND` (404), los cinco de arriba más `REVERSAL_PROPOSAL_PENDING` y `APPROVAL_NOT_PENDING` (409).

## Ejecuciones del ciclo mensual

`GET /admin/v1/cycle-runs?limit=&cursor=` (`support`, `operations`, `finance` y `super_admin`): cada ejecución de la tarea diaria, de la más reciente a la más antigua, con `businessDate` (día del negocio en America/Lima), `advanced`, `locked`, `failed` y `failures` (`circleId` y el mensaje del error, recortado a 300 caracteres). La tarea guarda el resumen al terminar; si no puede guardarlo, la ejecución igual termina y queda el error `circles.cycle.run_record_failed` en el log.

## Parámetros de negocio (COPAYNI-134)

`GET /admin/v1/parameters` (`operations`, `finance` y `super_admin`): el catálogo completo de las reglas con las que opera el producto, con el valor vigente a la fecha de negocio que devuelve `asOf`. `support` no entra: no necesita las reglas para atender a una persona.

Cada entrada trae `key` —**la misma clave que la variable de entorno**, para que la trazabilidad entre lo desplegado y lo configurado sea directa—, su `type`, su `unit`, y tres cosas que deciden qué se puede hacer con ella:

- **`group`**, qué alcanza un cambio. Es el eje del diseño y no una etiqueta informativa:
  - `frozen_on_accept`: el valor se copia al aceptar y se lee desde ahí, así que un cambio solo alcanza a quien acepte después. Son el precio del turno, la retención, el cashback del ahorro y el beneficio de referidos.
  - `read_at_runtime`: lo relee el motor en cada corrida. La mora ya se congela en la junta al empezar a aportar (COPAYNI-130), así que un cambio solo alcanza a juntas que arranquen después.
  - `entry_gate`: solo gobierna uniones y juntas nuevas. Nada en curso lo consulta.
- **`source`**, de dónde sale el valor: `version` si alguien publicó una versión, `environment` si viene del despliegue, y `unset` si está en el catálogo y nadie lo configuró. La distinción importa para quien audita: «lo decidió alguien aquí» y «viene del despliegue» no son lo mismo aunque el número sea idéntico. Con `version`, `version` trae `effectiveFrom`, `proposedBy`, `approvedBy`, `reason` y `publishedAt`.
- **`editable`**, si se puede proponer un cambio, con `note` explicando por qué no cuando es `false`. Hoy quedan cerrados el día de vencimiento, el plazo de aprobación de inicio y el plazo de firma, porque siguen releyéndose en ejecución y cambiarlos alcanzaría a lo que ya está en marcha; y la moneda oficial y la zona de negocio, que no se publican sino que se migran.

Fuera del catálogo, a propósito: OTP, passcode, base de datos, JWT, CORS, rate limits, observabilidad, pasarelas y secretos. No son reglas de negocio y abrirlos ampliaría la superficie de ataque sin ganar nada.

Mientras ningún parámetro tenga versión publicada, toda lectura devuelve el valor del entorno, que sigue siendo la fuente de verdad del arranque.

#### Dónde se lee cada valor (COPAYNI-133, paso 3)

Publicar una versión solo sirve si alguien la lee. Los grupos **A** (`frozen_on_accept`) y **B** (`read_at_runtime`) se resuelven ya por el puerto, las 20 claves: el precio del turno, la retención, el cashback, el beneficio de referidos, el día de cobro, el plazo de aprobación de inicio, el plazo de firma, la parte de las Admin Fees que va al fondo, la morosidad por cadencia y la versión de condiciones. Antes se construían al arrancar, así que un cambio aprobado no se notaba hasta el despliegue siguiente.

Del grupo **C** (`entry_gate`) quedan **4 de 37 claves** leyéndose del arranque, y ninguna de las cuatro es simple deuda pendiente:

| Clave                                    | Por qué sigue leyéndose al arrancar                                                                                                                                                                                                                                                                  |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEFAULT_CURRENCY`, `BUSINESS_TIME_ZONE` | `editable: false`. Cambiarlas reinterpreta importes guardados o mueve fechas ya calculadas: se migran, no se publican                                                                                                                                                                                |
| `CIRCLE_CADENCES_ENABLED`                | Solo queda en la línea de registro del arranque, que describe **lo desplegado**. Resolverla por vigencia ahí sería mentir en el log                                                                                                                                                                  |
| `JOIN_IDENTITY_CHECK`                    | **Requiere una decisión de producto antes de migrarla**: con `assume_verified` da por verificada la identidad y por declarado el ingreso, así que resolverla por vigencia permitiría apagar el KYC en caliente desde el back-office. Lo que corresponde discutir es si debería ser `editable: false` |

Las dos claves que añadió COPAYNI-153 —`ORIGINATE_MIN_PAID_INSTALLMENTS` y `ORIGINATE_MIN_COMPLETED_CIRCLES`— nacen resueltas por vigencia, así que suben el grupo de 32 a 34 claves sin tocar las 6 pendientes. La que añadió COPAYNI-155 —`CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS`— hace lo mismo y lo sube a 35, y la de COPAYNI-157 —`CIRCLE_ORIGINATION_MODE`— a 36. La de COPAYNI-156 —`CIRCLE_ORIGINATE_MAX_OPEN_PER_BASKET`— lo deja en 37, y la de COPAYNI-163 —`ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES`— en 38. Las tres de COPAYNI-168 —`TRUST_PRIVATE_FASTEST_MIN_COMPLETED_CIRCLES`, `TRUST_INCOME_CHECK` y `TRUST_PRIVATE_INCOME_CHECK`— lo dejan en 41, y la de COPAYNI-161 —`CIRCLE_INVITE_LINK_BASE_URL`— en 42. La última de COPAYNI-163 —`ORIGINATE_MAX_EXPULSIONS`, las expulsiones toleradas al abrir junta— lo deja en 43. Y la de COPAYNI-149 —`CIRCLE_MIN_JOIN_WINDOW_DAYS`, el suelo de la ventana para reunir gente— en 44. La segunda de COPAYNI-156 —`CIRCLE_ORIGINATE_OVERFLOW_FILL_BPS`, el llenado desde el que una junta abierta deja de contar para el tope— lo deja en 45.

**COPAYNI-167 bajó el recuento de 6 a 4**: `SUPPORTED_CURRENCIES` y `EXCHANGE_RATES` ya se resuelven por vigencia. Las construía un proveedor `@Global()` sincrónico, y un valor resuelto por vigencia es necesariamente una promesa; ahora las entrega `CURRENCIES_RESOLVER`, con el mismo patrón que el resto del catálogo, y el proveedor del arranque desapareció. Abrir una moneda o corregir un tipo de cambio se nota desde su vigencia, sin desplegar. `DEFAULT_CURRENCY` sigue contando porque es `editable: false` y se lee también fuera de ese paquete.

El recuento lo fija `test/unit/modules/parameters/read-points.spec.ts`, que falla si sube.

Dos consecuencias que conviene tener a la vista antes de publicar:

- **`editable: false` del día de cobro y los dos plazos** se justificaba porque «siguen releyéndose en ejecución». Técnicamente eso ya no es un impedimento: el día de cobro no reescribe ninguna cuota emitida y el plazo de firma queda en la fila del documento al abrirlo. Abrirlos es una decisión de producto, no un cambio técnico.
- **Las tres claves de mora** (`DELINQUENCY_GRACE_DAYS`, `LATE_FEE_BPS`, `EXPULSION_REFUND_PENALTY_BPS`) **ya no tienen requisito previo** (COPAYNI-165). El pagaré declaraba la morosidad vigente a quien tomaba una vacante de una junta **en curso**, mientras el motor le aplicaba la que esa junta congeló; mientras las dos coincidían el hueco era teórico, y publicar una de las tres lo habría hecho real. Ahora el documento declara **la que rige**: la junta lleva su política congelada en el agregado (`Circle.delinquencyUnder`), así que los dos caminos que abren un pagaré —la unión y su reintento idempotente— la leen del mismo sitio y dicen lo mismo.

### Proponer y decidir un cambio (COPAYNI-135, 136, 137 y 141)

Un cambio **nunca** lo publica una sola persona. `POST .../proposals` registra una propuesta sobre el mismo riel de `staff_approvals` que el fondo de garantía (COPAYNI-73), y solo al aprobarla se publica la versión. El listado filtra por acción, así que la pantalla del fondo no ve propuestas de parámetros ni al contrario.

Lo que se rechaza antes de registrar nada:

- **Un invariante incumplido** (COPAYNI-135), nombrando la regla y las claves en conflicto. Se evalúan **los mismos** invariantes que impiden arrancar con una configuración imposible —los rangos de `EnvironmentVariables`, `assertBusinessInvariants` y `SlotPricingRules`— en lugar de una copia que podría contradecirlos. Se evalúa el conjunto completo que quedaría vigente, no el valor aislado.
- **Una vigencia que no sea posterior a hoy**, para que quede ventana de revisión y de vuelta atrás.
- **Un motivo de menos de 10 caracteres**: queda en el registro de auditoría.
- **Una segunda propuesta** sobre un parámetro que ya tiene una pendiente.
- **Un parámetro no editable**, con el motivo por el que no lo es.

`POST .../preview` responde lo mismo sin registrar nada, para que el formulario muestre el impacto antes de enviar. El impacto se calcula distinto por grupo, y cuenta **lo que falta congelar** en lugar de prometer que no pasa nada:

| Grupo              | Qué cuenta                                                                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frozen_on_accept` | Membresías sin precio congelado, que son las únicas que se recotizarían. La columna es `NOT NULL` desde COPAYNI-131, así que es cero y lo garantiza la base |
| `read_at_runtime`  | Juntas que aportan y todavía no fijaron su política de mora. Las fija la primera corrida del motor (COPAYNI-130), así que tiende a cero                     |
| `entry_gate`       | Nada existente; para una lista, qué valores entran y qué valores salen de la oferta                                                                         |

### Quién puede qué (COPAYNI-141)

Hay **dos ejes y se exigen los dos**, porque responden preguntas distintas:

- **El dominio** dice de qué trata el parámetro, y decide **quién lo lleva**. El ejemplo que lo justifica: quien gestiona los planes de ahorro no debería poder cambiar el cargo por mora, y por retroactividad los dos serían del mismo grupo.
- **La retroactividad** dice a quién alcanza un cambio, y decide **quién puede aprobarlo**. Tener el dominio no basta para aprobar algo que alcanza a condiciones ya firmadas.

| Dominio       | Lo propone                             | Qué incluye                                                         |
| ------------- | -------------------------------------- | ------------------------------------------------------------------- |
| `risk`        | `finance`, `super_admin`               | mora, retención, fondo, confianza, límites de pay-in                |
| `pricing`     | `finance`, `super_admin`               | tramos de turno, fee, descuento, gastos de administración           |
| `commercial`  | `operations`, `finance`, `super_admin` | montos, duraciones, cadencias, planes de ahorro, referidos, monedas |
| `identity`    | `operations`, `super_admin`            | consentimiento, intentos de verificación, sesión de identidad       |
| `operational` | `operations`, `super_admin`            | plazos, día de vencimiento, versión de términos, zona de negocio    |

`operational` no estaba en el ticket y hubo que añadirlo: hay parámetros de negocio que no son ninguno de los cuatro, y meterlos en «catálogo comercial» habría dado permiso sobre la zona horaria del producto a quien gestiona la oferta.

Para **aprobar** hacen falta el dominio y, además: `super_admin` si el parámetro se congela al aceptar o lo relee el motor; `finance` o `super_admin` si es puerta de entrada.

**El mapeo de dominios a roles es provisional** hasta que el PO lo confirme, y la regla definitiva depende de BO6. Vive en una sola tabla del código para que corregirlo sea editarla.

El guardia de la ruta no puede imponer nada de esto porque depende del parámetro, así que la reja fina está en el caso de uso, donde además queda auditada. Y quien aprueba nunca puede ser quien propuso: eso lo impone la base.

En la lectura del catálogo, `editable` dice si **quien pregunta** puede proponer ese cambio, y `configurable` si el parámetro se puede cambiar en caliente **para cualquiera**. Son dos cosas distintas y la pantalla las explica por separado: «lo lleva riesgo» no es lo mismo que «no se cambia en caliente».

Si la publicación falla después de aprobar, la propuesta **vuelve a pendiente**: aprobada sin publicar sería una mentira en la auditoría.

**Al aprobar se vuelve a comprobar todo** (COPAYNI-137), porque entre proponer y aprobar pudo cambiar otra cosa:

- Si la **vigencia ya pasó** mientras la propuesta esperaba, se rechaza con `PARAMETER_EFFECTIVE_DATE_PASSED` y hay que proponerla de nuevo con fecha futura. No se publica con efecto retroactivo.
- Si el valor **dejó de cumplir un invariante** —bajar la gracia de la semanal es válido hasta que alguien deshabilita esa cadencia—, la aprobación se niega nombrando el invariante y **la propuesta sigue pendiente**: no se auto-rechaza, para que una persona decida si la cierra o la reescribe.

### Historial (COPAYNI-140)

`GET .../versions` da el historial de un parámetro. Lleva **lo que se publicó y lo que se rechazó**, porque la pregunta de una auditoría se responde igual de bien sabiendo qué se decidió _no_ cambiar.

Cada entrada trae su `kind` (`published` o `rejected`) y su `state`:

| `state`      |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `effective`  | rige hoy                                                                                                   |
| `superseded` | rigió y la reemplazó una posterior                                                                         |
| `scheduled`  | **todavía no entró**. Sin esta distinción el historial mostraría como vigente un valor con vigencia futura |
| `rejected`   | nunca llegó a regir; trae `rejectionReason`                                                                |

Se ordena por **cuándo se decidió**, no por vigencia: un rechazo no tiene vigencia que lo sitúe, y lo que se lee en una auditoría es la secuencia de decisiones. La vigencia de cada entrada va en su propio campo.

`asOf=YYYY-MM-DD` responde **qué valor regía un día concreto**, que es como llega la pregunta. Por omisión, hoy.

## Auditoría

Cada acción marcada con `@StaffAudited` queda en `staff_audit_log`, de solo inserción (un trigger rechaza `UPDATE`, `DELETE` y `TRUNCATE`):

- Actor (`actor_id` y `actor_email`), acción (p. ej. `circle.pause`), entidad e id, resultado (`succeeded` o `failed`), `trace_id` e IP.
- `details` guarda solo los campos declarados (p. ej. el motivo) y, si falló, el código de error. Nunca el cuerpo completo.
- Si la auditoría no se puede escribir, la respuesta no cambia (la acción ya ocurrió) y queda un error `staff.audit.write_failed` en el log para alertar.

La pausa también sigue registrándose en `circle_admin_events`, con el antes y el después.

### Por qué las lecturas de juntas se auditan (COPAYNI-164)

El personal **sí** ve las juntas privadas, y es lo correcto: operar una junta familiar exige verla, así que `GET /admin/v1/circles` y su detalle no filtran por visibilidad. Precisamente por eso las dos lecturas se auditan, igual que `user.search` y `user.view`: el back-office es el **único** camino legítimo a una junta privada ajena —por los de la app no se llega—, así que es el único donde hace falta saber quién miró y cuándo. El detalle trae además los miembros, enmascarados pero identificables, y quién ahorra con quién es justo lo que una junta privada mantiene fuera de la vista.

## Probar en local

```bash
# apps/backend/.env
STAFF_AUTH_PROVIDER=dev
CORS_ALLOWED_ORIGINS=http://localhost:8081,http://localhost:5173

curl -s -X POST localhost:3000/admin/v1/dev/sessions \
  -H 'content-type: application/json' \
  -d '{"email":"ops@ayni.local","roles":["operations"]}'
```
