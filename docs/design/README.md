# Propuestas de diseño

Maquetas y especificaciones para los pendientes de diseño de [pending-scope](../pending-scope.md) y [backoffice-plan](../backoffice-plan.md).

Las maquetas son **HTML medible**, no capturas: están construidas con los tokens reales del producto —`apps/mobile/src/presentation/theme/tokens.ts` para la app (Outfit 300/400/600, primario `#3051BB`) y `apps/backoffice/src/index.css` para el back-office (Inter, `#0b6b5d`)—, así que los tamaños, los colores y los espaciados que se ven son los que hay que implementar. Se abren en cualquier navegador y se pueden llevar a Figma con un plugin de HTML a Figma.

La hoja común es [propuestas.css](propuestas.css). Si los tokens cambian en el código, cambian ahí.

| Propuesta                                                                  | Cubre                                                  | Tickets                          | Estado                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------- | ------------------------ |
| [Cadencias](cadencias-propuestas.html)                                     | Elegir frecuencia, cuotas y avisos por cadencia        | COPAYNI-116, 117, 118, 120       | **Aprobada** (PO, 18/12/2026) |
| [D9 · Passcode y biometría](d9-passcode-biometria.html)                    | Bloqueo, crear y cambiar la clave de acceso, y **recuperarla** | COPAYNI-22, 23            | Propuesta · M4-2 aplicada |
| [D10 · Estados](d10-estados.html)                                          | Carga, error, vacío, sin conexión, sesión expirada     | —                                | **Aprobada** (PO, 18/12/2026) · dibujada en Figma |
| [D4 · Cuenta de cobro](https://www.figma.com/design/5t4foJFcsN4l61zqHNfuOE/Ayni-%C2%B7-Per%C3%BA?node-id=89-2) | Alta y cambio de la cuenta donde se recibe el pozo | COPAYNI-81 | Propuesta · **solo en Figma** |
| [D13 / BO7 · Back-office](d13-bo7-backoffice.html)                         | Marco, plantilla de página, mora (R20-1), 4 ojos, KYC  | COPAYNI-65 a 94                  | **Aprobada** (PO, 18/12/2026) · **BO3 confirmada** |
| [D14 · Selector de país](d14-selector-pais.html)                           | Prefijo en el ingreso y en el Perfil; lista de países  | COPAYNI-19                       | **D14-1 decidida: solo Perú** |
| [D15 · Marca](d15-marca.html)                                              | Wordmark, símbolo, icono, splash y paquete de entrega  | COPAYNI-18, 90                   | Especificación           |
| [D16 · Servicio, carrusel e ilustraciones](d16-servicio-carrusel-ilustraciones.html) | Sistema de ilustración, paso 1 y textos finales | COPAYNI-27, 28, 87      | **D16-1 aprobada** |
| [D17 · Juntas privadas por invitación](d17-juntas-privadas.html)           | Elegir con quién ahorrar, invitar y anular, entrar con la invitación y sus cuatro estados inválidos | COPAYNI-151, 161, 162, 163, 168 | Propuesta · **D17-1 decidida** · dibujada en Figma |
| [M4 · Tono y terminología](m4-tono-y-terminologia.md)                      | Glosario, reglas de tono y lista de cambios en `es.json` | COPAYNI-120                    | **§3.1, §3.2, §3.3 y M4-2 aplicadas** |
| [Figma §6 · Correcciones](figma-correcciones.md)                           | Triage de las seis erratas y qué hacer con el archivo  | —                                | **Decidida: archivo nuevo** |
| [Ayni · Perú](ayni-peru/README.md)                                         | El archivo de Figma: tokens, biblioteca, las 42 pantallas y las ilustraciones | — | **Construido** (`5t4foJFcsN4l61zqHNfuOE`) |

## Cómo se leen

Cada propuesta tiene la misma estructura:

1. **Qué hay hoy**, con el código en la mano. Nada se propone sin saber qué se está cambiando.
2. **Las maquetas**, con un pie que dice qué decide cada una.
3. **Decisiones que fija la propuesta**, en tabla y con el porqué.
4. **Textos**, con las claves de `es.json` que hay que crear o cambiar.
5. **Accesibilidad**: contraste, áreas táctiles, lectores de pantalla.
6. **Preguntas abiertas**, con su responsable (PO, UX, TL o Legal).

Las propuestas **no están aprobadas en bloque**. Lo que fijan son supuestos explícitos: si el PO o UX deciden otra cosa, se cambia aquí antes de implementar. Las decisiones que ya se tomaron están marcadas dentro de cada documento, con fecha y responsable.

## Decisiones tomadas el 8 de diciembre de 2026

| #     | Decisión                                                                                                   | Consecuencia                                                                                   |
| ----- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| D14-1 | Solo Perú al lanzar: prefijo fijo 🇵🇪 +51, sin desplegable                                                  | Falta una historia pequeña en la app; la hoja de países no se construye                        |
| M4-2  | «Clave de acceso», y «clave» dentro del flujo                                                              | **Hecha**: 12 cadenas en español; las claves de i18n y `en.json` conservan «passcode»          |
| D16-1 | Se aprueba el sistema de ilustración y se encargan las ocho piezas                                         | Destraba los vacíos de D10 y permite retirar el *clipart* en inglés de «Elige un servicio»     |
| BO3   | La matriz de roles del back-office queda como está                                                         | Sin cambios de código; levanta el último bloqueo para dar acceso a personal real               |
| F6-1  | Archivo de Figma nuevo «Ayni · Perú»; el actual, histórico y de solo lectura                                | Plan por pasos en [figma-correcciones.md §2.1](figma-correcciones.md); queda F6-5 (quién y cuándo) |
| M4-4  | Las cadenas que suponían cadencia mensual se corrigen ahora, no cuando se active una cadencia              | **Hecha**: 21 cadenas, `GET /v1/me/circles` devuelve `cadence` y una prueba lo fija (COPAYNI-120) |

## El 9 de diciembre de 2026: el diseño queda cerrado

El archivo [Ayni · Perú](https://www.figma.com/design/5t4foJFcsN4l61zqHNfuOE/Ayni-%C2%B7-Per%C3%BA) está construido —fundaciones, 27 componentes, las 42 pantallas de la app y una página por propuesta— y ese día se cerraron las tres cosas que le faltaban:

- **Las ocho ilustraciones de D16-1**, en [`ayni-peru/ilustraciones/`](ayni-peru/README.md#21--las-ilustraciones) y en el archivo. Con ellas se puede retirar el *clipart* `gameya.png`, que está en inglés.
- **Seis colores nuevos** en `tokens.ts` (31 en total). No son decoración: el texto sobre `success100` daba 2,45:1 y sobre `streak100`, 2,99:1, así que **no pasaban el AA**. Ahora hay `onPrimary100`, `onSuccess100`, `onStreak100`, `errorSurface`, `errorBorder` y `onErrorSurface`, y los literales que había sueltos en D4 y D10 están ligados a ellos.
- **M4-2 en el archivo**: las pantallas decían todavía «passcode» mientras `es.json` decía «clave de acceso».

Ese mismo día, lo que el diseño destrabó pasó a la app: las ocho piezas se dibujan con `react-native-svg` en [`shared/illustrations/`](../../apps/mobile/src/presentation/shared/illustrations), «Elige un servicio» ya no monta el *clipart* en inglés, los estados vacíos de Juntas, Pagos e Historial usan las piezas nuevas, `Badge` y el chip de racha pintan con los tonos accesibles, y `catalogSamples.ts` está en español con el glosario de M4.

Lo que queda abierto —publicar la biblioteca, congelar el archivo heredado y lo que es decisión de UX, no de código— está en [ayni-peru §6](ayni-peru/README.md#6--lo-que-sigue-abierto).

## Lo que D17 destapó (11 de diciembre de 2026)

[D17](d17-juntas-privadas.html) nació para cubrir el «pendiente de diseño» de las juntas privadas y encontró que el bloqueo de esa épica **no es de diseño**:

- **Una familia de cuentas nuevas no puede llenar su junta a ninguna duración.** Medido con `SlotPricing` y `slotRestriction` reales: una cuenta con solo identidad verificada puede tomar **un solo turno** en juntas de 2 a 6 turnos, porque los intermedios exigen un documento de ingresos y los primeros una junta terminada. COPAYNI-163 relaja quién puede *abrir* una privada; nadie relajaba quién puede *tomar un turno* en ella. Era **D17-1**, y **se decidió el 12 de diciembre de 2026**: dentro de una junta privada los turnos intermedios no exigen comprobante de ingresos y el umbral para cobrar primero es 0, los cuatro requisitos leídos de configuración, uno por visibilidad (COPAYNI-168). Cambió la maqueta 4c, que ahora muestra un solo requisito.
- **Los enlaces profundos no existen.** `app.json` declara el esquema `ayni://` y nada más: sin `associatedDomains`, sin `intentFilters`, sin los dos ficheros de asociación, y sin ningún manejo de enlace entrante en la app —`CapturePendingReferralUseCase` existe y nadie lo llama—. «Abrir la invitación con la app instalada o no» (COPAYNI-162) se construye de cero y depende de un dominio servido, o sea de COPAYNI-12.
- **No hay límite técnico para juntas de 3, 4 o 5 turnos.** 4 y 5 admiten los 235 montos del catálogo —más que 6 y 12, que admiten 79— y la retención cubre *más* deuda cuanto más corta es la junta. Acotar la lista protege la densidad del pool público, un motivo que en una privada no existe.

## Aprobadas el 18 de diciembre de 2026

El PO aprueba **las tres propuestas que seguían sin aprobar**: [Cadencias](cadencias-propuestas.html),
[D10 · Estados](d10-estados.html) y [D13/BO7 · Back-office](d13-bo7-backoffice.html). Lo que aprobar
significa, propuesta por propuesta:

| Propuesta  | Qué queda fijado                                                                                                                       | Qué **no** cierra                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Cadencias  | Las pantallas de elegir frecuencia y turnos, los turnos con fecha real, los avisos por cadencia y el filtro del back-office               | Encender `CIRCLE_CADENCES_ENABLED`, que depende de CM1–CM4 (L6)      |
| D10        | Carga, error, vacío, sin conexión y sesión expirada, con los tokens reales                                                               | Q13 (antigüedad del dato) y Q14 (a dónde vuelve una sesión expirada en mitad de un pago). **Q12 se decidió el 19/12/2026**: ilustraciones de marca |
| D13 / BO7  | Marco, plantilla de página, mora (R20-1), doble aprobación y KYC. Con la aprobación, **BO10 queda en sí**: la pantalla «Hoy» se construye | BO11 (i18n del back-office) y BO12 (export CSV), que no son de maqueta |

Con esto, **ninguna propuesta de diseño queda sin aprobar**. Los pendientes de diseño que siguen
vivos son de archivo, no de maqueta: **F6-6 y F6-7** —congelar el heredado y publicar la
biblioteca—, las dos en la cuenta de Figma. A2, T1 y T2 se cerraron ese mismo día, y A1 el
19/12/2026 ([ayni-peru §6](ayni-peru/README.md#6--lo-que-sigue-abierto)).

## Un hallazgo que se repite — **resuelto entre el 18 y el 19 de diciembre de 2026**

El texto secundario del sistema de diseño, `neutral500` (`#898384`), daba 3,72:1 sobre tarjeta y
3,57:1 sobre fondo: **no alcanzaba el AA** de 4,5:1, y era justo el color del texto pequeño. Estas
propuestas ya usaban `neutral600` (`#726C6C`, 5,15:1) en su lugar; el 18/12/2026 lo hizo también la
app, en los **45 usos de texto** que tenía repartidos por 30 archivos. `neutral500` se queda en los
**7 usos que no son texto** —iconos de estado, el borde de un radio y el avatar por defecto—, que se
miden contra 3:1 y lo pasan.

El mismo problema, en otra forma, es el que resolvieron los tres tokens `on*100` del 9 de diciembre,
ya aplicados en [`Badge.tsx`](../../apps/mobile/src/presentation/shared/components/Badge.tsx) y en
el chip de racha.

Desde entonces el contraste no es una opinión:
[`contrast.test.ts`](../../apps/mobile/src/presentation/theme/contrast.test.ts) mide cada par
texto/fondo del sistema contra el AA, separa los que cumplen de la deuda conocida y falla si alguien
arregla uno de la segunda lista sin moverlo a la primera. Además **guarda el uso**: recorre
`presentation/` y falla si `neutral500` reaparece como color de texto. Escribirla destapó un caso que
ningún documento tenía: el `Badge` sólido `success` pintaba blanco sobre `#15B097`, **2,73:1**.
Era A1, y UX lo decidió el 19/12/2026: el fondo baja a `#0B6B5D`, el hex que la paleta ya tenía
como `onSuccess100`, y el par sube a **6,41:1** sin añadir ningún color.

El back-office tenía el mismo problema sin que nadie lo hubiera medido, y resultó peor: su modo
oscuro no sobrescribía los colores de estado, así que `--color-danger` —el color de los mensajes de
error de formulario— daba **2,51:1**. Corregido el 18/12/2026 junto con T2, y medido desde entonces
por [`tokens.test.ts`](../../apps/backoffice/src/presentation/tokens.test.ts).

Y el archivo de Figma tenía la tercera cara del mismo problema: las correcciones se hacían en el
código y nadie las bajaba al archivo. Al aplicar A1 allí, el 19/12/2026, aparecieron **36 sitios**
con los colores de antes —28 textos en `neutral500`, cinco etiquetas pintando el color de la
familia sobre su propia superficie suave y las variantes del propio `Badge`—, incluido el 2,45:1
que el código había corregido el 9 de diciembre. Está contado en
[ayni-peru §6](ayni-peru/README.md#6--lo-que-sigue-abierto). Es la deriva que ninguna prueba cubre:
miden cuánto vale cada token, no dónde se usa dentro del archivo.
