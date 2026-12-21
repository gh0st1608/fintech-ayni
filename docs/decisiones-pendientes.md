# Decisiones pendientes y propuestas recomendadas — Ayni

Al **21 de diciembre de 2026**.

Este documento reúne en un solo sitio **todo lo que está esperando una decisión**, repartido por quién
la toma, y propone una respuesta para cada una. Nace de que lo pendiente dejó de ser diseño o backlog:
al 20/12/2026 ninguna propuesta de diseño queda sin aprobar y todo lo que falta construir tiene issue.
Lo que queda es decidir.

**Las propuestas de este documento son recomendaciones, no decisiones.** Están aquí para que decidir
cueste menos que partir de cero, no para darse por aprobadas. Cada una lleva su motivo; ninguna está
aplicada al producto.

Dónde vive cada cosa:

- El detalle de cada pendiente, con su contexto: [pending-scope.md](pending-scope.md).
- El del back-office: [backoffice-plan.md](backoffice-plan.md) §11.
- Las preguntas de cada propuesta de diseño: [docs/design](design/README.md).
- El trabajo ya acotado: los issues de COPAYNI que se citan en cada fila.

## 1. El panorama en una tabla

| Grupo | Decisiones abiertas | Filas con issue | Bloquean algo construido |
| --- | --- | --- | --- |
| [Legal y cumplimiento](#2-legal-y-cumplimiento--el-único-bloqueo-con-fecha) | 16 | 15 | **Sí**: las tres cadencias y el tope de payout |
| [Riesgo y finanzas](#3-riesgo-y-finanzas) | 6 | 6 | No, pero acotan el tamaño del producto |
| [Producto](#4-producto-po) | 23 | 5 | No |
| [Back-office](#5-back-office) | 4 | 3 | **Sí**: BO2 impide usarlo con personal real |
| [Técnicas](#6-técnicas-tl) | 6 | 6 | **Sí**: T5 impide pagar el pozo |
| [Diseño y marca](#7-diseño-y-marca) | 4 | 1 | No |

**Tres cosas bloquean hoy**, y conviene no confundirlas con las otras cincuenta:

1. **CM1–CM4** (tope legal del cargo por mora) impide encender `CIRCLE_CADENCES_ENABLED`. Las tres
   cadencias están construidas y probadas desde hace semanas: lo único que falta es saber qué se
   puede cobrar.
2. **BO2** (identidad del personal) impide dar acceso al back-office a gente real.
3. **T5** (proveedor de payout) impide pagar el pozo. Es el más grave de los tres, porque sin él la
   junta no se cierra, y es el único de los diez puntos técnicos sin ninguna opción elegida.

## 2. Legal y cumplimiento — el único bloqueo con fecha

| # | Pregunta | Propuesta recomendada | Issue | Dueño |
| --- | --- | --- | --- | --- |
| **CM1** | ¿El cargo por mora es **interés moratorio** o **penalidad contractual**? | Plantearlo como penalidad contractual, que es lo que es: cargo único del 3 % sin devengo diario. De la respuesta depende que el tope del BCRP aplique siquiera | COPAYNI-102 | Cumplimiento |
| **CM2** | Si es interés, ¿cuál es la tasa máxima vigente fuera del sistema financiero, y sobre qué ventana se anualiza un cargo único? | Pedir el criterio por escrito: la igualación por cadencia solo se sostiene si la ventana es el plazo de la junta, no el atraso real | COPAYNI-102 | Cumplimiento |
| **CM3** | ¿La cooperativa está dentro o fuera del sistema financiero a este efecto? | Se solapa con L1: contestarlas juntas o la respuesta no sirve | COPAYNI-102 · COPAYNI-185 | Legal |
| **CM4** | Si el cargo excede el tope, ¿se baja, se alarga la gracia o se sustituye? | **Sustituirlo.** La retención del payout y la expulsión ya disuaden; el cargo del 3 % no es imprescindible y es el que trae el problema regulatorio | COPAYNI-102 | Cumplimiento |
| **PG1** | ¿Se requiere mérito ejecutivo, o basta un reconocimiento de deuda firmado? | Con el tope en 6.000 PEN, **basta el reconocimiento de deuda**: perseguir 4.200 PEN cuesta más que lo que se recupera. Mérito ejecutivo solo cuando suba el tope | COPAYNI-99 | Legal |
| **PG2** | Si se requiere: ¿papel, firma digital IOFE o pagaré electrónico vía CAVALI? | Diferirlo hasta que PG1 lo exija. A 15–20 PEN por firma, firmar cada unión es material frente a la exposición | COPAYNI-99 | Legal |
| **PG3** | ¿Cómo se fija el monto, si la deuda es contingente? | Es el punto delicado. Emitirlo por la exposición máxima del turno, que es calculable al firmar, antes que un pagaré incompleto con cláusula de llenado | COPAYNI-99 | Legal |
| **PG4** | ¿Es el pagaré el instrumento correcto para una cooperativa en esta operativa? | Depende de L1. No contestarla antes que L1 | COPAYNI-99 | Legal |
| **PG5** | Texto del contrato y del pagaré con los elementos de la Ley 27287 | Encargarlo ya: hoy va una versión provisional y es lo que firma todo el que se une | COPAYNI-99 | Legal |
| **PG6** | ¿Se puede reportar a centrales de riesgo? | Pedirlo expresamente: es la capa de recuperación más barata que existe y la única alternativa real a una agencia de cobranza (P15) | COPAYNI-99 | Legal |
| **L1** | Regulador aplicable y si la operativa requiere licencia | La más urgente de todas las legales: de ella cuelgan PG4, PG6 y CM3. Contestarla primero | COPAYNI-185 | Legal |
| **L2** | Requisitos KYC/AML: documentos, listas restrictivas, monitoreo | Asumir que harán falta cribado de listas y monitoreo, que **hoy no existen**, y preguntar desde cuándo son exigibles | COPAYNI-185 | Legal / TL |
| **L3** | Protección de datos (Ley 29733): consentimiento, retención, ARCO | Lo que hace falta es un **plazo concreto por tipo de documento**. Sin eso, COPAYNI-186 queda construido con un parámetro sin valor | COPAYNI-185 | Legal |
| **L4** | Textos de Términos de Uso y Política de Privacidad | Encargarlos ya: sin ellos no se publica en las tiendas, y es trabajo de terceros con plazo propio | COPAYNI-185 | Legal |
| **L5** | Retención y eliminación de documentos KYC | Construir el borrado parametrizado sin esperar a L3, para que responder L3 sea publicar un parámetro | COPAYNI-186 | Legal / TL |
| **D15-4** | Licencia de la tipografía Outfit en documentos contractuales | Es SIL Open Font License y permite uso comercial e incrustación. Basta con que Legal lo confirme por escrito; coste casi nulo | — | Legal |

## 3. Riesgo y finanzas

Los huecos P1–P15 son el análisis de [pending-scope.md §3.2](pending-scope.md). P1, P2, P5, P9 y P10
se resolvieron el 15/11/2026 y P3 y P4 quedaron acotados. Estos seis siguen vivos.

| # | Hueco | Propuesta recomendada | Issue | Dueño |
| --- | --- | --- | --- | --- |
| **P6** | La devolución congelada no protege donde está la pérdida: quien ya cobró no tiene devolución que congelar | **Aceptar la opción A y escribirlo**: mantener el tope bajo de payout como contención, y anotar en COPAYNI-99 que subirlo reabre el hueco. Subir la retención de los turnos tempranos (B) estropea justo el turno que atrae gente | COPAYNI-181 | PO / Riesgo |
| **P7 · P8** | Nada impide abrir juntas cuando el fondo no alcanza, y `member_payable` no tiene tope | **Construirlo**, que es lo que dice COPAYNI-180. Lo que hay que decidir es solo dónde se corta el tope. Propuesta: tope sobre el **monto comprometido vivo**, no por ventana mensual, porque lo que puede hundir a la cooperativa es el acumulado, no el ritmo | COPAYNI-180 | Finanzas |
| **P11** | 3 % de una cuota (90 PEN) no disuade quedarse con 12.000 | Proporcional a la **deuda total**, no a una cuota. Queda sujeto al tope legal: si CM4 obliga a sustituir el cargo, esta deja de tener sentido y la disuasión queda en la retención | COPAYNI-102 | Riesgo / Cumplimiento |
| **P13** | Posición cambiaria abierta en juntas USD, con tipo de cambio a mano y sin cobertura | **USD fuera del lanzamiento**, y que el guardarraíl sea de dominio y no de convención: publicar `SUPPORTED_CURRENCIES` con una moneda sin subfondo debe fallar la validación | COPAYNI-182 | PO / Finanzas |
| **P14** | El fondo depende de unas Admin Fees del 12 % que son provisionales | Fijar por escrito que al mover las Admin Fees **se conserva el aporte absoluto al fondo**, no la participación. Y decidir ya si el 12 % es definitivo | COPAYNI-183 | Finanzas |
| **P15** | El costo de cobranza no está modelado: R21-3 supone que lo recuperado entra entero al fondo | Primero agotar PG6 (centrales de riesgo), que es gratis. Si aun así se terceriza, que la comisión la absorba `operator` y no el fondo: el fondo tiene que cubrir impagos, no gastos | COPAYNI-184 | Operaciones / Finanzas |

## 4. Producto (PO)

Ninguna de estas bloquea algo construido. Están ordenadas por lo que cuesta no decidirlas.

| # | Pregunta | Propuesta recomendada | Issue | Dueño |
| --- | --- | --- | --- | --- |
| **COPAYNI-166** | ¿`JOIN_IDENTITY_CHECK` es editable desde el back-office? | **No publicarla.** Hacerla editable permite apagar el KYC desde una pantalla, y el tope de payout está acoplado al KYC. Es lo último que le falta al grupo C de COPAYNI-133 y la respuesta barata es dejarla fuera | COPAYNI-166 | PO / Seguridad |
| **R8** | ¿Cuándo se puede cambiar el método de cobro, y qué pasa con los payouts en curso? | Congelar la cuenta de destino desde que el pozo entra en proceso de pago hasta que se acredita. Depende de cómo funcione el riel (T5) | COPAYNI-196 | PO / TL |
| **R10** | Política de OTP: duración, intentos y reenvíos; y «Remember Me» | Ratificar los valores vigentes (5 min, 5 intentos, 3 reenvíos, 30 s de espera, 5 inicios cada 15 min) **después** de conocer el costo por SMS: en el peor caso son 20 mensajes por persona cada cuarto de hora | COPAYNI-196 | PO |
| **R15** | Salto del slider de payout | Hoy 500 PEN, 12 posiciones con el tope en 6.000. Propuesta: mantenerlo; afinarlo solo si los datos muestran acumulación en el extremo bajo | COPAYNI-196 | PO |
| **R6** | Escala de cashback (5 / 10 / 20 % a 6, 12 y 24 meses) y nombres de los planes | Confirmar la escala tal como está implementada, o corregirla ahora: sigue marcada como supuesto en `savings.md` y es una promesa de rendimiento | — | PO |
| **Q8** | ¿El passcode sigue siendo opcional? | **Exigirlo.** Hoy es opcional, y quien no tiene biometría ni passcode entra con OTP cada vez: eso es coste por SMS y fricción en cada apertura | — | PO |
| **Q9** | ¿Se rechazan passcodes débiles (`000000`, `123456`, fecha de nacimiento)? | Rechazar una lista corta de evidentes. Es una regla de dominio de media hora y evita el passcode que no protege nada | — | PO / TL |
| **Q10** | ¿El OTP de restablecer va siempre al teléfono, o al último contacto verificado? | Al **último contacto verificado**: quien se registró solo con email no tiene teléfono que verificar | — | PO |
| **Q11** | Tras restablecer el passcode, ¿periodo de enfriamiento antes de cambiar la cuenta de cobro? | **Sí, 24 h.** Es el patrón de la banca contra el robo de cuenta, y aquí la cuenta de cobro es por donde sale el dinero | — | PO / Seguridad |
| **Q13** | ¿Se muestra la antigüedad del dato en todas las pantallas con dinero, o solo al fallar la recarga? | Solo al fallar la recarga. Mostrarlo siempre añade ruido a pantallas que casi siempre están al día | — | UX / PO |
| **Q14** | Con la sesión expirada en mitad de un pago, ¿se vuelve al pago o al inicio? | Al pago, **pero consultando primero el estado del cobro**: puede haber quedado en curso, y volver al pago sin comprobarlo invita a pagar dos veces | — | UX / TL |
| **D14-2** | ¿Se acepta a alguien que vive fuera de Perú? | No al lanzar. El KYC pide DNI y la cuenta de cobro un CCI peruano: aceptar un teléfono extranjero sin resolver eso deja a la persona a medio camino | — | PO |
| **D14-3** | ¿El teléfono se normaliza a E.164 al guardarlo? | **Sí.** Hoy el formato de entrada es libre y dos personas pueden escribir el mismo número distinto, lo que rompe la unicidad en silencio | — | TL |
| **D16-2** | ¿«Junta» como único nombre del producto, también en inglés? | Sí, sin traducir, como *tanda* o *susu*. Es el nombre real de la cosa en Perú | — | PO / UX |
| **D16-3** | La cuota del paso 1 depende del turno, que todavía no se eligió | Mostrar un **rango**, no una cifra. Una cuota que luego cambia al elegir turno se lee como letra pequeña | — | UX / PO |
| **D16-4** | ¿Existe la pantalla «Compara los dos»? | Si no se construye, **quitar el enlace**. Un enlace que lleva a media hoja es peor que no tenerlo | — | PO / UX |
| **D17-2** | ¿Se ofrecen 3, 4 y 5 turnos en privadas? | Sí. El motivo para acotar duraciones es la densidad del pool público, que en una privada no existe. Además 4 y 5 admiten más montos que 6 y 12 | — | PO |
| **D17-3** | Una invitación de un solo uso reenviada la puede consumir quien no era | Basta con que quien invita vea quién aceptó y pueda anular antes de que empiece. Pedir más es encarecer el caso común por un caso raro | — | PO |
| **D17-5** | ¿Puede quien invita elegir el turno que le guarda a cada persona? | **No.** Choca de frente con la regla de confianza, y es justo el camino por el que una familia de cuentas nuevas se pondría los turnos tempranos | — | PO / Riesgo |
| **D17-6** | ¿Se permiten juntas privadas de 2 turnos? | No. Una junta de dos personas es un préstamo entre dos, y eso es otro producto con otro régimen legal | — | PO / Legal |
| **D17-7** | ¿Qué pasa con las invitaciones pendientes si quien abrió la junta deja de usar la app? | Caducarlas con la propia junta. Transferir la propiedad quedó fuera de alcance y abrirlo ahora arrastra la épica entera | — | PO |
| **M3** | Idioma por defecto y lista de idiomas del MVP | `es` por defecto y `en` secundario, que es lo que hay. Quechua y aimara a evaluar con datos de uso, no antes | — | PO |
| **M6** | Cada cuánto se actualiza el tipo de cambio | Queda sin objeto si USD se mantiene fuera (P13). Decidir P13 primero | COPAYNI-182 | PO / Finanzas |

Y una pregunta de producto que no es una fila de tabla sino un criterio sin construir, en
**COPAYNI-157**: hoy no existe el paso de aceptación individual con las cifras delante, sustituido por
revalidación automática de elegibilidad. *La revalidación comprueba que puedes, no que quieras.*

## 5. Back-office

| # | Pregunta | Propuesta recomendada | Issue | Dueño |
| --- | --- | --- | --- | --- |
| **BO2** | Proveedor de identidad del personal y política de MFA | **Terminar de verificar Identity Center**, que ya está en Terraform. No es trabajo de código: es comprobar contra el tenant que devuelve el documento de descubrimiento, que el token es un JWT verificable con su JWKS y qué *claim* trae el rol. Cognito sigue siendo la alternativa si eso falla | COPAYNI-72 · COPAYNI-97 | TL |
| **BO11** | ¿El back-office se traduce? | **Opción B: claves desde ahora, un solo idioma.** Captura casi todo el beneficio sin traducir nada, y hace que añadir un idioma sea un fichero. Entra gratis en COPAYNI-179, que ya va a tocar todas las pantallas | COPAYNI-194 | PO / TL |
| **BO12** | ¿Exportar a CSV finanzas y mora? | Sí, **sin datos personales**: importes, fechas e identificadores bastan para conciliar. Con rol restringido y registro en `staff_audit_log`. Sin export, contabilidad copiará de la pantalla, que es peor en todo | COPAYNI-195 | PO / Legal |
| **BO1** | ¿Back-office propio para todo, o CMS headless solo para ayuda y legales? | Propio. El contenido de ayuda y legales ya se resolvió por otras vías (COPAYNI-83) y un CMS añade un sistema que mantener para poco | — | PO / TL |

## 6. Técnicas (TL)

| # | Decisión | Propuesta recomendada | Issue | Dueño |
| --- | --- | --- | --- | --- |
| **T5** | Proveedor de payout a cuentas bancarias y billeteras en Perú | El bloqueo real del ciclo del producto. Propuesta: **aceptar el pago manual desde la banca de la cooperativa para el lanzamiento**, con el volumen hasta el que eso se sostiene escrito, y elegir el riel automático en paralelo. Mercado Pago no documenta transferencias a cuentas peruanas | COPAYNI-187 | TL / Finanzas |
| **T1 · T2** | Aprobación formal de ECS Fargate y RDS PostgreSQL | Ratificarlas. Llevan meses construidas en Terraform y funcionando; lo que falta es la firma, no la decisión | COPAYNI-12 | TL |
| **T7** | Aprobar Expo Push como proveedor | Aprobarlo. Está implementado detrás de un puerto, así que cambiarlo después es barato, y bloquea los avisos de COPAYNI-157 | COPAYNI-191 | TL |
| **T8** | Crash reporting y telemetría de la app | La única fila técnica sin ninguna opción propuesta. Propuesta: **la barrera de error primero**, que no depende de elegir proveedor y hoy no existe —un fallo de render deja la pantalla en blanco—; el proveedor después, con el filtro de datos personales decidido a mano y no por defecto del SDK | COPAYNI-192 | TL |
| **D17-4** | ¿Quién paga el dominio y los ficheros de asociación de los *universal links*? | Con esquema propio (`ayni://`) basta para quien ya tiene la app, que es el caso común de una invitación familiar. Los *universal links* solo hacen falta para quien no la tiene: dejarlos para después | COPAYNI-178 | TL / PO |
| **T9** | Proveedor de firma electrónica | No decidir todavía: es consecuencia de PG1. Vive dentro de COPAYNI-99 | COPAYNI-99 | TL |

**T3, T4 y T6 no están en esta tabla porque ya no les queda ninguna decisión: les queda trabajo.** Los tres
proveedores están decididos e integrados, y lo que falta es sacarlos del sandbox —**COPAYNI-188** (Mercado Pago:
webhooks de órdenes, débito automático, comisiones y cuestionario PCI), **COPAYNI-189** (VerificaID: token, sandbox y
preguntas al proveedor) y **COPAYNI-190** (SES y SMS: dominio remitente e identidad de SMS para Perú)—. Dentro de
COPAYNI-188 sí quedan dos decisiones menores, que se resuelven con los números delante: si las comisiones se absorben
o se trasladan, y si se cobra en USD, que depende de P13.

COPAYNI-190 merece atención de calendario más que de decisión: el registro de la identidad de SMS para Perú depende de
un tercero y es el trámite más largo de los tres. Sin él no llega ningún OTP a un número no verificado, y sin OTP no
hay registro.

## 7. Diseño y marca

| # | Pregunta | Propuesta recomendada | Issue | Dueño |
| --- | --- | --- | --- | --- |
| **D15-1** | ¿El símbolo es la «a» tipográfica, sin isotipo propio? | Aprobarlo: es lo implementado y lo que la especificación consolida. Un isotipo dibujado es trabajo de marca que ahora no cambia nada | — | PO |
| **D15-2** | ¿Existe un color secundario de marca? | No. Hoy el único es el primario y el naranja `streak` significa «racha»: ascenderlo a color de marca le quita ese significado | — | PO / UX |
| **D15-3** | ¿Hay eslogan? | No por ahora. Si se quiere, hay que fijar su tipografía y zona de respeto, y eso es una vuelta más de especificación | — | PO |
| **F6-5** | Quién congela el archivo heredado y publica la biblioteca, y cuándo | Es lo único que le falta a COPAYNI-193: dos tareas manuales de cuenta, sin coste de desarrollo, esperando a que alguien con permisos las haga | COPAYNI-193 | UX |

## 8. Lo que yo pondría en la próxima sesión de decisión

Si hubiera que elegir, estas seis mueven más que las otras cincuenta juntas:

1. **L1** — regulador y licencia. De ella cuelgan PG4, PG6 y CM3, y mientras no se responda las demás
   legales se contestan sobre arena. Es la única cuya respuesta puede cambiar el producto entero.
2. **CM1–CM4** — es lo que tiene apagadas tres cadencias ya construidas y probadas. Y es probable que
   la respuesta sea la barata: **sustituir el cargo por mora**, que ya no hace falta porque la
   retención y la expulsión disuaden solas.
3. **T5** — sin riel de salida la junta no se cierra. Decidir «a mano al lanzar, con este volumen como
   techo» desbloquea el lanzamiento hoy y deja elegir el riel con calma.
4. **BO2** — una comprobación contra el tenant, no desarrollo, y es lo único que separa el back-office
   de ser usable por personal real.
5. **P7 y P8** — las dos de severidad Alta que el plan había pasado por alto hasta ayer. No bloquean,
   pero son las que convierten crecer rápido en pérdida corporativa, y su mitigación ya está acotada.
6. **BO11** — no por importante, sino porque **caduca**: las fases 5 y 6 añaden dieciocho pantallas, y
   después ya no es barata.

Las de UX (Q8–Q14, D14, D15, D16, D17) se pueden resolver en una sola sesión con el PO: son muchas,
pero ninguna cuesta más de unos minutos y casi todas tienen una respuesta obvia escrita arriba.
