# Aviso del ensayo cerrado de Ayni

**Versión 1 · 29 de diciembre de 2026**

Le hemos invitado a probar **Ayni**, una aplicación de juntas de ahorro, antes de que esté
disponible para nadie más. Somos cinco participantes y el equipo que la construye.

Antes de que se registre, queremos decirle con claridad **qué es esto, qué datos suyos vamos a
tratar y qué no va a pasar**. Léalo entero: es corto, y es la base de su consentimiento.

> **Esto no son los Términos de Uso ni la Política de Privacidad definitivos de Ayni.** Esos dos
> documentos están en consulta con asesoría legal y se publicarán antes de que la aplicación se
> abra al público. Este aviso rige **solo para este ensayo** y solo para las personas invitadas.
> Lo redactó el equipo de producto, no un abogado, y lo decimos para que usted lo sepa.

---

## 1. Condiciones del ensayo {#terminos}

### Qué es

Un ensayo cerrado para comprobar que la aplicación funciona de principio a fin: que un grupo puede
formar una junta, repartir los turnos, y que el sistema cobra las cuotas y paga el pozo en el orden
acordado.

**No es un servicio.** No estamos ofreciéndole un producto de ahorro, ni captando su dinero, ni
prometiéndole un rendimiento.

### No hay dinero real

Esto es lo más importante y por eso va aquí arriba:

- **Ningún cobro sale de una cuenta real y ningún pozo se paga de verdad.** Los pagos se simulan
  con el entorno de pruebas de la pasarela.
- **No use una tarjeta real en ningún momento.** Le entregaremos tarjetas de prueba. Una tarjeta
  real no serviría para la prueba y no tenemos por qué verla.
- El contrato y el pagaré que la aplicación le hará firmar son **documentos de prueba**. No crean
  ninguna obligación de pago. Llevan esa advertencia dentro.
- Nadie le debe nada y usted no debe nada a nadie por participar.

### Qué esperamos de usted

Que use la aplicación como la usaría de verdad y que nos cuente lo que no funcione. Le pediremos
que en algún momento **deje de pagar a propósito**, para ver cómo responde el sistema; eso forma
parte del guion y no tiene ninguna consecuencia.

### Qué puede esperar de nosotros

Que la aplicación se caiga. Corre en la máquina de un miembro del equipo, no en un servidor: si se
apaga el portátil, el ensayo se detiene hasta que lo encendamos. No hay compromiso de
disponibilidad.

### Puede irse cuando quiera

Sin dar explicaciones y sin consecuencias. Escríbanos y borramos sus datos.

---

## 2. Tratamiento de sus datos {#privacidad}

### Qué recogemos

| Dato | Para qué |
| --- | --- |
| Nombre y apellidos | Identificarle en la junta y emitir los documentos de prueba |
| Correo electrónico | Enviarle el código de un solo uso para entrar y para firmar |
| Número de teléfono y país | Su perfil, y el código por SMS si activamos ese canal |
| Número de documento de identidad y **una fotografía del documento** | Probar el circuito de verificación de identidad |
| Código de cuenta bancaria o billetera (CCI) | Probar el circuito de pago del pozo |
| Registros técnicos de uso | Encontrar los fallos |

### Dónde están y quién los ve

- **La base de datos corre en la máquina del equipo de desarrollo**, en un contenedor local. No hay
  ningún servidor de Ayni en internet durante este ensayo.
- **La fotografía de su documento** se guarda en un almacenamiento simulado en esa misma máquina.
- **El CCI se guarda cifrado** (AES-GCM) y no se muestra completo en ninguna pantalla.
- Acceden a todo ello **solo el equipo de desarrollo y el responsable del producto**.

Hay tres terceros que ven una parte, porque son quienes entregan el mensaje o simulan el cobro:

| Quién | Qué ve |
| --- | --- |
| **Amazon Web Services (SES)** | Su dirección de correo y el contenido de los correos que le enviamos |
| **Infobip**, solo si activamos el SMS | Su número de teléfono y el texto del mensaje |
| **Mercado Pago**, entorno de pruebas | Los datos de la **tarjeta de prueba** que introduzca |

Fuera de esos tres, **no compartimos nada con nadie**.

### Lo que no hacemos

- **La fotografía de su documento no se envía a ningún verificador externo.** La verificación está
  simulada: la aprueba el propio sistema sin que nadie de fuera la examine.
- No hacemos perfiles, ni publicidad, ni decisiones automatizadas sobre usted.
- No vendemos ni cedemos sus datos.
- No consultamos ninguna central de riesgo.

### Cuánto los conservamos

**Hasta que termine el ensayo.** Al cerrarlo borramos la base de datos y los archivos, incluida la
fotografía de su documento. Le avisaremos cuando esté hecho.

### Sus derechos

Puede pedirnos **acceder a sus datos, corregirlos o borrarlos** escribiendo a
[CORREO DE CONTACTO]. Al ser un grupo de cinco personas, el borrado es inmediato: no hace falta
ningún trámite. También puede dirigirse a la Autoridad Nacional de Protección de Datos Personales
si considera que no le atendemos.

### Quién responde

[RAZÓN SOCIAL Y DOMICILIO] — [CORREO DE CONTACTO].

---

## 3. Cómo se acepta este aviso

**Respondiendo al correo con el que le invitamos**, con la palabra «acepto». Guardaremos esa
respuesta como constancia.

Lo pedimos así, y no solo con el botón de la aplicación, porque **la aplicación todavía no guarda
constancia de la aceptación**. Preferimos decírselo a que quede sin registrar.

---

*Aviso del ensayo cerrado de Ayni, versión 1, 29 de diciembre de 2026. Si cambia algo de lo que
aquí dice, le enviaremos la versión nueva y le pediremos que la acepte otra vez.*
