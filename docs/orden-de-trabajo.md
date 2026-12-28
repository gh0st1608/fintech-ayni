# Orden de trabajo para cerrar el ciclo de desarrollo y pruebas — Ayni

Al **28 de diciembre de 2026**.

Este documento ordena los **18 tickets abiertos de implementación y decisión** (COPAYNI-180 a
COPAYNI-197) en el orden en que conviene atacarlos para cerrar el ciclo de desarrollo, cerrar el de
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

Los otros diez son trabajo de construcción y suman **51 puntos**. Meter unas y otras en la misma cola
bloquea la cola entera.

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

---

## 2. El orden, en seis olas

Las olas 0 y 0b corren **desde hoy y en paralelo** con todo lo demás. Las demás son secuenciales
entre sí solo en la medida en que lo dicen sus dependencias.

| Ola | Tickets | Puntos | Por qué ahí |
| --- | --- | --- | --- |
| **0 · trámites** | COPAYNI-190, COPAYNI-185, COPAYNI-193 | 2 | Camino crítico real, y no es desarrollo |
| **0b · una sesión de decisión** | COPAYNI-181, 183, 184, 194, 195, 196 y la mitad de 182 | — | Seis decisiones se responden en una reunión |
| **1 · afilar el hacha** | COPAYNI-192 | 5 | Multiplica la capacidad de probar todo lo demás |
| **2 · el riel del dinero** | COPAYNI-187 → COPAYNI-197, COPAYNI-188 | 13 + 8 | Es lo que cierra el ciclo |
| **3 · dominio puro** | COPAYNI-180, 182, 186 | 16 | Sin dependencias externas: llena la espera |
| **4 · build nativo** | COPAYNI-191 (+ COPAYNI-178) | 5 | Comparten el montaje más caro |
| **5 · al final** | COPAYNI-189 | 5 | No bloquea probar, y su otra mitad espera a Legal |

### Ola 0 — arrancar los relojes de terceros (hoy, y no es código)

Lo que no depende de nosotros se pide primero. Es lo contrario del instinto, porque son tareas
aburridas de trámite y se dejan para el final.

- **COPAYNI-190 — salir de los sandbox de OTP.** La verificación del dominio en SES y, sobre todo, el
  **registro de identidad de SMS para Perú** dependen de un operador externo y son el plazo más largo
  de todo el proyecto. Si esto se empieza tarde, bloquea una app por lo demás terminada. **Es el
  camino crítico y es puro trámite.**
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
| Registrarse con un teléfono o correo no verificado | **COPAYNI-190** | `OTP_DEV_CODE=1234` |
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
| Construcción (los 10 de los 17 con puntos) | 180, 182, 186, 187, 188, 189, 190, 191, 192, 193 | **51** |
| Lo que cierra el ciclo y no estaba | 197 | **8** (provisional) |
| Decisiones de Legal, PO y Finanzas | 181, 183, 184, 185, 194, 195, 196 | — |

**Total de construcción: 59 puntos**, con el supuesto de que COPAYNI-187 elige el camino manual. Si
elige un agregador, COPAYNI-197 hay que reestimarlo al alza por integración, webhooks y conciliación.
Confianza media en el conjunto; baja en COPAYNI-197 hasta que el spike se resuelva.

Lo que **no** está en este total, porque no es esfuerzo del equipo: los plazos de terceros de la ola
0, que son el camino crítico.
