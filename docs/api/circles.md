# Contrato de API: círculos (propuesta)

**Estado:** `GET /v1/circles/join-config` está **implementado en el backend** (COPAYNI-8; `apps/backend/src/modules/circles`), con los montos tomados de la configuración validada.

- La app mobile ya la consume:
  - `JoinConfigApiRepository` usa el backend real.
  - `InMemoryJoinConfigRepository` es el adaptador falso de dev (`EXPO_PUBLIC_CIRCLES_API=fake`).
- Requiere un access token del módulo auth (COPAYNI-19, 20 y 21; [auth.md](auth.md)).
- Los montos pasarán a la base de datos con el modelo de círculos (COPAYNI-24).

Usa el contrato común de respuestas descrito en [auth.md](auth.md). Requiere `Authorization: Bearer <accessToken>`.

## Modelo `Money`

```json
{ "amount": 300000, "currency": "PEN" }
```

- `amount`: entero en **unidades menores** (céntimos). 300000 = 3.000,00.
- `currency`: código ISO 4217. La app nunca asume la moneda.

## Monedas (pending-scope M1, M2 y M6)

- **Oficial:** PEN (`DEFAULT_CURRENCY`). Los montos de la configuración (`JOIN_PAYOUT_*`, `SAVING_PROGRAM_MAX`, límites) están en PEN.
- **Otras habilitadas:** `SUPPORTED_CURRENCIES` (p. ej. `PEN,USD`). Vacía, solo PEN. USD se habilita cuando Mercado Pago confirme que cobra en USD en Perú (T3).
- **Tipo de cambio fijo:** `EXCHANGE_RATES` (p. ej. `USD:3.75` = 1 USD vale S/ 3,75), que actualiza el equipo. Cada moneda habilitada necesita el suyo: sin él la API no arranca.
- **Montos equivalentes:** el rango de payout en USD se deriva del de PEN. El salto se redondea a 1, 2 o 5 × 10ⁿ dólares, el mínimo sube al salto siguiente y el máximo baja al anterior. Con 3,75: de USD 800 a 32.000 en saltos de 100. El máximo de ahorro se convierte hacia abajo, en dólares enteros.
- **Un Game'ya, una moneda:** cada círculo guarda la suya; sus cuotas, su pozo y su parte del fondo de garantía van en ella. `slots` solo ofrece círculos de la moneda pedida.
- **Límites:** el límite mensual de pay-in y el del método de cobro siguen en PEN; para un Game'ya en USD se convierten hacia abajo con el tipo de cambio fijo.
- **Deuda por impago en varias monedas:** `MEMBER_BLOCKED` informa el total en PEN, convertido hacia arriba.
- **Supuestos de esta iteración:** el saldo de referidos solo se descuenta de cuotas en PEN; el programa de ahorro y la tarjeta prepago siguen en PEN.

## Cadencias y capacidad del cliente (COPAYNI-100, 115 y 121)

Una junta puede ser **mensual**, **quincenal** o **semanal**. El turno es un ordinal (1..N), no un mes: en una junta semanal de 4 turnos los cuatro caen en el mismo mes, así que el mes identifica el turno solo en cadencia mensual.

**`X-Ayni-Cadences` (cabecera, opcional).** El cliente declara las cadencias que **sabe mostrar**, separadas por comas: `monthly`, `biweekly`, `weekly`.

- **Sin la cabecera, el servidor asume `monthly` únicamente.** Es lo que hace la app ya publicada, que interpreta `months`, `startsOn` y `payoutPeriod` como meses: si recibiera una junta semanal, mostraría cifras y fechas equivocadas sobre dinero real.
- `GET /v1/circles/recommended` y `GET /v1/circles/slots` solo devuelven juntas de las cadencias declaradas.
- Alcanzar una junta de otra cadencia por su `circleId`, en `slots` o en `join`, responde **400** `VALIDATION_ERROR` con `details: { cadence: "not_supported_by_client" }`. No hay respuesta degradada.
- Una cadencia desconocida en la cabecera responde **400** `VALIDATION_ERROR` con `details: { "x-ayni-cadences": "invalid" }`, en lugar de ignorarse.

**Qué cadencias existen en el servidor** lo decide `CIRCLE_CADENCES_ENABLED`, con `monthly` como único valor por defecto y obligatorio. Pedir una no habilitada responde **400** `VALIDATION_ERROR` con `details: { cadence: "not_enabled" }`. Son dos puertas distintas: una cadencia puede estar habilitada en el servidor y aun así no enviarse a una app que no la declara.

Mientras el valor por defecto siga siendo `monthly`, el contrato es idéntico al anterior a las cadencias.

## `GET /v1/circles/join-config`

Montos permitidos para unirse a un Game'ya o al programa de ahorro.

- `?currency=` (opcional): una de `currencies`. Sin ella, la moneda oficial. Una moneda no habilitada responde **400** `VALIDATION_ERROR` con `details: { currency: "not_supported" }`.

**200**:

```json
{
  "payout": {
    "min": { "amount": 300000, "currency": "PEN" },
    "max": { "amount": 12000000, "currency": "PEN" },
    "step": { "amount": 50000, "currency": "PEN" }
  },
  "userPayoutLimit": { "amount": 2000000, "currency": "PEN" },
  "savingProgramMax": { "amount": 100000000, "currency": "PEN" },
  "currencies": [
    { "code": "PEN", "official": true, "rateToOfficial": "1" },
    { "code": "USD", "official": false, "rateToOfficial": "3.75" }
  ],
  "cadences": [
    { "id": "monthly", "unit": "Mes", "turnDays": 30, "default": true }
  ],
  "termsVersion": "2026-11",
  "originationMode": "immediate"
}
```

| Campo              | Notas                                                                                                                                                                                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `payout`           | Rango general del slider de Payout Amount. Los saltos se cuentan desde `min`; los tres montos en la misma moneda.                                                                                                                                                                                                                 |
| `userPayoutLimit`  | Payout máximo según el límite mensual del usuario (R5), o `null` si no lo restringe.                                                                                                                                                                                                                                              |
| `savingProgramMax` | Máximo del programa de ahorro, para la descripción de "Elige un servicio".                                                                                                                                                                                                                                                        |
| `currencies`       | Monedas habilitadas; la oficial va primero. `rateToOfficial`: unidades de PEN por unidad de esa moneda.                                                                                                                                                                                                                           |
| `cadences`         | Frecuencias que se pueden elegir (COPAYNI-116): las habilitadas en el servidor **y** declaradas en `x-ayni-cadences`. Cada una con su `unit` y los días de su turno.                                                                                                                                                              |
| `termsVersion`     | Versión vigente de los términos del círculo (`CIRCLE_TERMS_VERSION`). La app la envía al unirse (COPAYNI-86).                                                                                                                                                                                                                     |
| `originationMode`  | Cómo nace una junta nueva (COPAYNI-157): `immediate` la abre al instante; `queue` hace que se espere en la cola de la cesta. Decide **qué botón dibuja la app** antes de pulsarlo; sin esto, el único modo de enterarse sería intentar abrir una junta y recibir un conflicto cuando la persona ya eligió pozo, duración y turno. |

Comportamiento de la app:

- Si `userPayoutLimit` es menor que `payout.max`, el slider se corta en ese monto (ajustado al salto) y se explica cómo aumentarlo.
- Si es menor que `payout.min`, no se ofrece el slider: el usuario aún no puede unirse.
- Una respuesta que no cumple el esquema se rechaza (`INVALID_RESPONSE`).
- Con **una sola** cadencia en `cadences`, la app no muestra el paso de frecuencia: el flujo es el mensual de siempre. Es lo que recibe la app publicada, que no envía la cabecera.
- Con más de una moneda, Payout Amount muestra arriba las pestañas de moneda (el estilo de "Choose turn", Figma 55:9444) y, en una moneda que no es la oficial, el tipo de cambio fijo. `installment-options`, `slots` y `join` reciben la moneda elegida (`currency`).

## `GET /v1/circles/origination`

Si la persona puede abrir una junta y qué le falta para poder hacerlo (COPAYNI-154). Se pregunta **al abrir el flujo de crear**, no al confirmarlo.

**200**:

```json
{
  "public": {
    "allowed": false,
    "notAllowedReason": "completed_circle_required",
    "required": 1,
    "current": 0
  },
  "private": {
    "allowed": true,
    "notAllowedReason": null,
    "required": null,
    "current": null
  }
}
```

| Campo              | Notas                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public`           | Abrir una junta que entra en el emparejamiento automático y en las recomendadas.                                                                                                            |
| `private`          | Abrir una junta a la que solo se entra por invitación (COPAYNI-161).                                                                                                                        |
| `allowed`          | `true` si hoy se puede abrir esa clase de junta.                                                                                                                                            |
| `notAllowedReason` | El primer requisito que no se cumple, o `null`: `clean_record_required`, `payment_history_required` o `completed_circle_required` ([el permiso](#quién-puede-abrir-una-junta-copayni-153)). |
| `required`         | El umbral que pide la regla, en la unidad del motivo —cuotas, juntas terminadas o expulsiones toleradas—; `null` cuando no falta nada.                                                      |
| `current`          | Lo que la persona tiene hoy, en la misma unidad; `null` cuando no falta nada.                                                                                                               |

Por qué existe:

- **Las dos visibilidades siempre, en una sola respuesta.** El caso que esta épica existe para habilitar es el de quien puede abrir una privada y todavía no una pública, y con una respuesta por visibilidad la app tendría que preguntar dos veces por el mismo historial.
- **Las cifras son las mismas que las del rechazo.** `notAllowedReason`, `required` y `current` salen del mismo cálculo que los `details` del **422** `ORIGINATE_NOT_ALLOWED` de `POST /v1/circles/join`, así que la pantalla que dice «te faltan 2 cuotas» no puede discrepar del confirmar. Es el mismo patrón que `SLOT_NOT_ALLOWED` estableció para los turnos (COPAYNI-60), con los mismos nombres de campo.
- **Aparte de `join-config`.** El perfil son tres lecturas del historial de la persona —cuotas, juntas terminadas y expulsiones— y `join-config` lo abre también quien solo va a unirse a una junta que ya existe.

Limitaciones conocidas:

- **No incluye la mora activa.** Una deuda abierta cierra las dos visibilidades antes que este permiso (**409** `MEMBER_BLOCKED` al confirmar, con su importe y su camino de pago), y esta respuesta no la consulta: quien deba dinero puede recibir `allowed: true` aquí y el conflicto al confirmar. Unificar las dos puertas en una sola respuesta está pendiente de decidir con el PO.
- **La app todavía no pide juntas privadas.** `private` se responde ya porque el permiso existe, pero ningún cuerpo de petición expone la visibilidad al crear (COPAYNI-161).

## `GET /v1/circles/installment-options?payoutAmount=<entero>`

Cuotas y duraciones posibles para el payout elegido (Monthly Pay-in, COPAYNI-29). Implementado en el backend (COPAYNI-24).

- `payoutAmount`: en unidades menores. Tiene que estar en el rango de `join-config`, caer en un salto del slider y no superar `userPayoutLimit`.
- `currency` (opcional): la moneda del Game'ya; sin ella, la oficial. Lo mismo vale para `slots` (query) y `join` (cuerpo).
- Las duraciones salen de la configuración, de una de estas dos formas (COPAYNI-125):
  - `CIRCLE_DURATION_OPTIONS`: la lista cerrada. Es lo que hay hoy (6, 10 y 12, como en el Figma).
  - `CIRCLE_TURNS_MIN` y `CIRCLE_TURNS_MAX`: el rango de turnos, ambos extremos incluidos. Con los dos puestos, el rango manda. Van juntos y la API no arranca con uno solo: ningún rango reproduce exactamente `6,10,12`, así que activarlo cambia lo que se ofrece y es una decisión de negocio, no un despliegue de código.
- El máximo admitido son **12 turnos** en las tres cadencias (COPAYNI-101, decisión del PO del 27/11/2026): es el máximo que ya se ofrecía en mensual, no cambia el número de integrantes por junta y acota la semanal a 84 días. `CIRCLE_TURNS_MAX` no admite más.
- Solo se ofrecen las duraciones que dan cuotas exactas en céntimos: con el rango completo de 2 a 12, S/ 12.000 ofrece 8 duraciones de las 11 configuradas, y S/ 30.000 también 8.
- `cadence` (opcional, COPAYNI-116): la frecuencia de los turnos (`monthly`, `biweekly`, `weekly`). La mensual si falta. Tiene que estar habilitada en el servidor (`CIRCLE_CADENCES_ENABLED`) y declarada por el cliente en `x-ayni-cadences`; si no, responde `VALIDATION_ERROR` con `cadence: not_enabled` o `cadence: not_supported_by_client`.
- `x-ayni-cadences` (opcional, COPAYNI-115): las cadencias que la app sabe mostrar.

**200**:

```json
{
  "payout": { "amount": 3000000, "currency": "PEN" },
  "cadence": "monthly",
  "options": [
    {
      "turns": 6,
      "months": 6,
      "installment": { "amount": 500000, "currency": "PEN" },
      "cadence": "monthly",
      "unit": "Mes",
      "approximateDays": 180
    },
    {
      "turns": 10,
      "months": 10,
      "installment": { "amount": 300000, "currency": "PEN" },
      "cadence": "monthly",
      "unit": "Mes",
      "approximateDays": 300
    },
    {
      "turns": 12,
      "months": 12,
      "installment": { "amount": 250000, "currency": "PEN" },
      "cadence": "monthly",
      "unit": "Mes",
      "approximateDays": 360
    }
  ],
  "alternatives": []
}
```

- `installment` es la **cuota base** (payout / turnos). La del slot elegido varía con su fee, su descuento y las Admin Fees: es el aviso de la pantalla.
- `turns` es el número de turnos, que son los puestos y las cuotas. `months` es su alias y vale lo mismo: lo lee la app publicada y se mantiene (COPAYNI-122).
- `unit` y `approximateDays` son la duración derivada de la cadencia: 12 turnos son 12 meses («Mes», ~360 días) en mensual y 12 semanas («Semana», 84 días) en semanal. La cuota es la misma; lo que cambia es cuánto dura la junta.
- `options` va de menor a mayor duración.
- `alternatives`: con `options` vacío, los montos ofrecibles más cercanos —el anterior y el siguiente del slider que sí existen— con las duraciones de cada uno. Un monto válido del slider sin ninguna duración exacta no se responde con una lista vacía a secas: el usuario no tiene por qué deducir que el problema es la divisibilidad. Con `options` no vacío llega vacío, y queda vacío también si ningún monto del rango admite ninguna duración.
- **Propuesto (R5, no implementado en el backend):** `withinMonthlyLimit` (boolean, opcional) en cada opción. Con `false`, la cuota supera el límite mensual de pay-in del usuario y la app la muestra deshabilitada con el motivo (COPAYNI-29). Si falta, la app no restringe la opción.

| Error                | HTTP | Cuándo                                                          |
| -------------------- | ---- | --------------------------------------------------------------- |
| `VALIDATION_ERROR`   | 400  | Falta `payoutAmount`, no es un entero o hay parámetros de más.  |
| `PAYOUT_NOT_ALLOWED` | 422  | Fuera del rango, fuera del salto o sobre el límite del usuario. |

## `GET /v1/circles/slots?payoutAmount=<entero>&months=<entero>[&circleId=<uuid>][&cadence=<id>][&visibility=<id>]`

**Estado:** implementado en el backend (COPAYNI-30), con una **regla provisional** para elegir el círculo (R2). La app la consume con `CircleQuoteApiRepository` y, en dev, con el adaptador falso.

Slots del círculo que se le ofrece al usuario con ese payout y esa duración, ocupados incluidos, con el precio que calcula `SlotPricing` (COPAYNI-24).

- `payoutAmount` y `months` tienen que ser una combinación de `installment-options`.
- `cadence` (opcional, COPAYNI-116): la frecuencia pedida, con las mismas dos puertas que en `installment-options`. Con `circleId` manda la cadencia del círculo, y lo que se comprueba es que el cliente la declare.
- La respuesta añade `turns`, `cadence`, `unit`, `endsOn`, `endsOnDate` y `durationDays`: la duración se muestra en la unidad de la cadencia y con la **fecha real de fin**, no como un número de meses, que fuera de la mensual no cuadra. 4 turnos semanales son 28 días; 4 quincenales, 56. `months` sigue siendo el alias de `turns`.
- `baseInstallment` (COPAYNI-162): la cuota base de la junta, pozo ÷ turnos, la misma que ofrece `installment-options` para esa duración. Añadido para quien abre una invitación, que **no pidió ninguna duración**: recibe una junta hecha y no tiene de dónde sacar la cuota. La real depende del turno que se elija, con su fee o su descuento.
- `circleId` (opcional, COPAYNI-59): los slots de ese círculo, el de un recomendado de Home, en vez del que asigna la regla de abajo. Tiene que tener ese payout y esa duración, y el usuario no puede ser miembro. Si el círculo está en curso, solo sus [vacantes abiertas](#reemplazo-del-turno-copayni-59) tienen `available: true`, con el precio de la puesta al día.
- `visibility` (opcional, COPAYNI-161): para qué clase de junta se piden los turnos. La pública si falta. Con `private` pasan dos cosas, y ninguna se ve en la respuesta porque la visibilidad no viaja: **no se empareja ninguna junta existente** —se cotiza una nueva, con `circleId: null` y `match: "new"`—, y la regla de confianza se resuelve con el perfil privado ([COPAYNI-168](#la-regla-se-relaja-dentro-de-una-junta-privada-copayni-168)), así que `restriction` es la que esa persona tendrá cuando se una. Sin el parámetro, quien elige «solo con gente que yo invite» vería los turnos de la junta de unos desconocidos que casualmente tenía su mismo pozo —y, si estuviera en curso, una vacante con su puesta al día—, y los turnos intermedios le pedirían el comprobante de ingresos que la decisión le perdona. Junto a `circleId` no tiene sentido y se ignora: esa junta ya existe y la visibilidad es la suya.
- **Una junta privada solo la alcanza quien ya está dentro** (COPAYNI-164). Nombrar el `circleId` de una privada siendo ajeno responde `CIRCLE_NOT_FOUND`, **idéntico** al de un identificador que no existe: distinguir «no existe» de «no es tuya» ya confirmaría que esa junta existe, y con ella sus condiciones, sus turnos libres y sus precios. La puerta corta antes de comprobar las condiciones, así que tampoco se filtra por la vía de un `terms_mismatch`.

### Elegir la frecuencia y el número de turnos (COPAYNI-116)

El flujo de unión pedía monto, duración en meses de una lista cerrada y turno de cobro. Con cadencias:

1. **Frecuencia.** La app ofrece solo las cadencias que declara soportar y que el servidor habilita. Sin la cabecera, el paso no existe y el flujo es el mensual de siempre.
2. **Monto.** Igual que hoy, del slider de `join-config`.
3. **Número de turnos.** De `installment-options`, que devuelve **solo las combinaciones que existen** para ese monto (COPAYNI-125), cada una con su cuota, su unidad y los días que dura. Un campo libre produciría rechazos que la persona no sabría interpretar.
4. **Turno de cobro.** De `slots`, que ahora trae las fechas reales de la junta y la retención de cada turno.
5. **Confirmar.** `POST /v1/circles/join` acepta `cadence` en el cuerpo, la misma que se pidió en `slots`, y responde con `turns`, `cadence`, `startsOnDate` y `endsOnDate` de la junta creada.

Si la persona cambia la frecuencia o el monto después de elegir turnos, las opciones dependientes se recalculan: `installment-options` y `slots` se vuelven a pedir con los valores nuevos.

**Estado de COPAYNI-119:** el contrato y el pagaré ya distinguen la cadencia y llevan las fechas reales de cada vencimiento, y las tres cadencias están registradas en [`template-approvals.ts`](../../apps/backend/src/modules/agreements/domain/template-approvals.ts), así que habilitar una no mensual **sí es posible**. Lo que sigue pendiente es el visto bueno de Legal: las tres filas están con `basis: 'provisional-po'`, no con `'legal'` ([registro](../legal/plantillas-aprobadas.md)). Sin ninguna aprobación registrada para una cadencia, la API no arranca con ella habilitada.

### Qué círculo se ofrece (regla provisional, pending-scope R2)

Se configura con `CIRCLE_ASSIGNMENT_STRATEGY`:

| Estrategia              | Círculo ofrecido                                                                                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fill_oldest` (defecto) | El círculo abierto **más cercano** en payout, con la misma moneda, duración y cadencia, que **todavía no empezó**, que **no está lleno** y donde el usuario **no es miembro**. Si no hay, uno nuevo. |
| `always_new`            | Siempre uno nuevo.                                                                                                                                                                                   |

Por qué es coherente con el dominio:

- **Completar antes de abrir:** un círculo empieza a pagar cuando tiene a sus miembros. Llenar primero el más antiguo hace que arranque antes, en lugar de repartir a los usuarios entre muchos círculos a medio llenar.
- **Solo círculos que no empezaron:** el slot 1 cobra el primer mes; en un círculo ya iniciado ese cobro pasó y el cronograma no cuadra.
- **Uno por usuario:** el agregado `Circle` ya impide que un usuario tenga dos slots en el mismo círculo, así que no se le ofrece uno donde ya está.
- **Círculo nuevo:** empieza `CIRCLE_START_OFFSET_MONTHS` meses después del mes actual (1 por defecto). El mes actual se calcula en `BUSINESS_TIME_ZONE` (America/Lima por defecto). El círculo se crea al unirse el primer miembro (COPAYNI-31), no al consultar.

#### La ventana para reunir gente (COPAYNI-149)

Una junta admite miembros mientras su arranque sea **posterior a hoy**. Como el arranque se cuenta en pasos desde hoy, la ventana depende del día en que entró la primera persona, y en cadencia mensual eso era un defecto medible: una junta creada el 2 de noviembre arranca el 1 de diciembre y admite gente 28 días; una creada el 30 de noviembre arranca **el 1 de diciembre igual**, y deja de admitir a medianoche. Medido en el entorno local, la junta `760d3ebb` estuvo unible 19 minutos y quedó con 1 de 4 miembros. Quien la abrió la ve en «mis juntas» esperando a gente que ya no puede entrar.

| Parámetro                     | Valor | Qué significa                                                                                                                                                       |
| ----------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CIRCLE_MIN_JOIN_WINDOW_DAYS` | 0     | Días mínimos que la junta admite miembros. Si el arranque que toca no los alcanza, se desplaza **un paso más de su cadencia** hasta alcanzarlo. `0` lo deja apagado |

Detalles de la cuenta:

- **La ventana se mide en días de calendario, no en pasos de la cadencia.** Lo que hace falta es tiempo real para que seis o diez personas encuentren la junta y entren, y eso no cambia porque luego vayan a pagar cada semana o cada mes. Lo que sí se expresa en la unidad de la cadencia es el **desplazamiento**: una semanal que no alcanza el suelo se va una semana más, no un mes, porque esperar un mes para empezar una junta de cuatro semanas es esperar más que lo que la junta dura.
- **Cuenta el día de hoy**, igual que el filtro que decide si la junta se ofrece (`starts_on > hoy`): la junta que arranca mañana es unible hoy y solo hoy, o sea un día. Si la cuenta de aquí y la de la consulta no coincidieran, el suelo garantizado no sería el que se aplica.
- **La invariante del día 1 no se toca** (COPAYNI-108): una mensual desplazada sigue arrancando el día 1 de algún mes, nunca a mitad.
- **Es de puerta de entrada** ([admin.md](admin.md)): solo decide cuándo arranca una junta que todavía no existe. Subirlo no mueve el arranque de ninguna junta ya creada, porque su `starts_on` está escrito en la fila.
- **Nace apagado**, así que hoy no cambia ninguna fecha. **El valor es decisión de negocio** y está pedido en [COPAYNI-149](https://copayni.atlassian.net/browse/COPAYNI-149): el mecanismo no puede elegir entre «una semana» y «tres días» sin saber cuánto tarda de verdad en llenarse una junta.

#### Dirigir a la junta más cercana (COPAYNI-155)

Hasta COPAYNI-155, «el más cercano» quería decir «el del payout exacto». El emparejamiento exigía pozo, moneda, turnos y cadencia idénticos, así que cada combinación era una cola que no se ayudaba con las demás: con el catálogo de dev —montos de 300.000 a 600.000 con salto de 50.000 y duraciones 4, 6, 8, 10, 12— solo 27 pares cumplen la cuota exacta, y por las 3 cadencias habilitadas en prd salen **81 cestas**. Con cien usuarios eso da algo más de una persona por cesta cuando una junta necesita de 4 a 12 integrantes, y el síntoma no es un error: es «mi junta nunca se llena».

`CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS` abre una franja alrededor del pozo pedido para que las cestas vecinas dejen de ser colas aisladas.

| Dimensión | ¿Se estira? | Por qué                                                                                                                     |
| --------- | ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| Pozo      | Sí          | Es donde el catálogo se fragmenta más, y lo que cambia es cuánto se recibe, no cada cuánto se paga                          |
| Turnos    | No          | Es la duración que el usuario eligió y el número de cuotas que va a pagar                                                   |
| Cadencia  | No          | Por la razón de COPAYNI-114: quien pidió una junta mensual no puede acabar en una semanal pagando cuatro veces más a menudo |
| Moneda    | No          | Dos pozos en monedas distintas no son comparables                                                                           |

El orden es **cercanía primero y antigüedad después**: entre dos juntas dentro de la franja gana la de pozo más parecido al pedido, y entre dos igual de parecidas gana la más antigua, que es la que antes arranca. Una junta con el pozo exacto siempre gana a una cercana, aunque sea más nueva.

La respuesta lo declara, y es obligatorio mostrarlo antes de confirmar:

| Campo             | Valor                                                                                                             |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- |
| `match`           | `exact` coincide con lo pedido, `nearby` tiene otro pozo dentro de la franja, `new` es la junta que no existe aún |
| `requestedPayout` | El pozo pedido cuando `match` es `nearby`; `null` cuando coincide con el ofrecido                                 |

`payout`, `slots` y las fechas son siempre los de la **junta ofrecida**, no los pedidos. Con `match: "nearby"` la pantalla tiene que decir que el monto no es el que se pidió —«pediste S/3.000, esta junta es de S/2.800»— antes de que el usuario confirme; `POST /v1/circles/join` se llama con los términos de la junta ofrecida, no con los de la petición original.

Alcanzar una junta por su `circleId` **no** estira nada: esa ruta sigue exigiendo que el pozo y la duración sean los de esa junta, y responde `match: "exact"`.

Detalles del margen:

- Es **relativo al monto pedido**, así que no alcanza lo mismo en todo el rango: con el salto de 50.000, llegar al monto contiguo cuesta 1667 bps desde 300.000 y 834 desde 600.000. El tope admitido son 2000 bps, que cubre el rango entero.
- Nace en **0**, que reproduce el emparejamiento exacto anterior. Desplegar COPAYNI-155 no mueve a nadie de cesta: lo enciende el PO cuando decida cuánto está dispuesto a mover el pozo.
- Es `entry_gate`: se consulta al **elegir** la junta, antes de que exista una membresía. Publicar un margen nuevo no mueve a nadie que ya se unió.

**Pendiente de confirmar con el PO:** que la franja sea **simétrica**. Hacia abajo el usuario recibe menos de lo que pidió; hacia arriba paga una cuota mayor que la que tenía en mente. No se recortó a una sola dirección porque la oferta dice a qué junta dirige y el usuario confirma sobre esos términos, y recortarla reduciría a la mitad las cestas que se unen. Si el PO prefiere que nunca se ofrezca una cuota mayor que la pedida, el cambio es acotar la franja por arriba en `payoutWindow`.

Queda abierto en R2: si los círculos los arma un administrador y el tamaño máximo. Si no se llenan antes de su fecha de inicio, el PO decidió reducir el pozo y los integrantes con la aprobación de los miembros (ver [Ciclo mensual](#ciclo-mensual-copayni-56)).

**200**:

```json
{
  "circleId": null,
  "match": "new",
  "requestedPayout": null,
  "startsOn": "2026-11",
  "startsOnDate": "2026-11-01",
  "payout": { "amount": 3000000, "currency": "PEN" },
  "months": 10,
  "slots": [
    {
      "position": 1,
      "payoutPeriod": "2026-11",
      "type": "fastest_payout",
      "fee": { "amount": 300000, "currency": "PEN" },
      "discount": { "amount": 0, "currency": "PEN" },
      "catchUp": { "amount": 0, "currency": "PEN" },
      "retention": { "amount": 600000, "currency": "PEN" },
      "available": false,
      "allowed": false,
      "notAllowedReason": "trust_required"
    }
  ]
}
```

| Campo              | Notas                                                                           |
| ------------------ | ------------------------------------------------------------------------------- |
| `circleId`         | Círculo ofrecido; `null` si es uno nuevo. Se envía igual a `POST /join`.        |
| `match`            | `exact`, `nearby` o `new` (COPAYNI-155). Con `nearby`, el pozo no es el pedido. |
| `requestedPayout`  | Pozo pedido cuando `match` es `nearby`; `null` si coincide con el ofrecido.     |
| `startsOn`         | Mes de inicio del círculo (`YYYY-MM`). En cadencia mensual, su día 1.           |
| `startsOnDate`     | Fecha real del primer turno (`YYYY-MM-DD`); la que manda fuera de lo mensual.   |
| `position`         | 1 = cobra el primer mes. Un slot por mes del círculo.                           |
| `payoutPeriod`     | Mes de cobro en formato `YYYY-MM`.                                              |
| `type`             | `fastest_payout`, `lowest_fees` o `highest_return` (`SLOT_TYPES` del dominio).  |
| `fee`              | Fee por cobrar antes; cero salvo en `fastest_payout`.                           |
| `discount`         | Descuento en los pay-ins por cobrar al final; cero salvo en `highest_return`.   |
| `catchUp`          | Puesta al día incluida en las cuotas al tomar una vacante; cero si no.          |
| `retention`        | Parte del payout que se retiene y paga sus últimas cuotas (COPAYNI-60).         |
| `allowed`          | `false` si la regla de confianza no le permite ese tipo de turno.               |
| `notAllowedReason` | `trust_required`, `identity_required`, `income_required` o `null`.              |
| `available`        | `false` si otro miembro ya ocupa el slot. La app lo muestra deshabilitado.      |

Comportamiento de la app:

- Agrupa los slots por tipo, en el orden de `SLOT_TYPES`.
- Antes de continuar, vuelve a pedir la lista y comprueba que el slot elegido siga libre. Si se ocupó, avisa, refresca la lista y quita la selección.
- Esa comprobación no reserva el slot: la reserva atómica es la unión al círculo (COPAYNI-31), con la unicidad por (círculo, slot) del repositorio.

Errores: los mismos que `installment-options`, más `VALIDATION_ERROR` si `months` no es una duración ofrecida para ese payout. Con `circleId`: `VALIDATION_ERROR` (`circleId: terms_mismatch`), `CIRCLE_NOT_FOUND`, `ALREADY_MEMBER` y `CIRCLE_ALREADY_STARTED` (empezó y no está en curso).

## `GET /v1/circles/alternatives?payoutAmount=<entero>&months=<entero>[&currency=<ISO>][&cadence=<id>]`

Juntas abiertas **del mismo monto en otra duración**, para quien pidió una combinación que todavía no existe (COPAYNI-155).

Se pide cuando `slots` respondió `match: "new"`, es decir cuando no había ninguna junta con lo pedido y el flujo iba a abrir una nueva. Dirigir a quien pide condiciones inexistentes hacia una junta que ya está a medio llenar es lo que hace que las juntas arranquen: con 81 cestas y cien usuarios, limitar cuántas juntas se abren no junta gente, y el tope por cesta (COPAYNI-156) solo evita que una persona fragmente la suya mientras tanto.

Va en su propio endpoint y no dentro de `slots` a propósito: los turnos se piden en cada paso del flujo y son baratos, mientras que esto lee páginas de juntas y el compromiso mensual de la persona. Pedirlo siempre encarecería el camino de quien sí encontró su junta, que es la mayoría.

Qué cuenta como alternativa:

| Dimensión | ¿Se mueve? | Por qué                                                                                                                                                |
| --------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Duración  | Sí         | Es lo único que esta oferta cambia, y lo que la persona acepta viendo la cuota nueva                                                                   |
| Pozo      | No         | Estirar el monto es el margen de emparejamiento, que se decide aparte; mover los dos a la vez daría ofertas que nadie puede explicar                   |
| Cadencia  | No         | El criterio es «otra duración», y los textos de la app hablan en meses: ofrecer una semanal la describiría mal (riesgo de copy abierto en COPAYNI-128) |
| Moneda    | No         | Dos pozos en monedas distintas no son comparables                                                                                                      |

Y qué se descarta además:

- **La duración que se pidió.** No es una alternativa: es la junta que el emparejamiento ya habría encontrado.
- **Las duraciones que su `JoinConfig` no ofrece**, aunque exista la junta. No se le puede proponer algo que no podría elegir.
- **Las juntas cuya cuota base pasa su límite mensual de pay-in** (COPAYNI-110), contando lo que ya paga en sus otras juntas. Ofrecerla y rechazarla después con `MONTHLY_LIMIT_EXCEEDED` es peor que no ofrecerla. Se mide con la cuota base, que es la que la tarjeta muestra; el fee o el descuento del turno concreto se siguen comprobando al confirmar.

El orden es **por integrantes que faltan, de menos a más**, y entre iguales la más antigua primero, que es la que antes arranca. Se ordenan **todas** las candidatas encontradas y se recorta después, nunca al revés: recortar al llenar el cupo daría las primeras por antigüedad y no aquellas a las que menos les falta. Se devuelven como mucho **5**.

Una lista vacía significa que no hay ninguna junta abierta de ese monto en otra duración, y entonces el flujo sigue como hasta ahora: abrir una nueva si el perfil lo permite (COPAYNI-153) o esperar en la cola (COPAYNI-157).

**200**:

```json
{
  "success": true,
  "data": {
    "alternatives": [
      {
        "circleId": "9c0b2e38-5f6a-4f2f-8f1f-2c9d1f6a7b11",
        "payout": { "amount": 5400000, "currency": "PEN" },
        "months": 12,
        "turns": 12,
        "baseInstallment": { "amount": 450000, "currency": "PEN" },
        "cadence": "monthly",
        "unit": "Mes",
        "startsOn": "2027-01",
        "startsOnDate": "2027-01-01",
        "missingMembers": 2
      }
    ]
  },
  "traceId": "..."
}
```

`baseInstallment` es la cuota de **esa** junta (pozo ÷ sus turnos), no la de la duración pedida: cambiar de duración cambia la cuota, y mostrar la original sería ofrecer algo distinto de lo que se va a pagar. Aceptar una alternativa es `POST /v1/circles/join` con su `circleId` y los términos de esa junta; no se crea ninguna.

**Errores**: `VALIDATION_ERROR` (400) si falta `payoutAmount` o `months`, o la moneda no está habilitada; `PAYOUT_NOT_ALLOWED` (422) si el pozo está fuera del rango o del salto; `UNAUTHORIZED` (401) sin token.

**Pendiente de diseño:** la pantalla de alternativas. No hay referencia de Figma, y el copy actual habla en meses, así que la tarjeta de una alternativa tiene que usar `unit` y no un texto fijo.

## `POST /v1/circles/join`

**Estado:** implementado en el backend (COPAYNI-31), con **reglas de elegibilidad provisionales y configurables**: el KYC (COPAYNI-47) y el límite mensual (R5) todavía no existen. La confirmación sigue el diseño D2 aprobado, con la aceptación de los términos (COPAYNI-86).

Confirma la unión al círculo que ofreció `slots` y reserva el slot de forma **atómica e idempotente**.

Cabeceras:

- `Authorization: Bearer <accessToken>`.
- `Idempotency-Key`: de 16 a 255 caracteres `[A-Za-z0-9_-]`. La app genera una (un UUID) por borrador y la repite en cada reintento.

```json
{
  "circleId": null,
  "intent": "originate",
  "payoutAmount": 3000000,
  "months": 10,
  "position": 3,
  "termsVersion": "2026-11"
}
```

| Campo                     | Notas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `circleId`                | El `circleId` de `slots`. `null` abre el círculo nuevo que ofreció `slots`, con el mismo mes de inicio.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `intent`                  | Opcional (COPAYNI-152). `"join"` se une al `circleId` indicado y **nunca** crea una junta: sin `circleId` responde `VALIDATION_ERROR` con `details: { circleId: "required_to_join" }`. `"originate"` abre una junta nueva y registra quién la originó; con `circleId` responde `VALIDATION_ERROR` con `details: { circleId: "not_allowed_when_originating" }`, y **exige el perfil habilitado** (COPAYNI-153, `ORIGINATE_NOT_ALLOWED`) y sitio en la cesta (COPAYNI-156, `OPEN_CIRCLE_LIMIT_REACHED`). **Si falta**, un `circleId` nulo abre la junta como hasta ahora y no se atribuye a nadie: es el camino de compatibilidad con los clientes publicados, se registra con la traza `circle.originated_without_intent` y se retirará cuando no quede ninguno sin declararla. |
| `payoutAmount` / `months` | La combinación de `installment-options`. Si hay `circleId`, tienen que ser las condiciones de ese círculo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `position`                | El slot elegido.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `visibility`              | Opcional, solo con `intent: "originate"` (COPAYNI-161). `"public"` —el valor por omisión— o `"private"`. Una junta privada no sale en el pool ni se alcanza por su identificador para quien no es miembro (COPAYNI-164): se entra por invitación. Un valor desconocido responde `VALIDATION_ERROR`, y mandarla con `intent: "join"` no hace nada: la visibilidad es de la junta, y quien se une no la elige.                                                                                                                                                                                                                                                                                                                                                                   |
| `termsVersion`            | La versión de los términos que el usuario aceptó: el `termsVersion` de `join-config`. Se guarda con la membresía, con la fecha de aceptación. Sin ella, `VALIDATION_ERROR`; si no es la vigente, `VALIDATION_ERROR` con `details.termsVersion: "outdated"` (la app debe mostrar los términos nuevos). Un reintento con la misma `Idempotency-Key` responde la unión aunque la versión haya cambiado.                                                                                                                                                                                                                                                                                                                                                                           |

**201** (unión creada) o **200** (reintento con la misma clave: la unión ya existía):

```json
{
  "circleId": "6f1c…",
  "startsOn": "2026-11",
  "startsOnDate": "2026-11-01",
  "payout": { "amount": 3000000, "currency": "PEN" },
  "months": 10,
  "position": 3,
  "payoutPeriod": "2027-01",
  "type": "lowest_fees",
  "installments": [{ "amount": 336000, "currency": "PEN" }, "…"],
  "netPayout": { "amount": 3000000, "currency": "PEN" },
  "created": true
}
```

- `installments` trae una cuota por mes, en orden; la app la usa como resumen confirmado.
- `created: false` indica un reintento. La app lo trata como éxito.

### Precio congelado (COPAYNI-55)

La unión guarda con la membresía el precio del slot: tipo, fee, descuento, Admin Fees, cuotas y payout neto (columna `circle_memberships.price`). Un reintento y `GET /v1/me/circles` responden ese precio aunque después cambien las reglas.

### Idempotencia y concurrencia

- **Reintento con la misma clave y los mismos datos:** responde la unión ya hecha, aunque la elegibilidad haya cambiado desde entonces.
- **La misma clave con otro slot, otro payout u otro círculo:** responde `IDEMPOTENCY_KEY_REUSED`.
- **Clave única por usuario en todos sus círculos** (índice `uq_circle_memberships_user_idempotency_key`): el mismo pedido enviado dos veces a la vez con `circleId: null` abre un solo círculo.
- **Dos usuarios por el mismo slot:** uno lo obtiene; el otro recibe `SLOT_TAKEN` y la app vuelve al paso 3.
- **Dos usuarios que piden un círculo nuevo a la vez:** cada uno abre el suyo. Con `fill_oldest` (R2), los siguientes llenan primero el más antiguo.
- **Si la unión se rechaza** (por elegibilidad, validación o slot ocupado), no se guarda nada y la misma clave sirve para volver a intentar.

### Elegibilidad (provisional)

Se comprueba en este orden, que es el orden en que la app resuelve cada caso:

| Requisito                                   | Regla provisional                                                                                                                                                                 | Error                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| National ID válido ("Central Bank")         | National ID aprobado en el KYC ([documents.md](documents.md)). `JOIN_IDENTITY_CHECK=assume_verified` (defecto, hasta tener proveedor) lo asume; `assume_unverified` exige el KYC. | `NATIONAL_ID_REQUIRED`         |
| Cuota bajo el límite mensual de pay-in (R5) | 30 % del ingreso aprobado o, sin él, `JOIN_MONTHLY_PAYIN_LIMIT` (0 = sin límite). Se compara con cada cuota del slot, sin sumar las de otros círculos.                            | `MONTHLY_LIMIT_EXCEEDED`       |
| Método de cobro elegido (COPAYNI-37)        | El método guardado tiene que seguir disponible en el catálogo.                                                                                                                    | `PAYOUT_METHOD_REQUIRED`       |
| Payout dentro del límite del método         | Por ejemplo, la tarjeta prepago (`PAYOUT_PREPAID_CARD_LIMIT`).                                                                                                                    | `PAYOUT_METHOD_LIMIT_EXCEEDED` |

### Regla de confianza y retención (COPAYNI-60, valores propuestos de R18)

| Tipo de turno    | Requisito en una junta pública                                                        | En una junta privada                                      | Motivo si no lo cumple |
| ---------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------- |
| `fastest_payout` | `TRUST_FASTEST_MIN_COMPLETED_CIRCLES` círculos terminados sin expulsión (0 al lanzar) | `TRUST_PRIVATE_FASTEST_MIN_COMPLETED_CIRCLES` (0)         | `trust_required`       |
| `lowest_fees`    | Identidad verificada y, si `TRUST_INCOME_CHECK=required`, ingreso declarado           | `TRUST_PRIVATE_INCOME_CHECK=not_required`: solo identidad | `income_required`      |
| `highest_return` | Identidad verificada                                                                  | Identidad verificada                                      | `identity_required`    |

- `slots` marca cada turno con `allowed` y `notAllowedReason`; la unión rechaza un turno no permitido con `SLOT_NOT_ALLOWED` (422, `details.reason`).

#### La regla se relaja dentro de una junta privada (COPAYNI-168)

Decidido el 2026-12-12. Sin esta relajación **una familia de cuentas nuevas no puede llenar su junta a ninguna duración**, que es el caso que las juntas privadas existen para habilitar. No era un defecto: era la regla de COPAYNI-60 aplicada a un caso que no existía cuando se escribió. Medido el 2026-12-11 con `SlotPricing` y `slotRestriction` reales, a cualquier duración queda **un** solo puesto tomable para una cuenta con solo identidad verificada: el primero del grupo entra y el segundo recibe `income_required`, porque el turno intermedio no pide escribir una cifra, pide subir un comprobante de ingresos (COPAYNI-48).

- **Qué se relaja:** el comprobante de ingresos del turno intermedio, y el historial del turno rápido. Los dos por configuración, con una clave por visibilidad, no con una excepción escrita en el código.
- **Qué no:** la **identidad verificada**, que es la puerta de entrada del producto y no depende de quién invite, y la ausencia de mora activa, que se comprueba antes de esta regla. La exposición de la plataforma sigue existiendo —el fondo de garantía responde igual si alguien deja de pagar después de cobrar— y la acota la retención, que en una junta corta cubre casi toda la deuda de quien cobra primero: en una de 3 turnos, quien cobra primero retiene sus 2 cuotas restantes.
- **El umbral rápido privado va aparte del público** aunque hoy los dos valgan 0. Si fueran una sola cifra, subir el público al 1 propuesto en R18 dejaría el turno más arriesgado de una junta familiar fuera del alcance de **todo** el grupo, empezando por quien la abrió: COPAYNI-163 le perdona la junta terminada para originarla, así que exigírsela para cobrar primero no se la daría a nadie.
- **La visibilidad que decide es la de la junta guardada,** no la que declare la petición: una solicitud que dijera `private` sobre una junta pública se ahorraría el comprobante.
- **La cola de cestas mide siempre con el perfil público** (COPAYNI-157). Una cesta junta a desconocidos que coincidieron en condiciones, y la relajación se apoya en que el originador elige a los miembros; ahí no los elige nadie.
- **Aceptar una reducción vuelve a pasar por aquí** (COPAYNI-62) con la visibilidad de la junta: el círculo reducido reparte los tipos de otra forma, así que es volver a tomar un turno.
- **Lo que todavía no existe:** un invitado entrando a una junta privada. No se alcanza por su identificador si no eres miembro (COPAYNI-164), así que hoy el único camino privado que se puede ejercer es el de quien la abre tomando su propio turno. El resto llega con COPAYNI-162, y con él la pantalla de la invitación que tiene que avisar **antes** de aceptar si el turno libre exige algo que la persona no tiene (D17, maqueta 4c).
- **Ingreso declarado:** la app todavía no lo pide (R5), así que la elegibilidad provisional lo da por declarado.
- **El requisito es el mismo en toda cadencia** (COPAYNI-101, 27/11/2026): la semanal y las juntas cortas no piden nada adicional. Exigir un círculo completado para la semanal cerraría la puerta justo a quien recibe ingresos semanales y aún no tiene historial; lo que acota la pérdida es la retención con tope.
- **Retención** (COPAYNI-112, valores decididos en COPAYNI-102): en cada turno se retienen las cuotas base que cubren `PAYOUT_RETENTION_COVERAGE_DAYS` días (60), acotadas por el tope `PAYOUT_RETENTION_MAX_POT_BPS` sobre el pozo (2500 = 25 %) y por las cuotas que le quedan por pagar después de cobrar:

  `retenidas = min(ceil(60 / días del turno), floor(pozo × 25 % / cuota base), turnos − posición)`

  El último turno no retiene nada. Antes se cortaba en la primera mitad, lo que dejaba al turno 6 de 10 con más exposición que al 5 (pending-scope §3.2, P1 y P5). `netPayout` ya la descuenta, y `retention` la muestra en `slots` y en la unión, antes de unirse.

- **La cobertura va en días y no en número de cuotas** porque el mismo número dejaba de significar lo mismo al cambiar la cadencia: 2 cuotas cubren 2 meses en mensual y 2 semanas en semanal. **El tope manda sobre la cobertura** cuando la junta es corta o la cadencia rápida, y eso cambia dos casos respecto de lo que había antes del tope:
  - Junta **mensual de 6 turnos**: retiene 1 cuota y no 2 (del 33 % del pozo al 17 %).
  - Junta **semanal de 12 turnos**: retiene 3 cuotas, unas 3 semanas, y no las 9 de los 60 días, que serían tres cuartas partes del pozo.
- **Cómo se aplica:** al cobrar, la retención pasa a la cuenta `retention_held` del miembro. Sus últimas cuotas quedan `retained`: no se cobran y las paga la retención (`retention_applied`). Ejemplo: payout de 30.000 en 10 meses, turno 3: recibe 24.000 y sus cuotas de los meses 9 y 10 quedan pagadas.
- **Si deja de pagar después de cobrar,** su retención va al fondo (`retention_to_fund`) y se descuenta de su deuda; el fondo cubre el resto.
- La deducción del pay-in desde el payout de COPAYNI-38 debe usar este mismo mecanismo.

Cada unión queda registrada en el log como `circles.joined`, con el usuario, el círculo, el slot, si abrió un círculo nuevo y si tomó una vacante (`replacement`). La respuesta incluye `catchUp`: la puesta al día incluida en las cuotas (cero en un turno normal).

### Quién puede abrir una junta (COPAYNI-153)

Con `intent: "originate"` la unión comprueba primero un **permiso**, antes de cotizar y antes de escribir nada. Son las dos decisiones del PO del 2 de diciembre de 2026:

| Requisito                       | Parámetro                                 | Valor | Por qué                                                                                                                                                                                              |
| ------------------------------- | ----------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cuotas consecutivas sin mora    | `ORIGINATE_MIN_PAID_INSTALLMENTS`         | 6     | Se eligió el historial de pago y no las juntas terminadas: una junta mensual de 6 turnos tarda 6 meses, y exigir una terminada dejaría el producto medio año sin ningún originador posible.          |
| Juntas terminadas sin expulsión | `ORIGINATE_MIN_COMPLETED_CIRCLES`         | 1     | Solo lo pide la junta **pública**: allí nadie conoce a nadie y la garantía es el historial.                                                                                                          |
| Lo mismo, en una junta privada  | `ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES` | 0     | La privada no lo pide: el originador elige a los miembros y los miembros lo conocen, así que la garantía la aporta el grupo (COPAYNI-163).                                                           |
| Expulsiones toleradas           | `ORIGINATE_MAX_EXPULSIONS`                | 0     | Las dos visibilidades piden lo mismo: la privada perdona el **historial**, no la conducta. Si quien abre deja de pagar después de cobrar, responde el fondo de garantía y no el grupo (COPAYNI-163). |

Los cuatro son de puerta de entrada ([admin.md](admin.md)): se resuelven por vigencia y nada en curso los consulta, así que subirlos no cierra ninguna junta ya abierta. Con los cuatro en cero la puerta queda abierta, que es la configuración para lanzar si se decide arrancar el pool sin historial de nadie.

El permiso informa **cuál** de los tres motivos falta y cuánto: `payment_history_required`, `completed_circle_required` o `clean_record_required`, con `required` y `current`. La app no tiene que esperar al rechazo para saberlo: [`GET /v1/circles/origination`](#get-v1circlesorigination) responde lo mismo antes de empezar el flujo (COPAYNI-154). La expulsión se comprueba la primera, porque es el único motivo que no se arregla esperando: decirle «te faltan 2 cuotas» a quien no va a pasar la puerta sería mandarle a pagar seis meses para volver al mismo sitio.

Una expulsión no es lo mismo que una junta terminada que no suma. `ORIGINATE_MIN_COMPLETED_CIRCLES` cuenta membresías sin expulsar en juntas terminadas, así que a quien echaron de una y terminó otra limpia le sale 1 y pasa; por eso las expulsiones se cuentan aparte, y cuentan esté la junta terminada o en curso.

### El perfil privado es más ligero, no inexistente (COPAYNI-163)

Lo que **no** se perdona por abrir una junta privada: las 6 cuotas consecutivas sin mora, la ausencia de mora activa, la identidad verificada y no haber sido expulsado de ninguna junta. La plataforma mantiene su exposición —si alguien deja de pagar después de cobrar, el fondo de garantía responde igual—, y el historial de pago es la única señal que queda cuando se renuncia a la junta terminada.

Lo que se gana es el caso de uso entero de [COPAYNI-151](https://copayni.atlassian.net/browse/COPAYNI-151): una familia que quiere empezar hoy no tiene ninguna junta terminada en la app, y con juntas mensuales de 6 turnos no la tendría hasta medio año después.

Dos cosas que conviene saber al leer el código:

- **La visibilidad con la que se mide el permiso es la que se guarda en la junta.** Medir con el perfil ligero y guardar la junta como pública la dejaría en el emparejamiento automático: desconocidos entrando a condiciones que fijó alguien a quien no se le pidió historial. Es el mismo fallo que [COPAYNI-164](https://copayni.atlassian.net/browse/COPAYNI-164) cerró por el camino del identificador.
- **La cola siempre mide con el perfil público.** Una cesta es el pool de desconocidos, y una junta privada no se llena así: se llena por invitación.

**Pedir una junta privada se declara al crearla.** La columna existe desde COPAYNI-160 y el cuerpo de [`POST /v1/circles/join`](#post-v1circlesjoin) la expone desde COPAYNI-161: `visibility: "private"` junto a `intent: "originate"`. Lo que tenía esto esperando era no tener a quién invitar —una junta que nadie encuentra, sin forma de llamar a nadie y con un pagaré ya firmado, es una junta de una persona parada para siempre—, y eso lo resolvieron las [invitaciones](#invitaciones-de-una-junta-privada-copayni-161), que solo emite quien la abrió.

Detalles de la cuenta:

- **La racha cuenta vencimientos cumplidos, no filas de cuota.** Quien está en dos juntas paga dos cuotas la misma fecha, y contarlas por separado le daría el permiso en la mitad del tiempo que a quien está en una: el umbral mide cuánto tiempo lleva pagando bien, no en cuántas juntas está. Un vencimiento vale lo que su peor cuota.
- **Cada cuota se juzga con la gracia de su cadencia** (3 días al mes, 2 quincenal, 1 semanal). Con la mensual aplicada a todas, una cuota semanal pagada con dos días de retraso contaría como pagada a tiempo pese a haber estado en mora.
- **Las membresías expulsadas cuentan.** Si la expulsión borrara las cuotas impagadas que la causaron, dejar de pagar hasta ser expulsado mejoraría el perfil.
- **Lo que todavía puede pagarse a tiempo no cuenta ni rompe la racha**: la cuota que vence hoy no es un impago.
- **Sin `intent`, no hay puerta.** Un `circleId` nulo sin intención declarada sigue abriendo la junta, como hasta ahora: los clientes publicados no saben pedir `originate` ni mostrar `ORIGINATE_NOT_ALLOWED`, y cerrarles la creación dejaría sin poder entrar a quien abre la app cuando no hay ninguna junta disponible. La puerta los alcanza cuando ese camino se retire.

### Cuántas juntas iguales puede tener abiertas (COPAYNI-156)

Después del permiso, y antes de cotizar, `intent: "originate"` comprueba un **tope por cesta**: cuántas juntas de esas mismas condiciones —pozo con su moneda, turnos y cadencia— tiene ya abiertas quien pide abrir otra. Pasado el tope responde `OPEN_CIRCLE_LIMIT_REACHED` (422) con `details: { limit, current }`, los dos como texto, para poder escribir «ya abriste una junta de S/ 9 600 a 10 meses».

| Parámetro                              | Valor | Qué significa                                                                                                      |
| -------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------ |
| `CIRCLE_ORIGINATE_MAX_OPEN_PER_BASKET` | 1     | Cuántas juntas abiertas de la **misma** cesta puede tener una persona. `0` apaga el tope.                          |
| `CIRCLE_ORIGINATE_OVERFLOW_FILL_BPS`   | 8000  | Llenado desde el que una junta abierta **deja de contar** para el tope, en bps de sus turnos. `10000` no desborda. |

Es de puerta de entrada ([admin.md](admin.md)): se resuelve por vigencia y nada en curso lo consulta, así que bajarlo no cierra ninguna junta ya abierta ni expulsa a nadie; solo deja de admitir la siguiente.

**El umbral de desbordamiento es lo que impide que el tope sea una cola bloqueada.** Un tope sin umbral le niega la siguiente junta a quien abrió una a la que le falta un solo puesto, y eso es lo contrario de lo que el tope persigue: a una junta que va a arrancar igual no se le quita demanda abriendo la próxima. Desde el 80 % de sus turnos una junta abierta deja de contar, así que la cesta sigue viva. En `0` ninguna junta cuenta y el tope queda inerte, que es la salida de emergencia del parámetro sin tocar el tope.

**Dos peticiones simultáneas dejan una sola junta.** La comprobación de la puerta lee fuera de la transacción, así que por sí sola no basta: dos solicitudes a la vez leen cero juntas abiertas y las dos escriben. El tope se vuelve a comprobar **dentro de la transacción que inserta**, bajo un cerrojo por cesta (`pg_advisory_xact_lock` sobre pozo, moneda, turnos y cadencia), que es lo que hace que la segunda vea la primera. La comprobación temprana no sobra: contesta antes de cotizar y de abrir un pagaré, y esta es la barrera final, igual que la unicidad de la membresía lo es frente a la lectura que la validó. El cerrojo es por cesta y no por persona porque lo que hay que serializar es «abrir una junta con estas condiciones»; dos peticiones de cestas distintas no se esperan.

Detalles de la cuenta:

- **«Abierta» es lo mismo que en el emparejamiento**: ni arrancada —su primer cobro es posterior a hoy— ni llena. Una junta que ya cobra, o que completó sus turnos, no ocupa sitio en el tope: no espera a nadie, así que no es la que estaba partiendo la demanda.
- **El tope es por cesta, no por persona.** Las mismas condiciones con otra duración, otra cadencia u otro pozo son otra cesta y se cuentan aparte. Quien quiere dos juntas distintas las puede abrir.
- **Se cuenta por quien la originó** (`circles.originated_by`), que es el único sitio donde consta quién abrió una junta: con `fill_oldest` el turno 1 lo toma quien lo eligió, así que el primer miembro no lo dice.
- **Esto no arregla la densidad.** Limitar no junta gente: el tope evita que una persona parta la demanda de su cesta en dos juntas que ninguna se llena, pero quien busca esa cesta sigue necesitando que el emparejamiento lo lleve a la junta que ya existe (COPAYNI-155) o que la cola la haga nacer completa (COPAYNI-157).
- **Sin `intent`, no hay tope**, por la misma razón que no hay puerta: esas juntas quedan con `originated_by` en `NULL`, no cuentan para nadie y los clientes publicados no sabrían mostrar el error. El tope los alcanza cuando ese camino se retire.

**Pendiente de confirmar con el PO:** el tope cuenta **originaciones**, no membresías. No cuenta las juntas de esa cesta en las que la persona entró sin abrirlas —y ese es, de hecho, el camino por el que alguien llega a tener dos juntas iguales, porque `fill_oldest` no puede ofrecerle la que ya tiene: un usuario ocupa un solo turno—. Contar membresías cerraría ese hueco y cambiaría lo que el tope significa: «en cuántas juntas iguales participas» en vez de «cuántas abriste». Es una decisión de producto, no una omisión.

### Errores

| Error                       | HTTP | Cuándo                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`          | 400  | Cuerpo inválido; `Idempotency-Key` ausente o inválida; `months: not_offered`; `circleId: terms_mismatch` (el círculo tiene otras condiciones).                                                                                                                                                                                                           |
| `CIRCLE_NOT_FOUND`          | 404  | El `circleId` no existe, **o es de una junta privada de la que el usuario no es miembro** (COPAYNI-164). Los dos casos responden lo mismo a propósito: el filtro de `joinable()` no interviene cuando el cliente nombra la junta, así que esta es la puerta que impide entrar a una junta privada teniendo solo su identificador.                        |
| `SLOT_TAKEN`                | 409  | Otro miembro tomó el slot.                                                                                                                                                                                                                                                                                                                               |
| `ALREADY_MEMBER`            | 409  | El usuario ya tiene un slot en ese círculo.                                                                                                                                                                                                                                                                                                              |
| `CIRCLE_ALREADY_STARTED`    | 409  | El círculo empezó y no está en curso (p. ej. espera la aprobación de sus miembros, R2). En uno en curso solo se toman sus vacantes.                                                                                                                                                                                                                      |
| `VACANCY_CLOSED`            | 409  | La vacante ya no se puede tomar: venció su mes de cobro (COPAYNI-59).                                                                                                                                                                                                                                                                                    |
| `IDEMPOTENCY_KEY_REUSED`    | 409  | La clave ya se usó con otros datos.                                                                                                                                                                                                                                                                                                                      |
| `MEMBER_BLOCKED`            | 409  | El usuario fue expulsado por impago y no saldó su deuda (COPAYNI-57). `details`: `amountDue` (lo vencido más el cargo por mora, en unidades menores, como texto) y `currency`.                                                                                                                                                                           |
| `PAYOUT_NOT_ALLOWED`        | 422  | Payout fuera del rango, del salto o del límite del usuario.                                                                                                                                                                                                                                                                                              |
| `SLOT_OUT_OF_RANGE`         | 422  | `position` mayor que la duración.                                                                                                                                                                                                                                                                                                                        |
| Elegibilidad                | 422  | `NATIONAL_ID_REQUIRED`, `MONTHLY_LIMIT_EXCEEDED`, `PAYOUT_METHOD_REQUIRED`, `PAYOUT_METHOD_LIMIT_EXCEEDED`.                                                                                                                                                                                                                                              |
| `SLOT_NOT_ALLOWED`          | 422  | La regla de confianza no le permite ese tipo de turno (COPAYNI-60). `details.reason`: `trust_required`, `identity_required` o `income_required`.                                                                                                                                                                                                         |
| `CIRCLE_QUEUE_REQUIRED`     | 409  | `CIRCLE_ORIGINATION_MODE` es `queue`: una junta no se abre al instante (COPAYNI-157). El camino es `POST /v1/circles/queue`. Alcanza también a un `circleId` nulo **sin** `intent`, que es el único caso en que ese camino de compatibilidad se cierra.                                                                                                  |
| `ORIGINATE_NOT_ALLOWED`     | 422  | Con `intent: "originate"`, el perfil todavía no habilita a abrir una junta (COPAYNI-153). `details`: `reason` (`clean_record_required`, `payment_history_required` o `completed_circle_required`), `required` y `current`, los dos como texto, para poder escribir «te faltan N». Nada se guarda: la puerta corta antes de cotizar y de abrir el pagaré. |
| `OPEN_CIRCLE_LIMIT_REACHED` | 422  | Con `intent: "originate"`, ya tiene abiertas tantas juntas de esa misma cesta como permite el tope (COPAYNI-156). `details`: `limit` y `current`, los dos como texto. Nada se guarda: corta junto al permiso, antes de cotizar y de abrir el pagaré.                                                                                                     |

La firma del contrato y del pagaré se hace al unirse (COPAYNI-89, [agreements.md](agreements.md)): el turno queda reservado 48 h hasta firmar. Fuera de alcance, pendiente del diseño: el primer pago (D1).

## Invitaciones de una junta privada (COPAYNI-161)

**Estado:** implementado en el backend, las dos mitades: emitir, listar y anular (COPAYNI-161), y mirar, aceptar y rechazar (COPAYNI-162, [más abajo](#entrar-con-la-invitación-copayni-162)).

Una invitación es **de una persona y de un solo uso**. No es una forma de guardar la misma información con más filas: con un enlace único para toda la junta no se podría anular el de una sola persona ni decir quién aceptó y quién falta —dos criterios de la historia—, y un reenvío daría entrada a un desconocido a la junta entera, que es la fuga que COPAYNI-164 cerró. Con una por persona, lo peor que hace un reenvío es gastar **un** turno, y quien invitó lo ve.

Los tres endpoints son **solo de quien abrió la junta**, por la decisión del PO del 2 de diciembre de 2026: ningún otro miembro invita, aunque ya esté dentro.

- Quien **no es miembro** recibe `404 CIRCLE_NOT_FOUND`, el mismo que si la junta no existiera. No se le confirma que existe.
- Un miembro que **no la abrió** recibe `403 NOT_CIRCLE_ORIGINATOR`: ya sabe que existe, y lo que le falta es el permiso.
- En una junta **pública**, `403 CIRCLE_NOT_PRIVATE`: ahí entra cualquiera sin invitación, así que invitar no significaría nada.

La invitación **no reserva el turno**. Se elige al aceptar, por dos razones: reservarlo dejaría que un invitado que no contesta bloqueara la junta sin que nadie pudiera distinguirlo de uno que va a entrar mañana, y el turno que alguien puede tomar depende de su perfil, que puede cambiar entre que se le invita y que acepta. De ahí que se puedan emitir **más invitaciones que turnos libres** (D17, decisión 5): entran los primeros que acepten, y la respuesta trae `freeTurns` y `pending` para que la pantalla lo advierta en lugar de bloquear.

**La caducidad no se guarda.** Una invitación vence cuando empieza su junta (D17, decisión 6), y esa fecha ya está en la junta; copiarla abriría la posibilidad de que las dos discreparan si la junta mueve su arranque. `expired` se deriva en cada lectura.

### `POST /v1/circles/:circleId/invitations`

```json
{ "label": "Hermano" }
```

`label` es el nombre con el que quien invita reconoce a esa persona: de 1 a 60 caracteres, y puede ser un apodo. **Solo lo ve él.** No sale de ningún dato del invitado —todavía no hay invitado—: es lo que permite que la pantalla diga «Mamá aceptó, el hermano todavía no» sin pedirle a nadie un teléfono ni un correo antes de tiempo, y por eso no es un dato de contacto ni se trata como tal.

**201**:

```json
{
  "id": "0b9e…",
  "code": "R7KQ2MXH",
  "label": "Hermano",
  "status": "pending",
  "createdAt": "2026-12-12T15:04:05.000Z",
  "expiresOn": "2027-06-01",
  "link": "ayni://junta?code=R7KQ2MXH",
  "freeTurns": 4,
  "pending": 2
}
```

- `code`: ocho caracteres del alfabeto sin ambigüedades (sin `0`, `O`, `1`, `I` ni `L`), para poder dictarlo por teléfono. Comparte el generador con el código de referido ([referrals.md](referrals.md)), no su significado: un código de referido invita a la app y es permanente, este invita a **una** junta, es de un solo uso y caduca.
- `link`: la base sale del parámetro `CIRCLE_INVITE_LINK_BASE_URL` ([admin.md](admin.md)), de puerta de entrada: cambiarlo no reescribe los enlaces ya compartidos, que siguen llevando el código.
- `status`: `pending` si sirve, `accepted` si alguien entró con ella, `revoked` si la anulaste, `declined` si quien la recibió la rechazó (COPAYNI-162), `expired` si la junta ya empezó.

### `GET /v1/circles/:circleId/invitations`

**200**:

```json
{
  "invitations": ["…"],
  "freeTurns": 4,
  "pending": 2
}
```

`invitations` va de la más reciente a la más antigua, con los mismos campos que la respuesta de arriba. `freeTurns` son los turnos que todavía no tiene nadie; `pending`, las invitaciones vivas: ni usadas, ni anuladas, ni rechazadas, ni vencidas.

### `DELETE /v1/circles/:circleId/invitations/:invitationId`

**204** si la deja sin servir.

Anular una **ya aceptada** no es anular: la persona está dentro de la junta, y sacarla es otra operación con otras consecuencias —el pagaré, su turno, lo que haya aportado—. Anular dos veces tampoco se finge: la segunda llamada llegó tarde y se dice.

| Error                   | HTTP | Cuándo                                                                                                                                                                                                                                               |
| ----------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CIRCLE_NOT_FOUND`      | 404  | La junta no existe, o quien pide no es miembro.                                                                                                                                                                                                      |
| `INVITATION_NOT_FOUND`  | 404  | La invitación no existe, o no es de esa junta. Pide las dos cosas a propósito: un identificador ajeno no cuela.                                                                                                                                      |
| `NOT_CIRCLE_ORIGINATOR` | 403  | Es miembro, pero no la abrió.                                                                                                                                                                                                                        |
| `CIRCLE_NOT_PRIVATE`    | 403  | La junta es pública. Solo al emitir: listar y anular no lo comprueban, porque una junta pública no tiene invitaciones que ver.                                                                                                                       |
| `INVITATION_NOT_USABLE` | 409  | `details.reason`: `expired` al emitir si la junta ya empezó; al anular, `revoked` si ya estaba anulada y `already_used` si alguien entró con ella —incluso si lo hizo entre la lectura y la escritura, que es lo que detecta el UPDATE condicional—. |
| `INVITATION_CODE_TAKEN` | 409  | El generador repitió un código tres veces seguidas. Con 8,5 × 10¹¹ combinaciones no debería pasar; lo detecta el índice único.                                                                                                                       |

## Entrar con la invitación (COPAYNI-162)

**Estado:** implementado en el backend.

Los tres endpoints viven en `/v1/invitations/:code` y **no** bajo `circles/:circleId`. No es una cuestión de gusto: quien recibe una invitación no conoce el identificador de la junta —tiene un código de ocho caracteres— y tampoco debe conocerlo antes de que la invitación se compruebe, porque una junta privada no se alcanza por su identificador (COPAYNI-164). El código es la única llave. No distingue mayúsculas y se normaliza como el de referido.

Los tres exigen sesión. Entrar a una junta abre un pagaré a nombre de una persona, así que la invitación se mira con sesión abierta; guardar el código hasta que haya sesión es trabajo de la app.

**Lo que la invitación no exime.** Abre la puerta de **esa junta**, no de las reglas del producto. Quien entra por invitación sigue pasando la verificación de identidad, las reglas del tipo de turno que elija y su propio límite mensual. Importa decirlo porque la expectativa de quien invita es la contraria —«ya le dije que entre»—, y la pantalla tiene que explicarlo sin culparle. Lo que **sí** se relaja, por la decisión de COPAYNI-168, es el comprobante de ingresos de los turnos intermedios y el umbral de juntas terminadas del turno rápido: dentro de una junta privada no se piden, así que la restricción que un invitado puede ver es, en la práctica, solo `identity_required`.

### `GET /v1/invitations/:code`

Las condiciones antes de decidir. **No consume la invitación ni escribe nada:** mirarla dos veces da lo mismo, porque entre mirarla y decidir hay una persona pensando, y porque la invitación tiene que seguir sirviendo cuando vuelva de verificar su identidad.

Es también la única lectura por la que una junta privada se deja ver por quien no es miembro. Lo que la abre no es el identificador, es la invitación comprobada.

**200**:

```json
{
  "state": "open",
  "memberOfCircleId": null,
  "circle": { "circleId": "0b9e…", "payout": { "…": "…" }, "slots": ["…"] }
}
```

`circle` es **la misma forma** que [`GET /v1/circles/slots`](#get-v1circlesslots): el pozo, la cuota base (`baseInstallment`), la duración, la cadencia y, por cada turno, su fecha de cobro (`payoutOn`), su fee o su descuento, si está libre (`available`) y si la regla de confianza lo permite (`allowed` y `notAllowedReason`). Lo que hay que ver antes de aceptar es lo mismo que antes de unirse, y dos formas distintas de lo mismo serían dos sitios donde una cambiara sin la otra. `match` es siempre `exact`: la invitación nombra su junta, no se empareja ninguna.

`state` dice qué dibujar, y es excluyente: `circle` solo viene con `open`.

| `state`           | Qué pasó                                                                                                                                                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open`            | Sirve y se puede entrar. El único estado con condiciones.                                                                                                                                                                                                                                 |
| `already_member`  | Ya estás dentro de esa junta: usaste esta invitación, o entraste por otro camino. Trae `memberOfCircleId`. No es un error, y va **antes** que cualquier motivo: es lo que le pasa a quien vuelve a abrir el enlace que ya usó, y decirle «la usó otro» le haría creer que se quedó fuera. |
| `already_used`    | Entró **otra** persona con ella. Es el reenvío que llegó a quien no debía (D17-3).                                                                                                                                                                                                        |
| `revoked`         | Quien invitó la anuló.                                                                                                                                                                                                                                                                    |
| `declined`        | Se rechazó.                                                                                                                                                                                                                                                                               |
| `expired`         | La junta ya arrancó: una invitación vence el día del arranque.                                                                                                                                                                                                                            |
| `already_started` | La junta arrancó hoy. Solo se ve **ese** día: la invitación todavía sirve y ya no hay dónde entrar.                                                                                                                                                                                       |
| `full`            | Nadie la anuló y nadie la usó, pero los turnos se agotaron. Aquí **no se empareja ni se crea nada**, que es el criterio de la historia.                                                                                                                                                   |

Los cuatro motivos de invitación —`already_used`, `revoked`, `declined`, `expired`— se responden **sin condiciones**. Quien invitó anuló ese enlace precisamente para cerrarle la puerta a esa persona, y enseñarle el pozo y la duración después de anularlo sería dejarla entreabierta.

**Lo que no trae: el nombre de quien invitó.** Las maquetas 4a y 4b de D17 dicen «Carlos te invita a su junta» y «pídele otra a Carlos», y la respuesta no lo permite: el backend nunca ha publicado el nombre del originador de una junta —el detalle solo dice `originatedByMe`—, así que sacarlo aquí sería enseñarle el nombre de una persona a cualquiera que tenga un código de ocho caracteres. La app dice «Te invitaron a una junta» y «pide otra a quien te invitó», que es verdad y no revela a nadie. Añadirlo es una decisión de producto pendiente, no un olvido: quien recibe el enlace casi siempre sabe de quién es, porque se lo mandó por WhatsApp.

### `POST /v1/invitations/:code/accept`

```json
{ "position": 3, "termsVersion": "2026-11" }
```

Cabecera `Idempotency-Key` obligatoria, igual que al unirse. **No se mandan las condiciones de la junta:** son las suyas, quien entra no las conoce —acaba de recibir un código— y, si pudiera mandarlas, mandar otras sería la forma de entrar a una junta distinta de la que le invitaron.

**201** con el mismo cuerpo que [`POST /v1/circles/join`](#post-v1circlesjoin), y **200** si es un reintento de una unión ya hecha. Reutiliza la unión de siempre, con su precio congelado y su pagaré: entrar por invitación no es otra forma de ser miembro, es la misma con otra puerta.

**El orden es consumir y después unirse**, no al revés. Consumir primero es lo que impide que un enlace reenviado meta a dos personas: la escritura condicional deja pasar a una sola, y la que pierde lo sabe antes de que se le haya unido a nada. Si la unión falla después —identidad sin verificar, la cuota no cabe en el límite, otro tomó el turno—, **la invitación se suelta y vuelve a servir**, que es lo que promete el criterio de volver de verificar la identidad. El orden contrario tendría el riesgo peor: dejaría la invitación reutilizable en cuanto un fallo impidiera marcarla, y con ella a un desconocido más dentro de una junta familiar.

### `POST /v1/invitations/:code/decline`

**204** si la deja sin servir. Quien invitó lo ve, con el nombre que él mismo escribió y la fecha.

**No se guarda quién rechazó**, solo cuándo. El criterio de la historia es que rechazar no deje nada registrado contra quien rechaza, y ese registro sería exactamente una fila que dice «esta persona dijo no». Quien invitó no la necesita, porque ya sabe a quién mandó cada enlace.

Rechazar una **vencida** se admite, y su motivo pasa a ser el rechazo: la persona contestó, y «dijo que no» describe mejor lo que pasó que «se le pasó el plazo». Lo que no se admite es rechazar lo que ya terminó de otra forma, porque eso no es contestar.

**Hueco conocido, el mismo que aceptar:** quien tenga el código puede rechazar, y una invitación reenviada la puede rechazar la persona equivocada. Es la cara barata de D17-3 —la cara cara es que se la quede y entre— y se recupera emitiendo otra, que nada limita.

| Error                   | HTTP | Cuándo                                                                                                                                                                                             |
| ----------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`      | 400  | El código no tiene la forma de una invitación: `details.code` = `invalid`.                                                                                                                         |
| `INVITATION_NOT_FOUND`  | 404  | No existe ninguna invitación con ese código.                                                                                                                                                       |
| `CIRCLE_NOT_FOUND`      | 404  | La junta de la invitación no existe. La clave ajena lo hace imposible; si pasa, no hay condiciones que mostrar ni junta a la que entrar.                                                           |
| `INVITATION_NOT_USABLE` | 409  | Al aceptar o rechazar. `details.reason`: `already_used`, `revoked`, `declined` o `expired`. En `accept` también cuando la pierde una carrera, que es el reenvío que llegó a dos personas a la vez. |

Al aceptar valen además todos los errores de `POST /v1/circles/join`, y por la misma razón: es la misma unión.

## La cola de una cesta: la junta nace completa (COPAYNI-157)

**Estado:** implementado en el backend, **apagado**. Lo enciende `CIRCLE_ORIGINATION_MODE=queue`; mientras siga en `immediate`, los tres endpoints responden **409** `CIRCLE_QUEUE_DISABLED` y nada cambia.

### El problema

Hoy originar crea una junta de una persona que queda abierta hasta llenarse. El emparejamiento exige pozo, turnos, cadencia y moneda, así que cada combinación es una cola aparte: con el catálogo de dev son 27 pares de monto y duración por 3 cadencias, **81 cestas**, y con cien usuarios ninguna junta se llena. Lo que se produce no son juntas que arrancan, sino juntas de una persona que no arrancan nunca, y el síntoma es «mi junta nunca se llena».

La cola invierte el orden: **primero se reúnen los integrantes, después existe la junta**. Es la otra mitad del problema que COPAYNI-155 ataca por el lado del pozo —el margen junta cestas vecinas; la cola evita que una cesta con poca gente produzca juntas que no arrancan—.

### La cesta

La **cesta** es lo que tiene que coincidir para acabar en la misma junta: pozo, moneda, turnos y cadencia. Es `slots` sin la fecha de arranque, y esa ausencia es deliberada: el arranque se cuenta desde hoy, así que si formara parte de la cesta, quien se apunta hoy y quien se apunta en tres semanas estarían en dos colas distintas que no se juntarían nunca.

- **El turno se elige al apuntarse**, no al nacer la junta: el turno decide el tipo de puesto y por tanto el precio, y asignarlo al nacer cambiaría lo que cada uno aceptó.
- **La cola está completa cuando hay una persona por turno.** No hace falta comprobar que los turnos cubran el 1..N: cada espera lleva un turno distinto del rango, así que N turnos distintos en N valores son todos.
- **Una persona espera en una sola cola.** El límite de pay-in es mensual y de la persona, y dos colas que se completaran el mismo día podrían comprometerla por encima de su límite sin que ninguna de las dos lo hubiera podido ver al validarla.
- **El permiso para originar (COPAYNI-153) es de quien abre la cesta.** Quien llega a una cola que ya tiene gente se está uniendo, no originando. La junta que nace registra como originadora a la primera persona que esperó.

### `POST /v1/circles/queue`

Apuntarse. Mismo cuerpo que `join` sin `circleId` ni `intent`, y la misma cabecera `Idempotency-Key`.

```json
{
  "payoutAmount": 6600000,
  "months": 6,
  "position": 3,
  "termsVersion": "2026-11"
}
```

**201** (o **200** si es un reintento con la misma clave):

```json
{
  "status": "waiting",
  "circleId": null,
  "position": 3,
  "missing": 5,
  "availablePositions": [1, 2, 4, 5, 6],
  "indicative": true,
  "payout": { "amount": 6600000, "currency": "PEN" },
  "turns": 6,
  "cadence": "monthly",
  "startsOn": "2026-12",
  "startsOnDate": "2026-12-01",
  "endsOnDate": "2027-05-01",
  "payoutPeriod": "2027-02",
  "type": "lowest_fees",
  "installments": [{ "amount": 1232000, "currency": "PEN" }],
  "netPayout": { "amount": 6600000, "currency": "PEN" },
  "retention": { "amount": 0, "currency": "PEN" },
  "created": true
}
```

| Campo                | Notas                                                                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`             | `waiting` sigue en la cola; `born` esta petición completó la cesta y la junta ya existe, con esta persona como miembro; `released` la espera se liberó.         |
| `circleId`           | La junta que nació con esta espera; `null` mientras no exista. **Mientras se espera no hay ninguna junta en la base**, que es el punto del ticket.              |
| `missing`            | Cuántas esperas faltan. 0 cuando ya nació.                                                                                                                      |
| `availablePositions` | Los turnos de la cesta que nadie ha reservado, para que la pantalla muestre qué queda por cubrir.                                                               |
| `indicative`         | `true` mientras se espera: la fecha de arranque y el precio son los que tendría la junta **si naciera hoy**. `false` cuando ya nació, y entonces son los suyos. |

### `GET /v1/circles/queue/mine` y `DELETE /v1/circles/queue/mine`

El `GET` devuelve la misma forma, o `null` si no se espera en ninguna cola. **Nacida la junta devuelve `null`**: lo que hay que mostrar entonces es la junta, que ya aparece en `GET /v1/me/circles`.

El `DELETE` responde **204** y libera el turno, que vuelve a quedar disponible para otra persona. Sin espera abierta responde **404** `QUEUE_ENTRY_NOT_FOUND`.

### Cuando la cola se completa

La junta nace en la misma petición de quien la completó, y antes de escribirla **se revalida a todos sus integrantes** con las reglas de hoy, como si se unieran en ese momento: deuda por impago, regla de confianza del turno y elegibilidad con el límite de pay-in. Entre apuntarse y nacer pueden pasar semanas.

- A quien ya no cumple se le **libera** la espera con motivo `not_eligible` y **la junta no nace**: tiene que nacer completa, así que su turno queda libre para otra persona. Es un efecto sobre la espera de un tercero dentro de la petición de quien completó la cola, y es deliberado: la alternativa es una cola que se queda completa para siempre sin poder convertirse en nada. Quien completó la cola recibe `status: "waiting"` con `missing: 1`.
- **El precio se congela al nacer**, con las reglas vigentes ese día, y no al apuntarse. Es la diferencia real frente a unirse a una junta que ya existe, donde se congela en el acto, y la razón de que lo que se muestra mientras se espera sea indicativo.
- **Cada membresía conserva la versión de términos que su persona aceptó.** No es nuevo: una junta cuyos miembros se unieron en semanas distintas ya tiene varias versiones (COPAYNI-86).
- La junta se escribe con sus membresías y las esperas se convierten en **una sola transacción**: no existe un instante en el que la junta esté y las esperas sigan esperando.
- Los pagarés (COPAYNI-89) se abren después, uno por integrante, porque referencian el identificador de la junta. Un fallo al abrir uno **no** deshace el nacimiento: la junta nació. Queda registrado y se sanea en cuanto esa persona reintenta, porque abrirlo es idempotente. Desde ahí, el plazo de firma es el de siempre: quien no firma pierde su turno, y entonces la junta recién nacida queda con un puesto libre que se puede tomar por `POST /v1/circles/join`.

### Lo que hay que saber antes de encenderlo

- **Los dos modos son excluyentes.** Con la cola encendida, abrir una junta al instante responde `CIRCLE_QUEUE_REQUIRED`. Si los dos estuvieran vivos, la gente de una misma cesta se repartiría entre una junta a medio llenar y una cola, y ninguna de las dos se completaría. Por eso encenderlo exige que los clientes publicados ya sepan usar la cola: el camino de compatibilidad —`circleId` nulo sin `intent`— también se cierra.
- **Con `TRUST_FASTEST_MIN_COMPLETED_CIRCLES` mayor que cero, una cesta solo se completa si alguien con historial toma el primer turno**, porque el turno 1 es `fastest_payout` (COPAYNI-60). Hoy el valor de dev y de prd es 0, así que no estorba; subirlo y encender la cola a la vez haría que ninguna junta naciera hasta que apareciera alguien habilitado.
- **Una espera no caduca.** Quien se apunta y no vuelve retiene su turno hasta que sale por `DELETE`. Un vencimiento necesita una tarea programada, como la que libera membresías sin firmar (COPAYNI-89), y es trabajo aparte.

### Pendiente de confirmar con el PO

- **Que la junta no nazca cuando alguien deja de ser elegible**, en lugar de nacer con un puesto menos o sustituirlo por quien espere en otra cesta. Lo primero contradice el ticket; lo segundo exige decidir de qué cesta se saca a nadie.
- **Qué hacer con una cola que no se completa nunca.** La cola hace que no haya juntas a medio llenar, pero no garantiza que una cesta con poca gente llegue a producir alguna: con 81 cestas puede quedarse esperando indefinidamente. Caducar las esperas, mostrar cuánta gente espera en cada cesta o reducir el catálogo son tres respuestas distintas, y la decisión es de producto.

## `GET /v1/circles/recommended`

**Estado:** implementado en el backend (COPAYNI-25), con un **criterio provisional**. La app lo usa en Home ("Recomendados para ti") y en el estado vacío de Circles > Activos.

Criterio (coherente con la asignación `fill_oldest`, R2; pendiente con el PO):

- **Admiten al usuario:** no empezaron, no están llenos y el usuario no es miembro. También los **en curso con una vacante abierta** (COPAYNI-59); `vacancies` trae su turno y su mes de cobro.
- **Son públicas** (COPAYNI-160): una junta privada no aparece aquí **ni se empareja** por condiciones. La exclusión vive en el constructor de consulta que comparten los dos caminos (`joinable()`), no en cada caso de uso, para que un camino de descubrimiento nuevo la herede sin acordarse de nada. Por eso la respuesta no trae `visibility`: aquí es constante.
- **El usuario puede elegir sus condiciones hoy:** el payout está permitido en `join-config` y la duración se ofrece en `installment-options`.
- **Orden:** del más antiguo al más nuevo, porque completarlos hace que empiecen antes.
- **Cantidad:** hasta `RECOMMENDED_CIRCLES_LIMIT` círculos (5 por defecto).

**200**:

```json
{
  "items": [
    {
      "circleId": "6f1c…",
      "payout": { "amount": 3000000, "currency": "PEN" },
      "months": 10,
      "cadence": "monthly",
      "startsOn": "2026-11",
      "startsOnDate": "2026-11-01",
      "endsOn": "2027-08",
      "baseInstallment": { "amount": 300000, "currency": "PEN" },
      "adminFee": { "amount": 360000, "currency": "PEN" },
      "availableSlots": 7,
      "vacancies": []
    }
  ]
}
```

- `baseInstallment` es payout / meses; la cuota real depende del slot que se elija.
- `cadence` es la frecuencia de la junta (COPAYNI-114). La app la necesita para unirse a **esta** junta: sin ella tendría que suponer la mensual, y con otra frecuencia abriría una junta nueva.
- **Sin círculos abiertos**, `items` viene vacío y la app oculta la sección.
- **"Join now"** entra al flujo de unión con ese payout, ese `circleId` y esa duración (COPAYNI-128). `slots` y `join` reciben el `circleId`, así que se entra a la junta recomendada y no a otra; elegir otra duración lo descarta y vuelve a emparejar por condiciones.
- **Vacante** (`vacancies` no vacío): la tarjeta muestra además el turno y su mes de cobro.

## `GET /v1/me/circles?status=active|finished&cursor=<texto>&limit=<entero>`

**Estado:** implementado en el backend (COPAYNI-26).

Mis círculos, de la unión más reciente a la más antigua, paginados por cursor.

| Parámetro | Notas                                                                                                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`  | Obligatorio. `active`: el círculo todavía no terminó, **incluidos los que no empezaron**. `finished`: su ciclo pagó el último payout (COPAYNI-56) **o el usuario fue expulsado** (COPAYNI-57). |
| `cursor`  | El `nextCursor` de la página anterior. Es opaco: la app no lo interpreta.                                                                                                                      |
| `limit`   | De 1 a 50; 20 por defecto.                                                                                                                                                                     |

**200**:

```json
{
  "items": [
    {
      "circleId": "6f1c…",
      "status": "active",
      "payout": { "amount": 3000000, "currency": "PEN" },
      "months": 10,
      "startsOn": "2026-11",
      "startsOnDate": "2026-11-01",
      "endsOn": "2027-08",
      "position": 3,
      "payoutPeriod": "2027-01",
      "type": "lowest_fees",
      "installments": [{ "amount": 336000, "currency": "PEN" }, "…"],
      "adminFee": { "amount": 360000, "currency": "PEN" },
      "netPayout": { "amount": 3000000, "currency": "PEN" },
      "joinedAt": "2026-10-28T23:10:00.000Z",
      "expelled": false,
      "visibility": "public"
    }
  ],
  "nextCursor": "WyIyMDI2LTEw…"
}
```

- `endsOn` es el mes del último cobro. `installments` y `adminFee` son los del slot del usuario.
- **Precio congelado (COPAYNI-55):** el precio es el que el miembro aceptó al unirse, guardado con la membresía. Un cambio posterior de `SLOT_*` o `ADMIN_FEE_*` no lo altera. Las membresías anteriores a COPAYNI-55 no lo tienen guardado y se siguen cotizando con la configuración vigente.
- **`expelled`:** `true` si el usuario fue expulsado por impago de ese círculo (COPAYNI-57). La app lo muestra en Finalizados con la etiqueta "Expulsado".
- **`visibility`** (COPAYNI-160): `public` o `private`. Aquí sí viaja —y no en `recommended`— porque es la lista de **mis** juntas: el miembro ya está dentro, y la app necesita distinguir la junta a la que lo invitaron de una del pool público. Las juntas anteriores a la columna son `public`, que es lo que eran: antes no había forma de abrir una que no entrara en el carrusel y en el emparejamiento.
- `nextCursor: null` indica que no hay más páginas. El orden es estable aunque dos uniones tengan la misma fecha (se desempata por id).

| Error              | HTTP | Cuándo                                                                                                |
| ------------------ | ---- | ----------------------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR` | 400  | `status` ausente o inválido, `limit` fuera de rango, o `cursor` inválido (`details.cursor: invalid`). |

## `GET /v1/me/circles/:circleId`

**Estado:** implementado (COPAYNI-88, diseño D8 aprobado). El detalle de un círculo para uno de sus **miembros vigentes**: pozo, progreso, su turno y su cuota, la próxima cuota que debe y los turnos.

```json
{
  "circleId": "6f1c…",
  "state": "contributing",
  "payout": { "amount": 3000000, "currency": "PEN" },
  "months": 10,
  "turnCount": 10,
  "cadence": "monthly",
  "visibility": "public",
  "originatedByMe": false,
  "unit": "Mes",
  "startsOn": "2026-11",
  "startsOnDate": "2026-11-01",
  "endsOn": "2027-08",
  "currentPeriod": "2027-01",
  "currentMonth": 3,
  "currentTurn": 3,
  "position": 4,
  "payoutPeriod": "2027-02",
  "type": "lowest_fees",
  "installments": [{ "amount": 336000, "currency": "PEN" }],
  "netPayout": { "amount": 3000000, "currency": "PEN" },
  "retention": { "amount": 600000, "currency": "PEN" },
  "nextDue": {
    "installmentId": "a3d2…",
    "period": "2027-01",
    "dueOn": "2027-01-01",
    "amount": { "amount": 336000, "currency": "PEN" },
    "status": "pending"
  },
  "turns": [
    {
      "position": 1,
      "turn": 1,
      "period": "2026-11",
      "payoutOn": "2026-11-01",
      "memberName": "María R.",
      "isMe": false,
      "status": "paid"
    },
    {
      "position": 4,
      "turn": 4,
      "period": "2027-02",
      "payoutOn": "2027-02-01",
      "memberName": "Ana P.",
      "isMe": true,
      "status": "upcoming"
    }
  ]
}
```

### Turnos con su fecha real (COPAYNI-117)

- `turn` es el **ordinal** del turno (1..`turnCount`) y es lo que lo identifica. `period` sigue siendo su mes, pero fuera de la cadencia mensual el mes no identifica un turno: en una junta semanal hay cuatro o cinco turnos en el mismo mes.
- `payoutOn` es el día real en que ese turno cobra el pozo, calculado por `TurnSchedule` en el servidor. **La app lo muestra tal cual y no deriva fechas de los meses**: con tres cadencias, cualquier aritmética de calendario en el cliente se desvía de la del servidor.
- `cadence` y `unit` (`Mes`, `Quincena`, `Semana`) permiten etiquetar el turno en la unidad que corresponde: «Semana 3 · 18 nov», no «mes 3». El formato de la fecha lo decide la app con su locale (COPAYNI-17); el servidor la envía en ISO.
- `turnCount` es cuántos turnos tiene la junta. Se llama así, y no `turns`, porque ese nombre ya lo ocupa la lista. `months` es su alias y lo lee la app publicada.
- `currentTurn` es el turno en curso. `currentMonth` es su alias y **solo** coincide en cadencia mensual, así que la app nueva usa `currentTurn`.
- El estado de cada turno (`paid`, `current`, `upcoming`, `vacant`) se calcula **por turno**, no por mes: antes, cobrar el primer turno de una junta semanal habría marcado como cobrados los cuatro turnos de ese mes.

| Campo                            | Notas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`                          | Estado del ciclo: `collecting`, `approving`, `contributing`, `paused`, `cancelled` o `finished`.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `currentPeriod` / `currentMonth` | Mes en curso (`YYYY-MM`) y su número (1 a `months`); `null` si el círculo no empezó.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `position` … `retention`         | El precio del turno del usuario, como en `GET /v1/me/circles`.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `visibility`                     | `public` o `private` (COPAYNI-160). Lo ve un miembro vigente, que ya está dentro: este endpoint no es un camino de descubrimiento. Las juntas anteriores a la columna son `public`.                                                                                                                                                                                                                                                                                                                                        |
| `originatedByMe`                 | Si esta junta la abrió quien pregunta (COPAYNI-161). Es lo que decide si la app le ofrece las invitaciones: en una privada **solo invita quien la abrió**, ningún otro miembro. Es un booleano y no el identificador de quien la abrió, porque eso es lo único que el cliente necesita y mandar el id le daría a cada miembro el de otra persona sin que nada de la pantalla lo use. Sin el campo, la app tendría que ofrecer «Invitaciones» a todos los miembros de una privada y dejar que el 403 explicara el callejón. |
| `nextDue`                        | La próxima cuota que debe **en este círculo** (para pagarla con `POST /v1/me/installments/:id/pay`); `null` si no debe.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `turns`                          | Un turno por mes. `memberName` es el nombre abreviado ("María R.") por privacidad (L3): nunca el email ni el teléfono; `null` si el turno está vacante o el miembro no registró su nombre. `status`: `paid` (ya cobró), `current` (cobra este mes), `upcoming` o `vacant` (sin miembro: un expulsado o un turno sin llenar).                                                                                                                                                                                               |

Errores: **404** `CIRCLE_NOT_FOUND` si no existe o el usuario no es miembro vigente (un expulsado tampoco lo ve). **401** sin token.

## Ciclo mensual (COPAYNI-56)

No es un endpoint: lo ejecuta la tarea diaria `node dist/jobs/circle-cycle.js` (docs/architecture.md, sección 6). Sigue el workflow ROSCA del PO (pending-scope §3.1):

| Estado guardado | Significado                                                                                                                                                  | Paso del workflow                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `collecting`    | Reúne miembros; todavía no llegó su mes de inicio                                                                                                            | Collecting Applications                               |
| `contributing`  | Mes en curso: se cobran las cuotas                                                                                                                           | Contributing                                          |
| —               | Al cerrar el mes, en la misma ejecución: se verifica que todas las cuotas estén pagadas, se elige a quien tiene el turno del mes y se le paga el payout neto | Checking, Setting Receiver, Distributing, Distributed |
| `finished`      | Pagó el último payout                                                                                                                                        | Finished                                              |
| `paused`        | Detenido por el admin general (COPAYNI-61)                                                                                                                   | Paused                                                |

- **Inicio:** el primer día del mes de inicio, solo si **todos los turnos están ocupados**. Se abre una cuota por miembro con el precio congelado al unirse (COPAYNI-55). Si faltan miembros, el círculo no empieza ni cobra: sigue en `collecting` y registra `circles.cycle.start_approval_required` (con `members` y `missing`) en cada ejecución. El PO decidió reducir el pozo y los integrantes con la aprobación de los miembros (R2); ese flujo es una historia pendiente.
- **Vencimiento:** cada cuota vence el día `CIRCLE_INSTALLMENT_DUE_DAY` de su mes (por defecto 1; R19, provisional). Desde ese día se cobra; si el cobro falla, queda `overdue` y se reintenta cada día durante la gracia.
- **Impago (COPAYNI-57, pending-scope §3.1):** ver la sección siguiente.
- **Cierre del mes:** solo cuando todas sus cuotas están pagadas. El payout es el `netPayout` del miembro que tiene el turno. Si el turno está libre, no hay payout y se registra `circles.cycle.payout_unassigned`; el destino de ese pozo llega con COPAYNI-58 y 59.
- **Puesta al día:** si la tarea no corrió varios días, procesa todos los meses vencidos.
- **Pagos:** por los puertos `ContributionsPort` y `DisbursementsPort`, idempotentes por cuota y por (círculo, mes). Hasta tener pasarela (D1, COPAYNI-34) solo existe el adaptador `fake`, prohibido en production.
- **Auditoría:** eventos `circles.cycle.started`, `installment_paid`, `installment_overdue`, `member_expelled`, `payout_disbursed`, `payout_unassigned`, `finished`, `failed`, `refund_paid`, el resumen `circles.cycle.run`, `circles.debt_settled`, `circles.fund.covered`, `circles.fund.pot_returned`, `circles.cycle.payout_reduced`, `circles.cycle.start_approval_required`, `circles.cycle.replacement_admitted` y `guarantee_fund.*`.
- **Tablas:** `circles.cycle_state` y `circles.current_period`, `circle_installments` (única por círculo, turno y mes), `circle_payouts` (única por círculo y mes) y `circle_expulsions` (única por círculo y miembro).

### Impago (COPAYNI-57)

Reglas del PO (pending-scope R3 y §3.1) con los valores propuestos en R18, todos parametrizables:

| Regla          | Comportamiento                                                                                                                                                                                                                                                                                                     | Variable (por defecto)                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Gracia         | Días corridos desde el vencimiento, en `BUSINESS_TIME_ZONE`. Con vencimiento el día 1 y 3 días, el último día para pagar es el 4                                                                                                                                                                                   | `DELINQUENCY_GRACE_DAYS` (3)                           |
| Expulsión      | El día siguiente a la gracia, **antes** de reintentar el cobro: un pago que llega tarde no la evita. La cuota pasa a `defaulted`, el miembro sale del ciclo (no se le abren más cuotas) y su turno queda libre. El mes cierra igual y quien cobra recibe el payout completo; el fondo cubre esa cuota (COPAYNI-58) | —                                                      |
| Cargo por mora | Porcentaje de la cuota impaga, cobrado una vez. Legal debe validar el tope                                                                                                                                                                                                                                         | `LATE_FEE_BPS` (300 = 3 %)                             |
| Deuda          | Si todavía no cobró: la cuota impaga. Si ya cobró: todas sus cuotas desde ese mes hasta el final, como el ejemplo de §3.1. Más el cargo por mora                                                                                                                                                                   | —                                                      |
| Bloqueo        | Con una deuda abierta, `POST /v1/circles/join` responde `MEMBER_BLOCKED`. Un reintento de una unión anterior sigue respondiendo la unión                                                                                                                                                                           | —                                                      |
| Desbloqueo     | Automático al saldar la deuda (`SettleMemberDebtUseCase`). Lo invocará la confirmación del pago de la pasarela (D1, COPAYNI-34); hoy no hay forma de pagar desde la app                                                                                                                                            | —                                                      |
| Devolución     | Solo si no cobró: lo pagado menos la penalidad. Se registra y se paga al cerrar el círculo (COPAYNI-58)                                                                                                                                                                                                            | `EXPULSION_REFUND_PENALTY_BPS` (500 = 5 %, mínimo 5 %) |

#### Gracia y mora por cadencia (COPAYNI-111, valores de COPAYNI-102)

Decisión del PO del 27/11/2026. El criterio es **igualar la carga anual**, no el porcentaje por cuota: la mensual cobra 300 bps doce veces al año, 3.600 bps anuales sobre el mismo capital. Mantener 300 bps en semanal serían 15.600 al año, cuatro veces más, sin que nadie lo hubiera decidido. La gracia guarda la misma proporción del ciclo que los 3 días de la mensual.

| Cadencia   | Ciclo   | Gracia | Cargo por mora  | Ocasiones al año |
| ---------- | ------- | ------ | --------------- | ---------------- |
| `monthly`  | 30 días | 3 días | 300 bps (3 %)   | 12               |
| `biweekly` | 14 días | 2 días | 140 bps (1,4 %) | 26               |
| `weekly`   | 7 días  | 1 día  | 70 bps (0,7 %)  | 52               |

- Los valores de la mensual son `DELINQUENCY_GRACE_DAYS` y `LATE_FEE_BPS`, que **no cambian**. Los de las otras van en `DELINQUENCY_GRACE_DAYS_BY_CADENCE` y `LATE_FEE_BPS_BY_CADENCE`, con estos valores por defecto.
- Una cadencia habilitada sin sus valores **no arranca**: no caen en los de la mensual en silencio. La gracia tiene que ser más corta que el ciclo, o se solaparía con la cuota siguiente.
- Quedan fijados en el contrato y el pagaré que se firman (COPAYNI-119), así que un cambio posterior de configuración no altera lo ya firmado.

- **Solo se expulsa por una cuota que tuvo un intento de cobro fallido.** Si la tarea no corrió y la cuota nunca se intentó cobrar, se intenta primero y, si falla, se expulsa en la ejecución siguiente: una caída del sistema no expulsa a nadie sin intento de cobro.
- El turno libre del expulsado se maneja como cualquier turno libre (`payout_unassigned`); el reemplazo llega con COPAYNI-59.
- El débito automático con reintentos en los días 0, 1 y 3 (R18) llega con D1: hoy se reintenta cada día de la gracia.

### Reemplazo del turno (COPAYNI-59)

Al expulsar a un miembro que todavía no cobró, su turno queda **vacante** y lo puede tomar un miembro nuevo (pending-scope §3.1, R17):

- **Ventana:** se ofrece hasta el **día anterior** al vencimiento de cada mes. Antes, quien la toma paga la cuota de ese mes; desde el vencimiento, empieza el mes siguiente y el fondo cubre el mes en curso. Deja de ofrecerse desde el vencimiento de su mes de cobro: ese pozo vuelve al fondo.
- **Puesta al día:** las cuotas base de los meses ya transcurridos, repartidas en partes iguales entre sus cuotas hasta su mes de cobro, igual que el fee y las Admin Fees (`SlotPricing.replacementQuote`). Las cuotas de los meses anteriores a su ingreso son cero. Se congela con la membresía (`price.catchUp`) y, al cobrarse, va al fondo (`collection`).
- **Mismas reglas de unión:** el límite mensual se valida con las cuotas que incluyen la puesta al día, y aplica la regla de confianza del tipo de turno (COPAYNI-60).
- **Concurrencia:** el turno es único entre quienes siguen en el círculo (índice parcial `uq_circle_memberships_position`). La unión toma el bloqueo del ciclo, así que no se intercala con la tarea diaria. Si dos usuarios toman la misma vacante, el segundo recibe `SLOT_TAKEN`.
- **Ciclo:** si alguien toma la vacante después de abrirse el mes, la tarea diaria le abre la cuota de ese mes (`circles.cycle.replacement_admitted`). En su mes de cobro recibe el payout completo.
- **Caso de §3.1:** si un nuevo toma el turno 7 en el mes 6, el fondo cubre solo el mes 5, recibe 15.000 de puesta al día y termina en +600. Quien tomó el turno cobra 30.000 en el mes 7. Hay un test para ese caso.

### Pausa (COPAYNI-61)

Solo el **admin general** (`super_admin`) pausa y reanuda un círculo en curso, con motivo obligatorio (pending-scope §3.1). Es la primera ruta de la API de administración ([backoffice-plan.md](../backoffice-plan.md)):

| Ruta                                      | Cuerpo                | Respuesta (`data`)                                 |
| ----------------------------------------- | --------------------- | -------------------------------------------------- |
| `POST /admin/v1/circles/:circleId/pause`  | `{ "reason": "..." }` | `{ circleId, state, changed, startsOn, endsOn }`   |
| `POST /admin/v1/circles/:circleId/resume` | `{ "reason": "..." }` | Igual; `startsOn` y `endsOn` ya corridos si aplica |

- **Acceso:** token del personal (no el de la app), rol `super_admin` y autenticación de hace menos de `STAFF_STEP_UP_MAX_AGE_SECONDS` (300 por defecto). Sin token o con uno viejo, `401`; sin el rol, `403`. La identidad del personal llega con la fase 1 del back-office: hasta entonces la API rechaza todo con `401` (`UnconfiguredStaffAuthenticator`). Las rutas `/admin` no deben publicarse en el ALB público (BO8).
- **Idempotente:** pausar un círculo pausado (o reanudar uno en curso) responde `changed: false` y no genera otro evento.
- **Efectos:** mientras está pausado, la tarea diaria no lo avanza: no corren vencimientos, cobros, expulsiones ni payouts. Al reanudar:
  - en el mismo mes, una cuota impaga que vencía durante la pausa vence el día en que se reanuda, y una que ya estaba en gracia se corre los días de la pausa;
  - si la pausa pasó a otro mes, el calendario se corre esa cantidad de meses (`startsOn`, `endsOn` y el mes en curso), y las cuotas del mes en curso pasan al mes nuevo, sin vencer antes del día en que se reanuda.
- **Auditoría:** cada cambio queda en `circle_admin_events` (solo inserción) con el actor, el motivo, el antes y el después, en la misma transacción que el cambio, y en el log como `circles.admin.paused` o `circles.admin.resumed`. Los avisos a los miembros y a los demás `super_admin` llegan con las notificaciones del back-office.
- **Errores:** `VALIDATION_ERROR` (motivo vacío o `circleId` que no es UUID), `CIRCLE_NOT_FOUND` e `INVALID_CYCLE_TRANSITION` (422: el círculo no está en curso ni pausado).

### Fondo de garantía (COPAYNI-58)

Fondo propio decidido por el PO (R16), con un **registro contable de doble entrada** (`ledger_transactions` y `ledger_entries`):

- **Solo inserción.** La base de datos rechaza editar, borrar o vaciar movimientos; una corrección es otro movimiento.
- **Cuadre.** Cada movimiento cuadra al confirmar la transacción: al menos dos asientos, una moneda, suma cero.
- **Idempotencia.** Hay un movimiento por clave, así que repetir un mes no duplica nada.

**Cuentas:** `circle_pot`, `guarantee_fund`, `operator`, `member_payable`, `refunds_payable` y `external`.

**Al cerrar cada mes** (`settlePeriod`), con el fondo bloqueado para que dos círculos no gasten el mismo saldo:

| Paso                           | Movimiento                                                                                                                     | Regla (pending-scope §3.1) |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| Cuotas pagadas                 | `collection`: la cuota base al pozo; el resto (fee y Admin Fees del slot, menos su descuento) a `operator`                     | —                          |
| Falta la cuota de un expulsado | `coverage`: el fondo cubre lo que falta para el payout completo, con el saldo que tiene                                        | 5                          |
| Quien cobra                    | `payout` y `fund_contribution`: `GUARANTEE_FUND_FEE_SHARE_BPS` de sus Admin Fees va al fondo (25 % por defecto)                | R16                        |
| El fondo no alcanzó            | El payout se reduce, se registra `circles.cycle.payout_reduced` y `fund_debt_to_member` deja al fondo debiéndole la diferencia | 7                          |
| Turno sin quien cobre          | `pot_returned`: el pozo entero vuelve al fondo                                                                                 | 6                          |
| Lo que sobra en el pozo        | `operator_residual`: el pozo siempre cierra en cero                                                                            | —                          |

- **Sin turnos vacíos desde el inicio:** el fondo solo cubre la vacante de un expulsado; un círculo incompleto no empieza (R2).
- **Invariante:** el pozo pagado es igual a las cuotas cobradas más la cobertura. En el caso de §3.1 (30.000 en 10 meses, expulsado en el turno 7 después de 4 cuotas, sin reemplazo), el fondo termina en +600; hay un test para ese caso.
- **Al terminar el círculo:** la devolución al expulsado antes de su turno se registra en tres movimientos (`refund_due`, `penalty` y `refund_paid`) y se paga por `DisbursementsPort.refund`.
- **Deuda saldada:** lo recuperado (lo vencido más el cargo por mora) vuelve al fondo (`debt_recovered`), en la misma transacción que el desbloqueo.
- **Movimientos manuales:** capital semilla (`seed_capital`) y correcciones (`adjustment`), siempre con motivo (`RecordFundMovementUseCase`). Los usará el back-office; el monto del capital semilla lo decide el PO (escenarios en pending-scope §3.1).
- **Alerta de saldo mínimo:** al final de la tarea diaria, si el saldo de una moneda no cubre `GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE` cuotas base por círculo en curso (2 por defecto), se emite el log `guarantee_fund.below_minimum` y la métrica `ayni.guarantee_fund.below_minimum`. Los gauges `ayni.guarantee_fund.balance` y `ayni.guarantee_fund.minimum` se emiten siempre.

## Valores pendientes (pending-scope M6, R5 y R15)

El adaptador falso usa los valores del Figma como provisionales:

- Payout de 3.000 a 120.000 en saltos de 500.
- Ahorro de hasta 1.000.000.
- Sin límite del usuario (se puede simular con la opción `userPayoutLimit`).
- Slots con los mismos parámetros provisionales que el backend (R1, variables `SLOT_*` y `ADMIN_FEE_*`): 25 % Fastest con fee de hasta el 10 % del payout, 25 % Highest con descuento de hasta el 5 %, y el círculo empieza el mes siguiente. Las opciones `takenPositions` y `take(position)` simulan slots ocupados.

## Inicio de un círculo incompleto (COPAYNI-62)

Si llega el mes de inicio y faltan miembros, el círculo pasa a `approving` y la tarea diaria propone reducirlo. El fondo de garantía no cubre turnos que nunca se llenaron (R2).

**Decidido por el PO:** se avisa de la reducción y se pide aprobar el inicio.

**Supuestos pendientes de confirmar (pending-scope R2):**

- Se mantiene la cuota base y baja el pozo: miembros × cuota base.
- Los turnos conservan su orden relativo, sin huecos. El miembro no elige otro.
- El círculo no se reabre a miembros nuevos antes de reducirlo.
- Hay `CIRCLE_START_APPROVAL_DAYS` días (7) para responder. Quien no responde se cuenta como retirado.
- Si alguien sale, se abre una **ronda nueva** con los que quedan y sus condiciones nuevas: nadie empieza con condiciones que no aceptó.
- Con menos de 2 miembros, el círculo se cancela: `cancelled`, sin cuotas ni pagos.
- Si al empezar ya pasó el vencimiento del mes, el calendario se corre un mes.
- Los precios se recalculan con las reglas vigentes y se congelan al empezar.

Los descuentos de referidos ya aplicados a una membresía no se trasladan al precio nuevo: pendiente de definir. El aviso es la propuesta en la app, porque todavía no hay notificaciones (D6).

| Método y ruta                                           | Cuerpo      | Respuesta   | Errores                                                                                                                                         |
| ------------------------------------------------------- | ----------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/me/circles/start-proposals`                    | —           | `{ items }` | `UNAUTHORIZED` (401)                                                                                                                            |
| `POST /v1/me/circles/:circleId/start-proposal/accept`   | `{ round }` | 204         | `VALIDATION_ERROR` (400), `START_PROPOSAL_NOT_FOUND` (404), `START_PROPOSAL_CHANGED` (409), `START_PROPOSAL_EXPIRED` y `SLOT_NOT_ALLOWED` (422) |
| `POST /v1/me/circles/:circleId/start-proposal/withdraw` | `{ round }` | 204         | `VALIDATION_ERROR` (400), `START_PROPOSAL_NOT_FOUND` (404), `START_PROPOSAL_CHANGED` (409), `START_PROPOSAL_EXPIRED` (422)                      |

Cada ítem trae `circleId`, `round`, `current` y `proposed` (`payout`, `baseInstallment`, `months`), `position`, `slotType`, `netPayout`, `firstInstallment`, `totalPaid`, `respondBy` y `decision` (`accepted`, `withdrawn` o `null`).

- **Ronda:** cada ronda nueva (cuando alguien sale) incrementa `round`. La respuesta trae la ronda que vio el miembro; si ya cambió, responde `START_PROPOSAL_CHANGED` (409) y la app carga las condiciones nuevas. Así nadie acepta un pozo o un turno que no vio.
- Se puede cambiar de opinión hasta el plazo.
- Aceptar vuelve a validar la regla de confianza con el turno nuevo (COPAYNI-60). Quien no puede tomarlo solo puede retirarse.
- Retirarse no tiene penalidad: nada se cobró todavía.
- Eventos de auditoría en el log: `circles.cycle.start_proposed`, `circles.cycle.start_response`, `circles.cycle.started` y `circles.cycle.cancelled`.
