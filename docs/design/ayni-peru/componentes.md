# Ayni · Perú — la biblioteca de componentes

Especificación para el paso 2 de [README](README.md): qué componentes tiene que contener la
biblioteca de Figma, con sus variantes y sus medidas reales.

**La fuente es el código**, no una maqueta:
[`apps/mobile/src/presentation/shared/components/`](../../../apps/mobile/src/presentation/shared/components).
Si una variante no está aquí, no existe; si está aquí y no en Figma, falta. Los valores con nombre
(`spacing.lg`, `radius.md`, `colors.primary`) son los de
[tokens.json](tokens.json), así que el componente de Figma se construye **sobre las variables**, no
con números escritos a mano.

La comprobación visual es la pantalla `/catalog` de la app, en entorno de desarrollo. Su advertencia
está en [pantallas.md §8](pantallas.md): sus textos de ejemplo son del Figma heredado y no sirven
para copiar palabras.

## Lo primero, porque se va a notar

La hoja [propuestas.css](../propuestas.css) de las propuestas D9–D16 tiene clases de botón
—`.btn.quiet`, `.btn.ghost`— que **no existen en el código**: el `Button` real solo tiene
`primary` y `secondary`. Son licencias de maqueta. La biblioteca de Figma lleva únicamente las dos
variantes reales; donde una propuesta use un botón terciario, se resuelve con un `Pressable` con
texto, como ya hacen las pantallas de hoy.

## 1 · Tipografía y texto

`AppText` es el único componente de texto. Siete estilos, en una familia de tres pesos.

| Estilo      | Tamaño / interlineado | Uso                                     |
| ----------- | --------------------- | --------------------------------------- |
| `footnote`  | 10 / 12               | Etiquetas de `Badge`, pies              |
| `caption`   | 12 / 14,4             | Texto secundario, ayudas, errores       |
| `body`      | 14 / 16,8             | Texto corrido, campos                   |
| `highlight` | 16 / 19,2             | Etiqueta de botón, títulos de tarjeta   |
| `title`     | 22 / 26,4             | Título de pantalla                      |
| `display`   | 28 / 33,6             | Cifras de dinero                        |
| `hero`      | 32 / 38,4             | Titular del onboarding                  |

Pesos: `light` (Outfit 300), `regular` (400), `semibold` (600). **En Android el peso se elige por
familia**, no con `fontWeight`: en Figma hay que usar los tres estilos de fuente, no un peso
sintético.

**Hallazgo que la biblioteca debe arreglar en origen:** `neutral500` (`#898384`) da ≈ 3,6:1 sobre
blanco y no alcanza el AA de 4,5:1, y es justo el color del texto pequeño. Las propuestas D9–D16
usan `neutral600` (`#726C6C`, ≈ 4,8:1). La biblioteca debe nacer con `neutral600` como color de
texto secundario, y cambiarlo en `tokens.ts` merece su propio ticket.

## 2 · Los 27 componentes

Props reales, extraídas de cada archivo. `?` es opcional.

### Acción

| Componente     | Props                                                                   | Medidas                                                                                 |
| -------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `Button`       | `label`, `variant? primary \| secondary`, `loading?`, `disabled?`        | alto mín. 52, radio `md` (12), padding horiz. `l` (20); texto `highlight`/semibold. `primary`: fondo `primary`. `secondary`: fondo `surface` con borde 1 `primary`. Deshabilitado: `secondary200`. Pulsado: opacidad 0,85 |
| `JoinTabButton`| `accessibilityLabel`, `onPress`                                          | Botón central de la barra de pestañas                                                    |
| `Chevron`      | `color?`                                                                 | Indicador de «entra aquí» en filas y tarjetas                                            |

`Button` con `loading` bloquea el doble envío y muestra un `ActivityIndicator` en lugar del texto:
son **dos estados distintos** en Figma, no uno con el texto tapado.

### Contenedores

| Componente   | Props                                                                                  | Medidas                                                                                      |
| ------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `Card`       | `children`, `onPress?`, `selected?`, `disabled?`, `accessibilityLabel?`, `style?`       | fondo `background`, borde 1 `secondary100`, radio `md`, padding `lg` (16). Seleccionada: borde `primary` y fondo `surface`. Deshabilitada: opacidad 0,5 |
| `Screen`     | `edges?`                                                                                | Marco de pantalla con áreas seguras                                                           |
| `BottomSheet`| `visible`, `title`, `onClose`, `closeAccessibilityLabel`, `children`                    | radios superiores `lg` (24), padding horiz. y sup. `l` (20), fondo `surface`, velo `overlay` (negro al 40 %); el cierre ocupa 48×48 |
| `BrandHeader`| `actions?`                                                                              | Cabecera con el wordmark                                                                      |
| `Wordmark`   | `size? title \| display \| hero`, `color?`, `decorative?`                                | «ayni» en Outfit; ver [D15](../d15-marca.html) para la construcción de la marca              |

### Listas y filas

| Componente      | Props                                                                                                   | Medidas                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ListItem`      | `title`, `description?`, `icon?`, `iconColor?`, `trailing?`, `extra?`, `onPress?`, `disabled?`, `accessibilityHint?` | alto mín. 48, padding horiz. `lg` / vert. `m` (14), radio `md`, borde 1 `secondary100`, fondo `background` |
| `RadioCard`     | `title`, `description?`, `icon?`, `badge?`, `selected`, `onSelect`, `disabled?`, `disabledReason?`, `plain?` | alto mín. 48, padding `lg`, radio `md`; círculo de 20 con borde 1,5. `plain` quita la caja. `disabledReason` se muestra: una opción deshabilitada **dice por qué** |
| `SegmentedTabs` | `options`, `selectedKey`, `onChange`                                                                     | pestañas de alto mín. 48, radio `md`; activa con fondo `primary`, inactiva `background` con borde `secondary100` |
| `CircleCard`    | `totalAmount`, `installmentAmount`, `installmentPeriod`, `months`, `turnIndex?`, `turnLabel?`, `startLabel`, `endLabel`, `durationLabel`, `feesLabel`, `feesAmount`, `badge?`, `action?`, `onPress?` | La tarjeta de junta. La línea de turnos es decorativa y oculta al lector de pantalla  |

`CircleCard` recibe **textos ya formateados**, no números: `installmentPeriod` es `/mes`,
`/quincena` o `/semana` y `durationLabel` «12 meses», «12 quincenas» o «12 semanas», según la
cadencia (COPAYNI-120). En Figma hay que variantear esas dos etiquetas, no dejarlas fijas en mes.

### Formularios

| Componente   | Props                                                                                                        | Medidas                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `TextField`  | `label`, `hideLabel?`, `error?`, `icon?`, más las de `TextInput`                                              | caja de alto mín. 52, radio `md`, borde 1, padding horiz. `lg`, fondo `surface`; solo lectura: `secondary100`. Texto `body`/regular |
| `PhoneInput` | `label`, `regionCode`, `callingCode`, `value`, `onChangeText`, `onPressCountry?`, `countryAccessibilityLabel?`, `placeholder?`, `error?`, `editable?` | Con **D14-1** el control de país queda fijo en 🇵🇪 +51 y sin desplegable: `onPressCountry` deja de usarse en el alta |
| `OTPInput`   | `label`, `value`, `onChange`, `onComplete?`, `length?`, `error?`, `editable?`, `autoFocus?`                   | casillas de 40×52, radio `base` (8), borde 1, fondo `surface`; el campo real es invisible de 1×1 y las casillas son su representación |
| `Checkbox`   | `label`, `checked`, `onChange`, `disabled?`                                                                   | fila de alto mín. 48; caja de 18×18, radio `s` (4); marcada con fondo `primary`, sin marcar con borde 1,5 `borderNormal` |
| `Toggle`     | `label`, `description?`, `value`, `onValueChange`, `disabled?`                                                | fila de alto mín. 48 con texto a la izquierda y el interruptor nativo a la derecha             |
| `Slider`     | `value`, `onChange`, `accessibilityLabel`, `formatValue`, `disabled?`, más el rango                           | zona táctil de 48 de alto; carril de 4 con radio completo (`secondary200`), relleno `primary`, pomo de 24 con borde 2 `primary` y fondo `surface` |
| `FieldError` | `message?`                                                                                                     | Error bajo el campo, en `caption` y color `error`                                              |
| `CountrySheet`| `visible`, `selected`, `onSelect`, `onClose`                                                                  | Hoja de selección de país. **Con D14-1 no se dibuja**: queda para cuando exista la opción B de [D14 §4](../d14-selector-pais.html) |

### Señales y estados

| Componente      | Props                                                                      | Medidas                                                                                      |
| --------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `Badge`         | `label`, `tone? primary \| success \| subtle \| successSubtle`              | radio `s` (4), padding `xs`/`xxs`, texto `footnote`/semibold. `primary`: fondo `primary` sobre blanco. `success`: `success`. `subtle`: `primary100` con texto `primary`. `successSubtle`: `success100` con texto `success` |
| `InfoBanner`    | `message`, `illustration?`, `link?`                                         | fondo `primary100`, radio `md`, padding `lg`; la ilustración ocupa 48×48                      |
| `EmptyState`    | `title`, `description?`, `illustration?`, `illustrationSize?`, `action? {label, onPress, variant: button \| link}` | centrado, padding vertical `xl` (28); la acción puede ser botón o enlace. Las ilustraciones son las ocho de [D16](../d16-servicio-carrusel-ilustraciones.html), ya aprobadas |
| `OfflineBanner` | —                                                                            | Aviso de «sin conexión» para toda la app: aparece con el primer error de red y se va con la primera respuesta ([D10](../d10-estados.html)) |
| `Stepper`       | `current`, `total`, `accessibilityLabel`                                     | segmentos de 4 de alto con radio completo, separados `xs`; hechos en `primary`, pendientes en `secondary200` |
| `ComingSoon`    | `title`                                                                      | Pantalla de «todavía no»                                                                       |

## 3 · Elevación, que no está en los tokens

`elevation` no es un valor sino dos, porque iOS y Android no la expresan igual. Por eso no está en
[tokens.json](tokens.json) y hay que reproducirla a mano en los efectos de Figma:

| Nivel | iOS (sombra)                                                      | Android       |
| ----- | ----------------------------------------------------------------- | ------------- |
| `sm`  | desplazamiento Y 1, difuminado 3, opacidad 8 %, color `black`      | `elevation 1` |
| `md`  | desplazamiento Y 4, difuminado 12, opacidad 12 %, color `black`    | `elevation 4` |

En Figma se dibuja la sombra de iOS, que es la que se puede representar, con una nota de que en
Android la pone el sistema.

## 4 · Dos colores que no son hexadecimales

`overlay` (`rgba(10,10,11,0.4)`) y `errorSurfaceOnDark` (`rgba(192,55,68,0.2)`) salen en
`tokens.json` como cadenas `rgba(...)`, porque es lo que dice el código. La mayoría de los
importadores de tokens las entiende; si el que se use no, se crean esas dos variables a mano como
color con opacidad y se deja constancia aquí.

## 5 · Cómo se comprueba que la biblioteca está completa

1. Los 27 componentes de §2 existen como componente de Figma, con sus variantes y ninguna de más.
2. Ningún componente tiene colores, radios ni espaciados escritos a mano: todos apuntan a una
   variable de [tokens.json](tokens.json).
3. Las áreas táctiles de 48 se respetan: `ListItem`, `RadioCard`, `SegmentedTabs`, `Checkbox`,
   `Toggle`, `Slider`, el cierre de `BottomSheet` y los enlaces de `EmptyState`.
4. El texto secundario usa `neutral600`, no `neutral500` (§1).
5. `Button` tiene dos variantes, no cuatro.
