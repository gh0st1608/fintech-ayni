# Consulta legal: marco regulatorio, prevención de lavado, datos personales y textos

**Para:** asesoría legal y de cumplimiento (Perú).
**De:** equipo de producto y tecnología de Ayni.
**Fecha:** 29 de diciembre de 2026.
**Seguimiento interno:** COPAYNI-185 (L1 a L4).

Este documento pide respuesta a **cuatro preguntas**. No busca una opinión general sobre el proyecto,
sino decisiones concretas, porque hay funcionalidad ya construida que da por supuestas algunas
respuestas y habrá que rehacerla si los supuestos son incorrectos.

**Lo primero, porque condiciona todo lo demás:** la aplicación **todavía no se ha publicado**. No hay
usuarios reales ni dinero de terceros en el sistema. Estamos a tiempo de cambiar lo que haga falta, y
por eso preguntamos ahora.

---

## 1. Qué hace el producto, en concreto

Ayni es una **cooperativa** que ofrece, mediante una aplicación móvil, dos productos de ahorro
colectivo. El que está construido y a punto de publicarse es el primero.

### 1.1 La junta de ahorro rotativo

Es el mecanismo tradicional conocido en Perú como **junta** o **pandero**, y en otros países como
*tanda* o *susu*. Funciona así:

1. Un grupo de personas acuerda un **pozo** —una cantidad fija— y un número de **turnos**.
2. Cada participante aporta una **cuota** en cada periodo: mensual, quincenal o semanal.
3. En cada periodo, **una sola persona cobra el pozo completo**. El orden de cobro se elige al unirse.
4. Quien cobra primero sigue aportando hasta el final. Quien cobra último ha aportado todo antes.

Nadie gana ni pierde capital por participar: el producto reordena el calendario del ahorro, no lo
remunera. **No hay interés pagado a los participantes.**

### 1.2 Qué hace la cooperativa en medio

La cooperativa no es sólo un tablón de anuncios entre particulares. En la operación actual:

- **Cobra las cuotas** de cada participante, por pasarela de pago.
- **Custodia el dinero** entre que lo cobra y lo entrega.
- **Paga el pozo** al titular del turno, a una cuenta bancaria o billetera a su nombre.
- **Retiene una parte** de cada pozo, con tope del 25 %, que no devuelve en efectivo: deja pagadas por adelantado las últimas cuotas de esa persona. Si deja de pagar tras cobrar, esa retención se aplica a su deuda.
- **Cobra un cargo por mora** a quien no paga a tiempo, y puede **expulsar** al moroso.
- Mantiene un **fondo de garantía** que cubre el impago para que el resto del grupo no lo sufra.

**Entendemos que es esta intermediación —y no la junta en sí— la que puede atraer regulación.** Es el
centro de la pregunta L1.

### 1.3 Las cifras del lanzamiento

Están deliberadamente acotadas para limitar la exposición mientras se resuelven estas preguntas:

| Concepto | Valor de lanzamiento |
| --- | --- |
| Pozo máximo por junta | **6.000 PEN** |
| Exposición máxima por un solo impago | **4.200 PEN** |
| Fondo de garantía | Decidido un capital semilla de 30.000 PEN, **declarado no bloqueante para el lanzamiento** |
| Cargo por mora | **3,00 %** de la cuota vencida (mensual); 1,40 % quincenal; 0,70 % semanal |
| Ámbito | Solo Perú, solo soles (PEN) |

**Una precisión importante sobre el fondo de garantía**, porque cambia quién soporta la pérdida: el
fondo **arranca en cero** y se llena con un porcentaje de la comisión de administración a medida que la
gente cobra. El capital semilla de 30.000 PEN está decidido, pero se declaró **no bloqueante**, así que
es posible que al publicar el fondo **no cubra nada todavía** y la cooperativa absorba el impago
directamente. Lo señalamos porque en nuestra documentación interna conviven las dos afirmaciones y no
queremos que la respuesta se apoye en un colchón que puede no existir el primer día.

Sobre el cargo por mora, tres precisiones que suelen hacer falta:

- Es un **cargo único** sobre **una sola cuota**, la vencida. No sobre la deuda total ni sobre el pozo.
- Se aplica **al expulsar**, pasado un periodo de gracia, y **una sola vez**.
- La deuda restante **no devenga nada** después: no hay interés diario ni capitalización.

Las tres tasas se eligieron para igualar la carga anual (≈3.600 puntos básicos al año en las tres
cadencias). La más alta en términos implícitos es la mensual, que es la que está configurada.

---

## 2. L1 — Regulador aplicable y licencia

### La pregunta

1. **¿Qué autoridad supervisa esta operativa?** Entendemos que, por ser cooperativa de ahorro y
   crédito, correspondería la **SBS**, y que seríamos **sujeto obligado ante la UIF-Perú**. Pedimos
   confirmación o corrección.
2. **¿Esta operativa concreta requiere licencia, autorización o registro previo?** En particular:
   custodiar dinero de terceros entre el cobro y el pago, y retener una garantía sobre cada pozo.
3. **¿El cargo por mora está sujeto a un tope legal?** Si existe tope —por ejemplo, el que fija el
   BCRP—, pedimos la cifra y la base, para compararla con el 3,00 % mensual ya configurado.
4. **¿Cambia la respuesta si el dinero no lo custodia la cooperativa** sino que la pasarela paga
   directamente del pagador al cobrador? Es un rediseño posible y queremos saber si mejora la
   posición regulatoria antes de descartarlo.

### Por qué urge

El diseño original del que partimos citaba un «Central Bank» genérico, porque venía de otro país. Esa
referencia **no se ha sustituido por un marco peruano verificado**, y hay dos decisiones colgando de
ello:

- Si la operativa requiere licencia, **no se puede publicar** hasta tenerla, y eso cambia el plan
  entero, no una funcionalidad.
- El tope del cargo por mora se fijó el 14/11/2026 con una condición explícita que sigue sin
  cumplirse: *«Legal debe validar el tope legal antes de fijarlo»*. **Está cobrándose un porcentaje
  que nadie ha validado.** Si el tope legal es inferior, hay que corregirlo antes de que exista el
  primer moroso.

---

## 3. L2 — Prevención de lavado de activos

### Lo que hoy está construido

Al unirse a una junta, la persona entrega:

- **DNI** por ambas caras, o carné de extranjería.
- **Selfie con prueba de vida.**
- **Ingreso mensual declarado**, y comprobante si supera el límite base.

Esos documentos se verifican **a mano por el equipo de operaciones o mediante un proveedor de
verificación de identidad** que contrasta el documento contra fuentes oficiales y comprueba la
biometría facial.

### Lo que NO está construido, y es el centro de la pregunta

| Función | Estado |
| --- | --- |
| Verificación de identidad documental y biométrica | ✅ Construida |
| **Cribado contra listas restrictivas** (ONU, OFAC y equivalentes) | ❌ **No existe** |
| **Identificación de personas expuestas políticamente (PEP)** | ❌ **No existe** |
| **Monitoreo de operaciones** con reglas de alerta | ❌ **No existe** |
| **Reporte de operaciones sospechosas** | ❌ **No existe** |
| Oficial de cumplimiento y manual de prevención | ❓ Desconocemos si están designados |

### La pregunta

1. **¿Qué obligaciones de debida diligencia corresponden a esta operativa**, y con qué alcance?
2. **¿Es obligatorio el cribado contra listas restrictivas y la identificación de PEP?** Si lo es,
   ¿contra qué listas y con qué periodicidad: solo al alta, o también de forma recurrente?
3. **¿Qué debe monitorearse, y con qué umbrales?** Necesitamos reglas concretas, no un principio: los
   umbrales hay que programarlos.
4. **¿Hay umbral de reporte** a partir del cual una operación deba comunicarse, y en qué plazo?
5. **¿Basta con el DNI verificado contra fuente oficial** para el nivel de riesgo de estas cifras, o
   hacen falta más documentos?
6. **¿Se requiere oficial de cumplimiento designado y manual de prevención** antes de operar?

Nuestra investigación preliminar está en un documento interno que podemos compartir; está marcada
como **pendiente de verificar** en todos sus puntos, precisamente porque no es una opinión legal.

---

## 4. L3 — Protección de datos personales

### Lo que hoy está construido

- Los documentos de identidad se guardan **cifrados**.
- **No se borran nunca.** No existe ningún proceso de eliminación por vencimiento de plazo.
- No existe un flujo para que una persona **pida acceso a sus datos, su rectificación o su borrado**.
- La aplicación pide aceptación de unos textos legales que, como se explica en L4, todavía no existen.

### La pregunta

1. **¿Cuál es la base legal del tratamiento** de cada categoría de dato: identidad, biometría facial,
   comprobantes de ingresos, historial de pagos? ¿Consentimiento, ejecución de contrato, obligación
   legal?
2. **¿Qué plazo de retención corresponde a cada tipo de documento?** Esta es la pregunta cuya
   respuesta más esperamos: **sin un plazo concreto no se puede construir el borrado**, y hoy los
   documentos se acumulan indefinidamente. Nos sirve un plazo por tipo, aunque sea conservador.
3. **¿Cómo conviven la retención por prevención de lavado y la minimización de datos?** Si la primera
   obliga a guardar durante años, queremos que conste por escrito para no borrar lo que haya que
   conservar.
4. **¿Qué procedimiento y plazo exigen los derechos de acceso, rectificación, cancelación y
   oposición?** ¿Hace falta un canal dentro de la aplicación o basta un correo publicado?
5. **¿La biometría facial tiene requisitos adicionales** por ser dato sensible: consentimiento
   específico, plazo distinto, prohibición de uso para otros fines?
6. **¿Hay que inscribir el banco de datos personales**, y con qué antelación a la publicación?

### Por qué el plazo es lo más urgente de esta pregunta

Hay trabajo de desarrollo **detenido a la espera de esta cifra**. El borrado por vencimiento de
retención está diseñado y estimado, pero no puede construirse sin saber durante cuánto tiempo hay que
conservar cada cosa. Es el único punto de esta consulta donde **la respuesta es un número** y el resto
del trabajo ya está listo para usarlo.

---

## 5. L4 — Términos de Uso y Política de Privacidad

### Lo que hoy ocurre, verificado en el código

La pantalla de registro muestra este texto:

> «Al pulsar Continuar, aceptas los **Términos de uso** y la **Política de privacidad** de Ayni.»

**Los dos enlaces no llevan a ninguna parte.** Las direcciones de ambos documentos están vacías en
los tres ficheros de configuración de la aplicación, **incluido el de producción**, y el componente
que los dibuja, al no recibir dirección, los pinta como texto corriente en lugar de enlace.

Es decir: **hoy la aplicación pide aceptar dos documentos que no existen y que nadie puede leer.**

Los documentos del contrato de la junta y del compromiso de pago sí tienen texto, pero lleva una
advertencia explícita de que es provisional y no lo redactó Legal.

### La pregunta

1. **¿Pueden redactarse los Términos de Uso y la Política de Privacidad** a partir de la descripción
   de la sección 1? Si falta información para redactarlos, díganos qué falta.
2. **¿Qué debe decir el texto de aceptación** de la pantalla de registro para que la aceptación sea
   válida? ¿Basta con la aceptación al continuar, o hace falta una casilla marcada expresamente?
3. **¿Hace falta registrar evidencia de la aceptación** —fecha, versión aceptada, identificador de la
   persona— y conservarla? Hoy no se guarda.
4. **¿Los textos deben estar en castellano únicamente?** La aplicación está en castellano e inglés.

### Por qué bloquea la publicación

Sin estos dos documentos publicados y enlazados **no se puede publicar la aplicación en las tiendas**:
tanto App Store como Google Play exigen una política de privacidad accesible. Esto no admite un
lanzamiento provisional.

---

## 6. Qué hemos supuesto, y qué se rompe si el supuesto falla

Para que la respuesta pueda ser franca, conviene que se sepa qué hay construido sobre cada supuesto:

| Supuesto | Qué se construyó encima | Qué pasa si es incorrecto |
| --- | --- | --- |
| La operativa no requiere licencia previa | Todo el producto | **El lanzamiento se detiene** hasta obtenerla |
| El 3,00 % mensual de mora está dentro del tope legal | El cobro automático al expulsar | Hay que corregir el valor; es un parámetro, así que el cambio es barato **si se hace antes del primer moroso** |
| Basta el DNI verificado contra fuente oficial | El flujo de alta completo | Hay que añadir cribado y monitoreo: trabajo nuevo, no modificación |
| Los documentos se pueden conservar indefinidamente | El almacenamiento cifrado actual | Hay que construir el borrado, que ya está diseñado a la espera del plazo |
| La firma electrónica simple basta para el compromiso de pago | La firma por código de un solo uso | Si hiciera falta un instrumento con mérito ejecutivo, cambia el flujo de la unión a la junta |

El último supuesto tiene su propia consulta abierta y no forma parte de este documento; se menciona
porque depende de la respuesta a L1.

---

## 7. Cómo nos sirve la respuesta

No necesitamos un informe extenso. Nos sirve, para cada pregunta:

- **Una respuesta directa**, aunque sea «hace falta analizarlo» con un plazo.
- **La norma o el criterio** en que se apoya, para poder citarlo internamente.
- **Cuando la respuesta sea una cifra —un plazo, un porcentaje, un umbral—, la cifra.** Es lo que
  acaba escrito en la configuración del sistema.

Si alguna pregunta está mal planteada, o si hay un riesgo relevante que no hemos sabido preguntar,
preferimos saberlo a que la respuesta se ajuste a nuestra forma de preguntar.

### Orden de urgencia, si hay que priorizar

1. **L1**, la licencia: es lo único que puede detener el lanzamiento por completo.
2. **L4**, los textos: bloquea la publicación en las tiendas, y redactarlos lleva tiempo.
3. **L3**, el plazo de retención: hay desarrollo detenido esperando una cifra.
4. **L2**, el alcance de la prevención de lavado: puede abrir trabajo nuevo considerable, pero no
   impide publicar con las cifras acotadas del lanzamiento **si la respuesta a L1 lo permite**.
