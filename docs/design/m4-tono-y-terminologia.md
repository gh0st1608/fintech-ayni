# M4 · Traducción y tono de los textos en español

Pendiente **M4** de [pending-scope](../pending-scope.md): _«Traducción de todos los textos del Figma al español y revisión de tono»_.

La traducción, en el sentido literal, **ya está hecha**: los textos del Figma viven en `es.json` y el Figma en inglés hace tiempo que dejó de ser la fuente. Lo que falta —y es lo que hace este documento— es la **revisión**: un glosario que fije cómo se llama cada cosa, unas reglas de tono, y la lista concreta de lo que hay que cambiar.

Convención: **[H]** hecho observado · **[I]** inferencia · **[?]** decisión pendiente.

## Estado de partida [H]

Medido sobre `apps/mobile/src/presentation/i18n/locales/`:

| Medida                                               | Valor                                                 |
| ---------------------------------------------------- | ----------------------------------------------------- |
| Claves en `es.json` y en `en.json`                   | **849 y 849**, sin ninguna suelta en ninguno de los dos |
| Tratamiento                                          | **Tuteo al 100 %**: ni un «usted» en 849 claves       |
| Cadenas idénticas en los dos idiomas                 | 20, casi todas plantillas de formato o nombres propios |
| Cadenas con un término en inglés visible             | **12**, sin contar Yape y Plin                        |
| Cadenas que daban por supuesto que la cadencia es mensual | **21**, ya corregidas (§3.3)                       |

Lo que está bien está bien de verdad: la paridad entre idiomas no se mantiene sola, y el tuteo uniforme en 848 cadenas escritas por varias manos es raro. Los problemas son de **vocabulario**, no de redacción.

## 1. Glosario

La columna «no se dice» no es estilo: cada una de esas palabras aparece hoy en la app.

| Concepto                              | Se dice                             | No se dice                        | Por qué                                                                                                        |
| ------------------------------------- | ----------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| El producto principal                 | **junta**                           | círculo, Game'ya, tanda           | «Junta» es la palabra peruana y es la que usa el 95 % de la app (56 cadenas contra 3 y 2)                      |
| El dinero que se recibe en el turno   | **pozo**                            | payout                            | Ya se usa 27 veces; «payout» quedó en 2 sitios                                                                 |
| Lo que se paga cada periodo           | **cuota**                           | aporte, pago mensual              | «Aporte» se reserva para el programa de ahorro, donde no hay cuota exigible                                    |
| La posición en la junta               | **turno**                           | slot, puesto, mes de cobro        | «Mes de cobro» es falso en una junta semanal                                                                   |
| La comisión de Ayni                   | **comisión de administración**      | Admin Fees, gastos de administración | Hoy conviven las tres. La primera es la que explica qué se cobra                                            |
| Quien está en una junta               | **miembro**                         | integrante, participante          | 7 cadenas contra 1                                                                                             |
| El respaldo ante un impago            | **fondo de garantía**               | fondo, seguro                     | «Seguro» es una palabra regulada: no se usa hasta que Legal lo resuelva (L1)                                  |
| No pagar a tiempo                     | **mora**                            | atraso, morosidad                 | Es el término del acuerdo y del pagaré; conviene que la app diga lo mismo                                      |
| El premio del ahorro                  | **cashback** [?]                    | —                                 | Ver §6                                                                                                         |
| Los 6 dígitos de desbloqueo           | **clave de acceso**                 | passcode                          | M4-2, aprobada el 2026-12-08. «Clave» a secas dentro del flujo                                                 |
| Salir del dinero hacia el usuario     | **cobrar** / **recibir**            | desembolsar, payout               | «Cobras el 12 de enero» se entiende sin explicación                                                            |
| El documento de identidad             | **DNI**                             | documento de identidad nacional   | En Perú nadie dice lo segundo                                                                                  |

## 2. Reglas de tono

1. **Tutea siempre.** Ya es así; la regla existe para que siga siéndolo.
2. **El sujeto es la persona, no el sistema.** «Recibes el pozo completo», no «se le abonará el pozo».
3. **Di el número.** «Te quedan 2 intentos» en vez de «demasiados intentos». Si el backend manda la cifra, la pantalla la muestra.
4. **Un error dice qué pasó y qué hacer**, en ese orden y en una frase: _«Yape rechazó el pago. Revisa el celular y el código.»_ Es el nivel que ya tiene `payment.errors.*`; sirve de patrón para el resto.
5. **Nada de disculpas ni de signos de admiración en los errores.** «Lo sentimos» no arregla el pago.
6. **Las buenas noticias pueden celebrarse una vez**, no dos: `¡Documento verificado!` sí; dos admiraciones seguidas en la misma pantalla, no.
7. **Las cifras de dinero nunca se escriben a mano en el texto.** Siempre `{{amount}}` con el formateador, que respeta la moneda de la junta (M1/M2).
8. **Nada de la palabra «mes» si la junta puede no ser mensual.** Es la regla que ya fijó COPAYNI-120 para los avisos; §3.3 la extiende a las pantallas.
9. **Los botones empiezan por verbo:** «Pagar la cuota», «Volver a subirlo». «Aceptar» y «Continuar» solo cuando de verdad no hay nada más que decir.
10. **Lo legal se escribe entero, sin eufemismos.** «Si no pagas, se te cobra una mora del 3 %» es mejor producto que «podrían aplicarse cargos».

## 3. Cambios propuestos

### 3.1 Terminología inconsistente — **hecho** (2026-12-09)

Las seis están aplicadas en `es.json`. Cinco se hicieron en el PR #83 del 9/12; «Integrantes» → «Miembros» se quedó fuera de ese PR y se aplicó al cerrar el diseño, con sus dos pruebas.

| Clave                                | Hoy                                                                          | Propuesta                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `join.confirm.acceptTerms`           | Acepto los Términos del **círculo**, la política de pagos y la de mora       | …los Términos de la **junta**…                                              |
| `join.confirm.errors.termsOutdated`  | Los términos del **círculo** cambiaron…                                      | Los términos de la **junta** cambiaron…                                     |
| `notifications.tabs.circles`         | **Círculos**                                                                 | **Juntas**                                                                  |
| `circles.startProposal.members`      | **Integrantes**                                                              | **Miembros**                                                                |
| `join.slot.adminFeesInfo`            | Los **gastos de administración** se reparten…                                | La **comisión de administración** se reparte…                               |
| `circles.priceInfo`                  | …los descuentos y los **gastos de administración**                           | …los descuentos y la **comisión de administración**                         |

### 3.2 Anglicismos visibles — **hecho**, menos «cashback»

Aplicadas todas salvo las cinco de `cashback`, que dependen de **M4-1** (§6). Dos salvedades de lo aplicado: `join.payout.carousel.guarantee.description` quedó en «el fondo cubre su cuota», sin el «de garantía» que proponía la tabla; y el PR arrastró además `join.confirm.info` y `join.confirm.adminFees` («Gastos de administración:» → «Comisión de administración:»), que no estaban aquí pero decían lo mismo mal.

| Clave                                              | Hoy                                                                  | Propuesta                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `circles.detail.retention`                         | Retención de tu **payout**                                           | Retención de tu **pozo**                                                          |
| `join.payout.carousel.guarantee.description`       | …el fondo cubre su cuota y tu **payout** no cambia                   | …el **fondo de garantía** cubre su cuota y tu **pozo** no cambia                 |
| `join.payout.howItWorks.example`                   | …más las **Admin Fees**…                                             | …más la **comisión de administración**…                                           |
| `join.payout.carousel.noInterest.description`      | …solo pagas las **Admin Fees**, repartidas en tus cuotas             | …solo pagas la **comisión de administración**, repartida en tus cuotas            |
| `join.payout.howItWorks.link` y `.title`           | ¿Cómo funciona un **Game'ya**?                                       | ¿Cómo funciona una **junta**?                                                     |
| ~~`profile.passcode.*`, `auth.locked.passcode` y `.usePasscode`~~ | ~~**Passcode** (12 cadenas)~~                          | **Hecho**: «clave de acceso» / «clave» (M4-2). Las claves siguen llamándose `passcode`; `en.json` lo conserva |
| `saving.confirm.cashback`, `saving.confirm.disclaimer`, `saving.chooseCircle.intro`, `join.saving.description*` | **cashback** (5 cadenas) | Depende de §6                                                      |

Las cinco últimas de §3.2 y las dos de `howItWorks` ya están recogidas en la propuesta [D16](d16-servicio-carrusel-ilustraciones.html): si se aprueba esa, aquí no hay que repetirlo.

### 3.3 Textos que daban por supuesta la cadencia mensual — **hecho** (2026-12-08)

Era el hallazgo de fondo. Las tres cadencias existen en el backend (COPAYNI-116 a 120), el
back-office ya no suma meses con semanas (COPAYNI-118) y los avisos tienen variante fechada
(`payoutTurnDated`). El flujo de unión y el detalle de la junta también se habían adaptado —usan
`circles.cadences.<cadencia>.{turn,per,turns}`—, pero quedaron fuera las pantallas de abajo, que
decían «mes» pase lo que pase. **Ya están corregidas**: son 21 cadenas, tres claves nuevas y seis
pantallas.

| Clave                                                       | Decía                                    | Dice                                                   |
| ----------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------ |
| `circles.card.perMonth` → `circles.cadences.*.perShort`     | `/mes`                                   | `/mes`, `/quincena`, `/semana`                         |
| `circles.card.duration` → `circles.cadences.*.turns`        | {{months}} meses                         | 12 meses · 12 quincenas · 12 semanas                   |
| `join.payout.info`, `.howItWorks.steps.*`                   | Cada mes…                                | `{{every}}` = cada mes / quincena / semana (clave nueva) |
| `join.payout.howItWorks.example`                            | …aporta {{installment}} al mes…          | …aporta {{installment}} {{per}}…, y `{{members}}` deja de llamarse `months` |
| `join.slot.slotsLabel`                                      | Meses disponibles                        | Turnos disponibles                                     |
| `join.slot.noLongerAvailable`, `.editInstallmentA11y`, `.missingSteps` | …otro mes / la cuota mensual   | …otro / la cuota                                       |
| `join.payoutMethod.changeRule`, `.changeNotAllowed`         | …tu mes de cobro                         | …tu turno de cobro                                     |
| `home.empty.description`, `circles.empty.activeDescription` | …elegir tu mes de cobro                  | …tu turno de cobro                                     |
| `payment.settings.deductDescription`, `.changePayoutMethodDescription` | …en tu mes de payout           | …en tu turno de cobro                                  |
| `join.slot.adminFeesInfo`                                   | …hasta tu mes de cobro                   | …hasta tu turno de cobro                               |
| `join.confirm.success.catchUp`                              | …los meses ya transcurridos              | …los turnos ya transcurridos                           |
| `payment.history.kind.installment`                          | Cuota mensual                            | Cuota                                                  |
| `payment.history.description.*` (4 claves)                  | …la junta del mes de {{month}}           | Pagaste tu cuota de {{month}} · Saldaste tu deuda de… · Recibiste tu pozo de… · Te devolvimos tu pago de… |
| `payment.pay.summary`                                       | Cuota de {{month}} · Junta de {{payout}} | Junta de {{payout}}                                    |
| `circles.priceInfo`                                         | La cuota es la de este mes               | La cuota es la del turno en curso                      |

**Cómo se arregló.** Donde la cadencia viaja con el dato, se interpola
`circles.cadences.<cadencia>.{per,perShort,turns,every}`, como ya hacían `MonthlyPayInScreen`,
`SlotScreen` y `CircleDetailScreen`. Para eso `GET /v1/me/circles` tuvo que empezar a devolver
`cadence` —antes solo lo hacía el detalle—, y `MyCircle` y `JoinTarget` lo aceptan opcional,
porque un backend anterior no lo manda y entonces se asume la mensual.

Donde la cadencia **no** viaja —el historial de movimientos, la cuota a pagar y el detalle de un
movimiento— no se inventa: la cadena deja de afirmar una frecuencia. «Cuota» en vez de «Cuota
mensual», y el resumen del pago pierde el mes porque el vencimiento y «Turno X de Y», que ya se
muestran al lado, sitúan la cuota igual de bien. Añadir la cadencia a `Transaction` y a
`DuePayment` sería la solución completa, pero es un cambio de contrato que no hacía falta para
que ninguna pantalla mienta.

Dos casos que **no** se tocaron, contra lo que decía la versión anterior de este documento:

- **`home.streak.*` («Racha de 3 meses») es correcta.** La racha no cuenta cuotas: el backend
  (`payment-streak.ts`) cuenta los **meses naturales en los que se pagó todo a tiempo**, y por eso
  su DTO manda meses y no turnos. En una junta semanal, cuatro cuotas puntuales hacen un mes de
  racha; la palabra «mes» es la verdadera. Queda como está.
- **`notifications.types.payoutTurn.title` («¡Este mes cobras!») también.** Solo se usa cuando la
  junta es mensual; las demás ya pasan por `payoutTurnDated`, con la fecha exacta
  (`NotificationsScreen.tsx:184`). COPAYNI-120 ya lo había resuelto ahí.

Quedan **legítimamente** en meses, porque lo son: el límite mensual de pay-in
(`join.payout.userLimit` y `.belowMinimum`, R5), los planes de ahorro (`saving.*`, mensuales por
diseño), el límite mensual de pago del perfil y el estado de cuenta de 3 meses del comprobante de
ingresos.

**Pruebas.** Una nueva en `circles.test.tsx` fija la regla por el lado que importa: la tarjeta de
una junta semanal dice `/semana` y «6 semanas», y **no** contiene `/mes` ni «6 meses». En el
backend, `join-by-cadence.e2e-spec.ts` comprueba que la lista devuelve `cadence: 'weekly'` y
`my-circles.e2e-spec.ts` que la mensual sigue diciendo `monthly`. Las 830 pruebas de la app pasan.

### 3.4 `en.json`

Hereda los dos «Game'ya» y los cinco «cashback». La paridad de claves está perfecta —849 y 849 después de los cambios de §3.3, comprobado— así que cada cambio de §3.1–3.3 tiene su pareja exacta. En inglés, «passcode» se queda: es la palabra que usa iOS y M4-2 era una decisión sobre el español. Ninguna de las 20 cadenas idénticas es un olvido grave: son plantillas (`{{a}} · {{b}}`), nombres propios (Yape) o palabras iguales en ambos idiomas (Email).

## 4. Formato

| Elemento   | Regla                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| Dinero     | Siempre por el formateador (`useFormatMoney`), nunca escrito en la cadena. La moneda es la de la junta, no la del país. |
| Fechas     | `useFormatDate` con formato corto: «12 ene». En los documentos legales, fecha larga.                                    |
| Plurales   | `_one` / `_other` de i18next. Ya se usa bien; no inventar «(s)».                                                        |
| Porcentajes | Con espacio: «3 %», no «3%». Es la norma del español y ya es mayoritaria en el archivo.                                |
| Puntos suspensivos | Carácter «…», no tres puntos. Ya está así en `common.loading`.                                                   |
| Mayúsculas | Frase, no título: «Monto a recibir», no «Monto A Recibir». Ya está así.                                                 |

## 5. Que no vuelva a pasar

Propuesta [I], barata y en la línea de lo que ya hace el repositorio con
`read-points.spec.ts` para los parámetros: **un test que lea `es.json` y falle** si aparece una
palabra del glosario prohibido —`payout`, `Admin Fee`, `Game'ya`, `círculo`, `slot`, `integrante`—
fuera de una lista de excepciones. No evita un texto malo, pero sí que el vocabulario se vuelva a
partir en dos. Lo mismo para la paridad de claves entre `es.json` y `en.json`, que hoy se mantiene
a pulso.

## 6. Decisiones pendientes [?]

| #    | Pregunta                                                                                                                                                                                                                                                                                                 | Para |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| M4-1 | **¿«cashback» o una palabra en español?** Es un anglicismo, pero está muy extendido en la banca peruana y las alternativas son peores: «reembolso» suena a devolución de algo que salió mal, «bono» suena a premio aleatorio. Recomendación: **mantenerlo** y explicarlo la primera vez que aparece.    | PO   |
| ~~M4-2~~ | **Decidida (2026-12-08): «clave de acceso»**, y «clave» a secas dentro del flujo. Aplicada a las 12 cadenas en español; las claves de i18n y `en.json` conservan «passcode».                                                                                                                 | PO ✓ |
| M4-3 | **¿«junta» también en inglés?** En `en.json` hoy es «circle». Las opciones son dejar _junta_ sin traducir —como hacen _tanda_ o _susu_— o traducir a _savings circle_. Se solapa con D16-2.                                                                                                             | PO   |
| ~~M4-4~~ | **Decidida (2026-12-08): ahora.** Hoy solo está viva la mensual, así que ningún usuario veía el error; corregirlo antes evita que activar una cadencia semanal la active con los textos mal. Hecho en §3.3.                                                                                 | PO / TL ✓ |

## Siguiente paso

1. ~~Cerrar M4-2~~ **hecha**; §3.3 **hecha**; ~~§3.1 y §3.2~~ **hechas** (2026-12-09). Queda **M4-1** (cashback) y **M4-3** («junta» en inglés), que se solapa con D16-2.
2. **Reflejarlo en el Figma cuando cambie un texto.** Al cerrar el diseño, el archivo decía todavía «passcode» en cinco sitios porque M4-2 se aplicó solo a la app. El archivo copia de `es.json` (F6-4), así que un cambio de texto no está terminado hasta que pasa por los dos sitios.
3. Añadir el test del glosario y el de paridad (§5). La paridad ya se comprobó a mano en este cambio; el test la deja fija.
4. Si algún día el historial de movimientos tiene que nombrar la frecuencia de cada cuota, añadir `cadence` a `Transaction` y a `DuePayment` en el backend. No es urgente: hoy ninguna pantalla miente sin él.
