# Orden de trabajo para cerrar el ciclo de desarrollo y pruebas — Ayni

Al **29 de diciembre de 2026**. Revisado el 28/12 tras la decisión del PO sobre el OTP (§1.4) y el
29/12 al elegir el camino de menor coste para el SMS (§1.5).

Este documento ordena los **22 tickets abiertos de implementación y decisión** (COPAYNI-180 a
COPAYNI-201) en el orden en que conviene atacarlos para cerrar el ciclo de desarrollo, cerrar el de
pruebas y poder probar el producto contra proveedores reales.

Nace de [decisiones-pendientes.md](decisiones-pendientes.md) y de
[pending-scope.md](pending-scope.md), que dicen **qué** falta. Este dice **en qué orden** y, sobre
todo, **por qué ese orden y no el instintivo**.

El orden es una recomendación del equipo técnico. La prioridad de negocio la fija el PO.

---

## 1. Tres cosas que hay que ver antes de ordenar nada

### 1.1 Los 17 tickets no son una sola cola: son dos

De los 17 creados el 21/12/2026, **siete no los puede cerrar el equipo de desarrollo**. Son
decisiones de Legal, Finanzas y el PO: COPAYNI-181, 183, 184, 185, 194, 195 y 196. Lo único que el
equipo puede hacer con ellas es preguntarlas y esperar.

Los otros diez son trabajo de construcción y suman **49 puntos** —eran 51 hasta que COPAYNI-190 se
redujo el 28/12 al salir el SMS a un ticket aparte—. Meter unas y otras en la misma cola bloquea la
cola entera.

### 1.2 El ciclo no lo cierra ninguno de los 17: lo cierra COPAYNI-197

Esta es la razón de que exista este documento. Al verificar el código el 28/12/2026 quedó claro que
**el pozo no se puede pagar con un proveedor real**, y que eso no era un ticket de los 17.

Lo que sí existe, y conviene decirlo primero porque la costura ya está puesta:

| Pieza | Dónde | Estado |
| --- | --- | --- |
| Puerto de salida `DisbursementsPort` | `circles/application/ports/cycle-payments.port.ts` | Existe, con su idempotencia documentada |
| Llamada desde el ciclo | `advance-circle-cycles.use-case.ts:381-383` | Cableada, con su evento `payout_disbursed` |
| Cálculo y registro del payout | `domain/entities/circle-cycle.ts:779-801` | Existe, con su asiento contable |
| Persistencia del desembolso | `typeorm-circle-cycle.repository.ts:371` | Existe |

Lo que falta es **el adaptador que mueva el dinero**. De los tres que hay, ninguno sirve en
producción: `FakeCyclePayments` devuelve éxito sin pagar nada y la validación de configuración
prohíbe `CIRCLE_PAYMENTS_ADAPTER=fake` en `production`; `UnconfiguredCyclePayments` rechaza; y
`GatewayCyclePayments.disburse()` **rechaza siempre** con «Sin riel de payouts: Mercado Pago no cubre
transferencias en Perú». Tampoco hay un adaptador manual: el catálogo solo admite `fake` y `gateway`,
así que hoy ni siquiera se puede registrar a mano un pozo ya transferido.

**La consecuencia es peor de lo que parece.** `withLock` envuelve el avance del círculo en una
transacción. Con el adaptador real: el mes se cobra, `closePeriod` liquida el periodo y mueve el
fondo, `disburse()` lanza, y **la transacción entera hace rollback**. El círculo se cuenta en
`failed` y la corrida del día siguiente vuelve a fallar igual. La junta no queda a medio cerrar —eso
está bien resuelto— pero **se atasca indefinidamente en su primer turno de cobro**, con las cuotas
cobradas y el pozo sin pagar. La devolución al expulsado va por el mismo riel y está igual de
bloqueada.

Eso es **COPAYNI-197**, creado el 28/12/2026 y bloqueado por COPAYNI-187. Es el ticket que cierra el
ciclo, y por eso el spike va temprano aunque solo sea un spike.

### 1.3 Hoy ya se puede probar casi todo

Es fácil creerse bloqueado sin estarlo. Con `OTP_DEV_CODE=1234`, `KYC_PROVIDER=simulated`,
`PUSH_PROVIDER=fake`, `CIRCLE_PAYMENTS_ADAPTER=fake` y Mercado Pago en sandbox, **toda la app
funcional es probable hoy**, pozo incluido.

Lo que los tickets desbloquean no es «poder probar», es **poder probar contra proveedores reales**,
que es un hito distinto y posterior. Conviene no confundirlos al planificar: el ciclo de pruebas
funcionales no espera a nadie.

### 1.4 La decisión del OTP del 28/12 añadió dos tickets, y acortó el plazo más largo de la ola 0

Este documento nació diciendo que COPAYNI-190 era el camino crítico, porque el registro de la
identidad de SMS para Perú dependía de un operador. Ese mismo día se verificó contra la documentación
de AWS que **en Perú no hay sender ID ni long code**: la única identidad de origen dedicada posible es
un **short code**, que tarda 8–12 semanas, no tiene SLA y empieza a cobrarse desde que se inicia la
solicitud. El sandbox de SMS no sirve de atajo, porque verificar un número de destino real exige un
originador ya activo.

**El PO decidió lanzar solo con correo.** Eso parte COPAYNI-190 en dos y añade un tercer ticket que
salió al revisar el código:

| Ticket | Qué es | Puntos |
| --- | --- | --- |
| COPAYNI-190 | Solo el correo: salir del sandbox de SES. Era de 5 | **3** |
| COPAYNI-198 | El SMS por short code, fuera del camino del lanzamiento | **3** |
| COPAYNI-199 | Teléfono declarado y teléfono verificado | **8** |

**COPAYNI-199 es el que no se ve venir.** Verificar un teléfono nuevo manda el OTP a ese teléfono, así
que mientras el SMS esté apagado **nadie puede registrar su número**, ni al registrarse ni desde el
perfil. Si se lanza y no se hace nada, toda la base del lanzamiento queda sin número. Y tiene una
trampa: la firma del acuerdo (`agreements.use-cases.ts:298`) pide el destino con
`loginIdentifier('sms') ?? loginIdentifier('email')`, es decir **prefiere el SMS**, y
`loginIdentifier('sms')` devuelve hoy cualquier teléfono, verificado o no. Recoger teléfonos sin
blindar eso dejaría **sin poder firmar a quien diera su número**.

El efecto bueno es que el camino crítico de la ola 0 se acorta mucho: lo que queda ahí es la solicitud
de acceso de producción de SES, que se mide en días y la revisa AWS, no en semanas y un operador.

### 1.5 El 29/12 el PO pidió el camino de menor coste, y no pasa por AWS

Con Infobip Perú como proveedor, «menos costoso» tiene dos lecturas y las dos apuntan al mismo sitio.

**En construcción son 8 puntos** repartidos en cuatro fases —spike 2, adaptador 3, secretos 2,
encender 1— frente a los **11** de COPAYNI-198 más COPAYNI-199. Y los 8 **entregan el canal de SMS**,
mientras que los 11 construyen un rodeo para vivir sin él. Por eso el spike va primero: si responde
que sí, COPAYNI-199 se cierra sin escribir una línea y COPAYNI-198 deja de tener sentido.

**En gasto recurrente la regla es una sola:** el correo es el canal de todo, y el SMS se usa **una vez
por persona**, solo para probar que el número es suyo. A US$ 0.199 por mensaje —tarifa pública
consultada el 28/12/2026, pendiente de confirmación comercial—, eso deja el SMS en unos **$199 por
cada mil personas, una sola vez**, en lugar de unos $400 al mes que crecen con los usuarios activos.

Lo que lo haría caro es la firma del acuerdo, porque ocurre **cada vez que alguien se une a una
junta**, no una vez por persona. Hoy `agreements.use-cases.ts:298` prefiere el SMS. Invertir esa
preferencia es una línea, pero **es una decisión de negocio**, no técnica: un código al teléfono es
algo más de prueba de presencia en una firma con valor legal. Queda anotada como propuesta en
COPAYNI-89 y la resuelve el PO.

Dos tickets nuevos, y los dos de 2 puntos:

| Ticket | Qué es | Puntos |
| --- | --- | --- |
| COPAYNI-200 | Spike: ¿entrega Infobip a un celular peruano sin short code, y a qué precio? | **2** |
| COPAYNI-201 | Tope de envíos por número de destino, antes de encender cualquier SMS | **2** |

**COPAYNI-201 es el que no se ve venir, y es de dinero.** En `StartAuthenticationUseCase` el usuario
se crea **antes** de comprobar el límite y el límite se cuenta **por usuario**, así que cada número
nuevo arranca el contador en cero. Lo único que queda por encima es `RATE_LIMIT_MAX = 100` por minuto,
**por IP y por endpoint**. Con el correo eso nunca importó; con SMS a US$ 0.199 **una sola IP puede
gastar US$ 19.90 por minuto**. No es un defecto de un cambio reciente ni de un proveedor concreto:
hace falta igual con Infobip que con el short code de AWS.

---

## 2. El orden, en seis olas

Las olas 0 y 0b corren **desde hoy y en paralelo** con todo lo demás. Las demás son secuenciales
entre sí solo en la medida en que lo dicen sus dependencias.

| Ola | Tickets | Puntos | Por qué ahí |
| --- | --- | --- | --- |
| **0 · trámites** | COPAYNI-200, COPAYNI-190, COPAYNI-198, COPAYNI-185, COPAYNI-193 | 10 | Camino crítico real, y casi nada es desarrollo |
| **0b · una sesión de decisión** | COPAYNI-181, 183, 184, 194, 195, 196 y la mitad de 182 | — | Seis decisiones se responden en una reunión |
| **1 · afilar el hacha** | COPAYNI-192 | 5 | Multiplica la capacidad de probar todo lo demás |
| **2 · el riel del dinero** | COPAYNI-187 → COPAYNI-197, COPAYNI-188 | 13 + 8 | Es lo que cierra el ciclo |
| **3 · dominio puro** | COPAYNI-180, 182, 186, 201, 199 | 26 | Sin dependencias externas: llena la espera |
| **4 · build nativo** | COPAYNI-191 (+ COPAYNI-178) | 5 | Comparten el montaje más caro |
| **5 · al final** | COPAYNI-189 | 5 | No bloquea probar, y su otra mitad espera a Legal |

### Ola 0 — arrancar los relojes de terceros (hoy, y no es código)

Lo que no depende de nosotros se pide primero. Es lo contrario del instinto, porque son tareas
aburridas de trámite y se dejan para el final.

- **COPAYNI-190 — salir del sandbox de SES.** Tres puntos, todos de trámite: comprobar
  `ProductionAccessEnabled`, pedir el acceso de producción, verificar que los tres CNAME de DKIM y el
  `_dmarc` resuelven, y subir la cuota. **No queda nada que programar.** Sigue siendo lo primero,
  porque sin OTP no hay registro y sin registro no hay nada, pero ya no es un plazo de semanas.
- **COPAYNI-200 — el spike de Infobip, y va antes que el short code.** Dos puntos, uno o dos días, y
  **cuesta cero**: la prueba gratuita de Infobip da 14 días y 15 mensajes a números verificados, que es
  justo lo que el sandbox de AWS no puede dar. Responde cinco preguntas —si entrega sin short code, qué
  remitente se ve, cuánto tarda, si llega en los cuatro operadores y cuál es la tarifa real por
  escrito—. **Ninguna fase posterior empieza hasta que este responda que sí.**
- **COPAYNI-198 — el short code peruano, ahora en espera.** Tres puntos de gestión y **8–12 semanas sin
  SLA**, con el cargo corriendo desde que se inicia la solicitud. Por eso mismo **no debe iniciarse
  hasta que COPAYNI-200 responda**: si Infobip entrega, este trámite deja de tener sentido y el cargo
  habría empezado a correr para nada. Sigue en `should` y no en `must`, y lo primero del ticket no es
  técnico, es **autorizar el gasto**.
- **COPAYNI-185 — enviar L1 a L4 a Legal.** Marco regulatorio, KYC/AML, datos y textos. Además
  bloquea COPAYNI-186, así que cuanto antes entre, antes se destraba.
- **COPAYNI-193 — congelar el Figma heredado y publicar la biblioteca.** Dos puntos, y solo necesita
  a quien tenga permisos en Figma. No consume capacidad de desarrollo.

### Ola 0b — una sola sesión con el PO y Finanzas

Seis de las siete decisiones se responden en una reunión: ninguna cuesta más de unos minutos y todas
llevan propuesta escrita en [decisiones-pendientes.md](decisiones-pendientes.md).

COPAYNI-181 (cómo se garantiza la deuda de quien ya cobró), COPAYNI-183 (recálculo del aporte al
fondo si bajan las Admin Fees), COPAYNI-184 (quién absorbe la comisión de cobranza), COPAYNI-194
(¿se traduce el back-office?), COPAYNI-195 (¿export CSV de finanzas?), COPAYNI-196 (ratificar R8, R10
y R15) y la mitad de decisión de COPAYNI-182 (USD).

**COPAYNI-194 caduca.** Si la respuesta es «sí se traduce», cada pantalla nueva del back-office que
se construya mientras tanto encarece la respuesta. Es la única de las seis con coste por esperar.

### Ola 1 — afilar el hacha antes de cortar

**COPAYNI-192 — crash reporting y barrera de error.** Y de sus cinco puntos, **empezar por la barrera
de error**, que son dos y no dependen de nada.

Verificado: `apps/mobile` no tiene **ninguna** dependencia de crash reporting, y en `apps/mobile/src`
no hay **ningún** `ErrorBoundary` ni `setJSExceptionHandler`. Hoy un fallo de render deja pantalla en
blanco **sin traza**.

Vienen semanas de pruebas. Arreglar esto antes de empezarlas multiplica el rendimiento de todo lo que
sigue: la diferencia entre «no funciona» y «no funciona, y aquí está el stack». Por eso va antes que
trabajo más valioso en apariencia.

### Ola 2 — el riel del dinero

1. **COPAYNI-187 — spike del proveedor de payout.** Cinco puntos de investigación. Su salida
   determina el alcance de COPAYNI-197, así que es la dependencia de verdad. Si la decisión es
   «a mano al lanzar», COPAYNI-197 se desbloquea de inmediato y en su versión más barata.
2. **COPAYNI-197 — implementar el adaptador.** Ocho puntos provisionales con el supuesto del camino
   manual. Lo que hay que construir por debajo es el mismo en los dos caminos: **dar estado al
   payout** (`pendiente` → `enviado` → `acreditado` / `rechazado`) y **sacar el envío fuera de la
   transacción del cierre**, para que un fallo del proveedor no revierta un mes ya cobrado.
3. **COPAYNI-188 — salir del sandbox de Mercado Pago.** Ocho puntos. Comprueba contra el entorno real
   las tres incógnitas del contrato y los webhooks de órdenes, de lo que dependen los reintentos de
   cobro. Puede ir en paralelo a 187 y 197: es el pay-in, la mitad que sí funciona.

### Ola 3 — dominio puro, para llenar la espera

Lo que no toca a ningún tercero, y por tanto se puede hacer mientras los trámites de la ola 0 maduran.

- **COPAYNI-180 — bloquear la apertura de juntas sin respaldo del fondo y topar `member_payable`.**
  Ocho puntos, y los dos huecos de severidad **Alta** (P7 y P8). Es lo que convierte crecer más
  rápido que el fondo en pérdida corporativa.
- **COPAYNI-182 — mantener USD deshabilitado hasta tener subfondo propio en USD.** Tres puntos. El
  guardarraíl se construye aunque la decisión del PO no haya llegado.
- **COPAYNI-186 — borrar documentos de KYC al cumplir retención.** Cinco puntos. **Construirlo
  parametrizado sin esperar a L3**: así, cuando Legal responda el plazo, responder es publicar un
  parámetro y no abrir un desarrollo.
- **COPAYNI-201 — tope de envíos por número de destino.** Dos puntos. No toca a ningún tercero, pero
  **bloquea encender el SMS**, así que conviene tenerlo hecho antes de que COPAYNI-200 responda y no
  después. Reutiliza el `ThrottlerModule` y el `issuedSince` que ya existen; lo que añade es la
  dimensión que falta, el destino, más un corte global por canal y una alarma de gasto.
- **COPAYNI-199 — teléfono declarado y teléfono verificado, y puede que sobre.** Ocho puntos, y **el
  primero que hay que revisar cuando vuelva COPAYNI-200**: si Infobip entrega, el teléfono se verifica
  de verdad, el invariante «si hay teléfono, está verificado» se queda intacto y este ticket se cierra
  sin construir nada. Si el spike falla, vuelve a tener fecha límite —**antes del primer registro
  real**, porque cada día de lanzamiento sin esto son usuarios sin número que perseguir después— y
  entonces **el primer paso es blindar `loginIdentifier('sms')`**, no recoger el número: al revés se
  rompe la firma del acuerdo para quien lo dé.

### Ola 4 — lo que exige un build nativo

**COPAYNI-191 — poner el push en servicio.** Cinco puntos. Y conviene **agruparlo con COPAYNI-178**
(enlaces profundos), que no está entre los 17.

El motivo es puramente logístico: las dos necesitan un *development build* de Expo, que es el paso
que más se alarga la primera vez. Hacerlas en la misma tanda ahorra montarlo dos veces.

### Ola 5 — al final, contra el instinto

**COPAYNI-189 — poner VerificaID en servicio.** El instinto dice que el KYC va pronto porque suena a
cimiento. No lo es, por dos razones verificadas:

1. **No bloquea probar.** El KYC se queda en `simulated` y el flujo completo es probable.
2. **Su otra mitad espera a Legal.** COPAYNI-189 sirve sobre todo para subir `JOIN_PAYOUT_MAX`, y eso
   necesita COPAYNI-99, que depende de Legal.

Adelantarlo es esfuerzo que se queda esperando a otro.

---

## 3. Criterio de salida: qué necesita cada paso de la prueba real

La prueba de punta a punta que cierra el ciclo es una persona real, con un teléfono real, que se
registra, se verifica, se une a una junta, paga una cuota y cobra el pozo. Lo que falta para cada
paso:

| Paso | Lo desbloquea | Hoy |
| --- | --- | --- |
| Registrarse con un **correo** no verificado | **COPAYNI-190** | `OTP_DEV_CODE=1234` |
| Registrarse con un **teléfono** no verificado | **COPAYNI-200** → Infobip, o COPAYNI-198 *(8–12 semanas)* | `OTP_DEV_CODE=1234` |
| Que la cuenta guarde el número de quien entró por correo | **COPAYNI-199**, salvo que COPAYNI-200 lo haga innecesario | No se puede |
| Verificar identidad de verdad | COPAYNI-189 *(o seguir en manual)* | `KYC_PROVIDER=simulated` |
| Unirse a una junta y firmar el acuerdo | — | Ya funciona |
| Pagar una cuota con dinero real | **COPAYNI-188** | Sandbox de Mercado Pago |
| Recibir avisos en el celular | **COPAYNI-191** | `PUSH_PROVIDER=fake` |
| **Cobrar el pozo** | **COPAYNI-187 → COPAYNI-197** | `CIRCLE_PAYMENTS_ADAPTER=fake` |

La última fila es la que no tenía ticket hasta el 28/12/2026.

---

## 4. Dos avisos sobre la corrida de pruebas

**`npm test` del backend deja fuera las e2e.** `test` solo corre `test/unit` y `test/integration`;
las e2e van aparte con `test:e2e`. Y las dos necesitan **`DB_PORT=55433`** o jest aborta buscando el
5432. La corrida combinada con cobertura da timeouts que no son fallos reales.

**Las e2e son inestables por cestas compartidas entre archivos.** Un fallo de clave ajena al borrar
`circles` normalmente **no es el cambio que se está probando**: es colisión entre archivos de prueba.
Conviene comprobarlo antes de salir a buscar el bug.

---

## 5. Resumen de esfuerzo

No se suman puntos de historia como si fueran horas, y las decisiones no llevan puntos porque no son
esfuerzo del equipo.

| Bloque | Tickets | Puntos |
| --- | --- | --- |
| Construcción (los 10 de los 17 con puntos) | 180, 182, 186, 187, 188, 189, 190, 191, 192, 193 | **49** |
| Lo que cierra el ciclo y no estaba | 197 | **8** (provisional) |
| Lo que añadió la decisión del OTP del 28/12 | 198, 199 | **11** |
| Lo que añadió el camino de menor coste del 29/12 | 200, 201 | **4** |
| Decisiones de Legal, PO y Finanzas | 181, 183, 184, 185, 194, 195, 196 | — |

**Total de construcción: 72 puntos**, con el supuesto de que COPAYNI-187 elige el camino manual. Si
elige un agregador, COPAYNI-197 hay que reestimarlo al alza por integración, webhooks y conciliación.
Confianza media en el conjunto; baja en COPAYNI-197 hasta que el spike se resuelva.

Eran 59 hasta el 28/12. El cambio: COPAYNI-190 bajó 2 puntos al quedarse solo con el correo, y
entraron COPAYNI-198 (3) y COPAYNI-199 (8). La fila de la ola 0 de §2 decía 2 puntos y decía mal,
porque no contaba los de COPAYNI-190; ahora dice 10, con el spike incluido.

Y 68 hasta el 29/12, cuando entraron COPAYNI-200 (2) y COPAYNI-201 (2). **Este total puede bajar, no
subir:** si el spike de Infobip responde que sí, salen COPAYNI-199 (8) y COPAYNI-198 (3) y el total
queda en 61, con el canal de SMS entregado en vez de rodeado. Por eso los 4 puntos del spike y del
tope son los mejor invertidos de la lista.

Lo que **no** está en este total, porque no es esfuerzo del equipo: los plazos de terceros de la ola
0, que son el camino crítico.
