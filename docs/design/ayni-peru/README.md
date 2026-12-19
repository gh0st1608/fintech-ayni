# Ayni · Perú — el archivo de Figma

El archivo nuevo que sustituye al heredado, por la decisión **F6-1 del 8/12/2026**
([por qué, en figma-correcciones.md §2](../figma-correcciones.md)).

**Existe y está construido:** [`5t4foJFcsN4l61zqHNfuOE`](https://www.figma.com/design/5t4foJFcsN4l61zqHNfuOE/Ayni-%C2%B7-Per%C3%BA).
Los pasos 1 a 3 de §3 —fundaciones, biblioteca y las 42 pantallas— están hechos allí. Esta carpeta
dejó de ser una semilla y es ahora **la especificación contra la que se comprueba el archivo**: lo
que dicen `tokens.json`, `componentes.md` y `pantallas.md` es lo que tiene que haber en Figma.

> Cuando el archivo y estos documentos no coincidan, **manda el archivo** para el diseño y manda el
> **código** para los textos y los tokens (F6-4). Estos documentos se corrigen; no al revés.

## 1 · Los dos archivos

| Archivo                                  | Qué es                                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Ayni · Perú** `5t4foJFcsN4l61zqHNfuOE` | La única referencia de diseño. Lo que no esté aquí no es diseño de Ayni                          |
| `wu18eeCY4284Te2ITa8W5X` (el heredado)   | Pasa a **«Archivo histórico — Dart/Game'ya (Marruecos, 2024). No usar como referencia»**, en solo lectura |

El viejo no se corrige. Nació siendo un producto para Marruecos y Egipto —dírhams, árabe, Fawry,
la marca «Dart», el nombre «Game'ya»— y encima se le añadió la página de propuestas D1–D16 de
Ayni, sin que nada distinga una cosa de la otra. Alinearlo a la app editándolo no es verificable:
en un archivo mezclado no hay forma de demostrar que no quedó nada del viejo. La excepción son los
dos planes «Silver Saver» duplicados, que sí se renombran allí porque son nombres de contenido y
provocan conversaciones equivocadas ([§3 de figma-correcciones](../figma-correcciones.md)).

## 2 · Qué hay en esta carpeta

| Archivo                            | Para qué                                                                                                        | Estado      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------- |
| [tokens.json](tokens.json)         | Variables y estilos de Figma: 31 colores, 16 dimensiones, 7 escalas de texto, 3 familias. Formato DTCG, importable | Importado   |
| [componentes.md](componentes.md)   | Los 27 componentes del design system con sus variantes y medidas reales, extraídas del código                     | Construidos |
| [pantallas.md](pantallas.md)       | Las 42 pantallas que la app tiene hoy, con su ruta y los grupos de `es.json` de donde se copia su texto           | Dibujadas   |
| [ilustraciones/](ilustraciones/)   | Las ocho piezas de D16-1 en SVG, con la retícula y la paleta de [D16](../d16-servicio-carrusel-ilustraciones.html) | Hechas      |

`tokens.json` **no se edita a mano**. Lo genera una prueba a partir de
[`tokens.ts`](../../../apps/mobile/src/presentation/theme/tokens.ts):

```bash
cd apps/mobile
UPDATE_FIGMA_TOKENS=1 npx jest figmaTokens   # regenerar
npx jest figmaTokens                         # comprobar
```

Esa prueba ([`figmaTokens.test.ts`](../../../apps/mobile/src/presentation/theme/figmaTokens.test.ts))
es la que impide que el Figma y el código se separen con el tiempo: si alguien cambia un color en
`tokens.ts` y no regenera el JSON, la CI falla. Es el mismo recurso que ya usa el repositorio con
`read-points.spec.ts` para los parámetros versionados.

Lo que la prueba **no** cubre está en §6: ata `tokens.ts` con `tokens.json`, pero nada ata
`tokens.json` con lo que hay dentro de Figma.

### 2.1 · Las ilustraciones

Las ocho piezas de D16-1, en [`ilustraciones/`](ilustraciones/). Todas comparten la retícula de
[D16 §2](../d16-servicio-carrusel-ilustraciones.html): lienzo de 160×160, círculo de fondo de radio
66 en `primary100` o `success100`, trazo de 4 con extremos redondeados, solo colores de
`tokens.ts` y ningún texto dentro del dibujo.

| Pieza              | Dónde se usa                              |
| ------------------ | ----------------------------------------- |
| `junta.svg`        | «Elige un servicio» · tarjeta de junta    |
| `ahorro.svg`       | «Elige un servicio» · tarjeta de ahorro   |
| `vacio-juntas.svg` | Juntas, sin ninguna junta todavía         |
| `vacio-pagos.svg`  | Pagos, sin movimientos                    |
| `documento.svg`    | Mis documentos · documento aprobado       |
| `cobro.svg`        | Cobro recibido                            |
| `racha.svg`        | Racha de pagos al día                     |
| `sin-conexion.svg` | Aviso de sin conexión (D10)               |

Sustituyeron al *clipart* `gameya.png`, que estaba en inglés («JOIN») y es lo que D16-1 venía a
retirar: el fichero ya no existe. En la app viven como componentes de `react-native-svg` en
[`src/presentation/shared/illustrations/`](../../../apps/mobile/src/presentation/shared/illustrations),
no como PNG, así que escalan y usan los tokens directamente. **Las fuentes de esta carpeta y los
componentes son dos copias del mismo dibujo:** si una pieza cambia, cambia en las dos.

Tamaños, según [D16 §1](../d16-servicio-carrusel-ilustraciones.html): 160 en el estado vacío, 120
en una hoja y 56 en una fila de lista. La maqueta 2a del propio documento las pinta a **72** en la
tarjeta de «Elige un servicio», que es lo que hace la app; la tabla de tamaños de D16 dice 160 para
ese caso, y esa contradicción sigue abierta en el documento.

## 3 · El orden del trabajo

Cada paso sirve por sí solo; el siguiente se apoya en el anterior.

| # | Paso                                                                      | Dónde                               | Estado                           |
| - | ------------------------------------------------------------------------- | ----------------------------------- | -------------------------------- |
| 1 | Fundaciones: variables y estilos                                          | [tokens.json](tokens.json)          | **Hecho**                        |
| 2 | Biblioteca de componentes                                                 | [componentes.md](componentes.md)    | **Hecha**; falta publicarla (§6) |
| 3 | Las 42 pantallas que la app ya tiene                                      | [pantallas.md](pantallas.md)        | **Hechas**                       |
| 4 | Las pantallas propuestas y no construidas: D4, D9, D10, D13/BO7, D15, D16, D17 | [las propuestas](../README.md)      | **Hechas** como páginas aparte   |
| 5 | Las ocho ilustraciones de D16 (D16-1 aprobada)                            | [ilustraciones/](ilustraciones/)    | **Hechas**                       |

Las 27 páginas del archivo, en el orden en que están (la de D17 se añadió el 12/12/2026):

| Bloque      | Páginas                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| Portada     | Portada, Fundaciones                                                                                                 |
| Componentes | Acción (3), Contenedores (5), Listas y filas (4), Formularios (7), Señales y estados (6), más TabBar y StackHeader    |
| Pantallas   | Entrada (4), Inicio y juntas (3), Unirse (9), Pagos (11), Perfil y documentos (9), Acuerdos (3), Avisos (2), Catálogo (1) |
| Propuestas  | Cadencias, D4, D9, D10, D14, D15, D16, D13/BO7, D17                                                                  |

**No se dibuja la hoja de selección de país** (D14): la decisión D14-1 dejó solo Perú al lanzar, con
prefijo fijo 🇵🇪 +51. Su página documenta la hoja para cuando exista la opción B de
[D14 §4](../d14-selector-pais.html).

## 4 · Cómo se sabe que funcionó

Tres comprobaciones, no una opinión. Las tres, pasadas sobre el archivo:

- **El vocabulario heredado no está.** Buscando en los textos y en los nombres de capa de las 27
  páginas: «MAD», «dírham» y «Silver Saver» no aparecen. «Dart» y «Game'ya» aparecen **solo** en
  notas que explican de dónde vienen y en qué se cambiaron, y en nombres de capa que apuntan a
  identificadores que existen en el código (`gameya.png`, `GameyaIntro`). «Fawry» aparece solo en
  la nota que señala que `catalogSamples.ts` sigue en inglés. Ninguna aparición es contenido de
  producto.
- **Las 42 pantallas existen.** Cuatro en Entrada, 3 en Inicio y juntas, 9 en Unirse, 11 en Pagos,
  9 en Perfil y documentos, 3 en Acuerdos, 2 en Avisos y 1 en Catálogo, cada una con su ruta en el
  nombre de capa, igual que en [pantallas.md](pantallas.md).
- **Los textos salen de `es.json`.** La última comprobación de esto es M4-2: cuando la app cambió
  «passcode» por «clave de acceso», el archivo decía todavía «passcode» en cinco sitios y sus notas
  lo daban por pendiente. Ya está corregido, y la pantalla se llama «Clave de acceso ·
  profile/passcode».

Lo que **no** se ha comprobado desde aquí: que el archivo heredado se haya renombrado y puesto en
solo lectura. Eso se hace en la cuenta de Figma y no deja rastro en este archivo (§6).

## 5 · Los colores, y por qué son 31

Los seis que se añadieron el 9/12/2026 salen de una regla de contraste, no de un capricho de
diseño: el texto sobre las superficies suaves del sistema **no llegaba al AA de 4,5:1**.

| Token            | Valor     | Para qué                                                       |
| ---------------- | --------- | -------------------------------------------------------------- |
| `errorSurface`   | `#FDF4F4` | Fondo de la tarjeta de documento rechazado (D4 · 6, D10 · 5b)  |
| `errorBorder`    | `#EEC4C1` | Su borde                                                       |
| `onErrorSurface` | `#8D2832` | Su texto: 7,9:1, frente a 5,0:1 de `error`                     |
| `onPrimary100`   | `#253F93` | Texto sobre `primary100`                                       |
| `onSuccess100`   | `#0B6B5D` | Texto sobre `success100`: `success` ahí da **2,45:1**          |
| `onStreak100`    | `#9C3608` | Texto sobre `streak100`: `streak` ahí da **2,99:1**            |

`primary` sobre `primary100` ya pasaba (5,5:1); `onPrimary100` existe para que las tres etiquetas
sigan la misma regla y nadie tenga que acordarse de cuál sí y cuál no.

Esto **no era solo diseño**: [`Badge.tsx`](../../../apps/mobile/src/presentation/shared/components/Badge.tsx)
pintaba el tono `successSubtle` como `success` sobre `success100` —el 2,45:1 de la tabla— y el chip
de racha de Inicio hacía lo mismo con `streak` sobre `streak100`. **Los dos ya usan el token nuevo.**

Que no vuelva a pasar lo fija una prueba,
[`contrast.test.ts`](../../../apps/mobile/src/presentation/theme/contrast.test.ts): mide cada par
texto/fondo del sistema contra el AA y tiene dos listas, la de los que cumplen y la de la deuda
conocida. Si alguien arregla uno de la segunda, la prueba falla hasta que lo mueva a la primera,
porque una lista de deuda que no se mantiene miente. Escribirla destapó un tercer caso que nadie
había medido: el `Badge` sólido `success` (A1 en §6).

## 6 · Lo que sigue abierto

Al 18/12/2026 quedan **dos**, y las dos son operaciones en la cuenta de Figma, no trabajo de
archivo ni de código. A2, T1 y T2 se cerraron ese día; abajo, lo que se hizo.

| #    | Qué                                                                                                                                                                                                 | Para |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| F6-5 | **Publicar la biblioteca.** Los 27 componentes están construidos y el plan es Professional, que sí publica bibliotecas. Dentro del archivo no hace falta; para que otro archivo los consuma, sí          | UX   |
| F6-6 | **Congelar el heredado:** renombrar `wu18eeCY4284Te2ITa8W5X` y pasarlo a solo lectura. **Las tres partes son manuales.** El 18/12/2026 se intentó renombrarlo desde el plugin API y Figma lo rechaza: `Setting the document name is currently not supported`. Mover y permisos tampoco están en el plugin API ni en la REST API | UX   |

### Lo cerrado el 18 de diciembre de 2026

**A2 · `neutral500` ya no pinta texto.** Eran 52 usos en 35 archivos, y al leerlos uno a uno
resultaron **45 de texto y 7 que no lo son** (cinco mapas de iconos de estado, el borde del radio
de «Tarjetas guardadas» y el avatar por defecto del perfil). Los 45 pasaron a `neutral600`
(5,15:1 sobre tarjeta, 4,93:1 sobre fondo), que ya existía y ya estaba en la lista de los que
cumplen. El token **no se retira**: se acota a iconos y bordes, que se miden contra 3:1 y pasan.
Lo que impide que vuelva es una **guarda de uso** en
[`contrast.test.ts`](../../../apps/mobile/src/presentation/theme/contrast.test.ts): recorre
`presentation/` y falla si `colors.neutral500` aparece en más sitios que los siete declarados. Una
regla que no se comprueba dura un PR.

**T1 · la deriva entre código y archivo ya se ve desde el repositorio.** Comprobado token a token
contra las variables del archivo: los **31 colores coinciden uno a uno** y las **16 dimensiones
coinciden en valor**, así que no había deriva que arreglar. Lo que sí apareció son dos reglas de
mapeo que nadie había escrito, y que son la razón por la que un volcado 1:1 habría roto cosas:

- En Figma las dimensiones **se agrupan con barra** (`spacing/xxs`), y en el código con guion.
- La colección **Font no guarda lo mismo** que el código, y hace bien: ahí van familia y estilo
  («Outfit» + «Light»), que es lo que Figma necesita para componer texto, mientras el código guarda
  el identificador de la fuente cargada en React Native (`Outfit_300Light`). Son 4 variables frente
  a 3 tokens: la cuarta es `family`.

Eso queda anotado en [tokens.sync.json](tokens.sync.json), con el hash del JSON en el último
empuje. Si alguien cambia un token y no empuja, `figmaTokens.test.ts` falla y dice qué hacer. La
API de variables de Figma, que permitiría comprobarlo desde CI, es de plan Enterprise; este es
Professional, así que la marca en el repositorio es el control que sí se puede tener.

**T2 · la colección «Back-office» sale de una prueba, y el modo oscuro era un fallo real.** Los
seis pares de aviso no eran una invención del archivo: estaban en
[propuestas.css](../propuestas.css), a pelo, y la maqueta D13/BO7 —aprobada ese mismo día— los usa.
Así que no se quitaron de Figma: **se promovieron a tokens** en
[`index.css`](../../../apps/backoffice/src/index.css). Al escribir la prueba que los mide
aparecieron tres fallos que nadie había visto porque nada los medía:

| Fallo                                                                                                      | Antes                 | Ahora                              |
| ---------------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------- |
| El modo oscuro no sobrescribía los tres colores de estado. `--color-danger` es el color de los **mensajes de error de formulario** | 2,51:1 sobre superficie | `#cf7671`, 5,06:1                  |
| Lo mismo con `success` y `warning` en oscuro                                                                 | 3,16:1 y 3,87:1       | `#569e6b` y `#be8229`, > 5:1       |
| `--color-warning` tampoco pasaba en **claro**, y un back-office acaba poniendo el ámbar en texto            | 4,24:1 sobre blanco   | `#9c5c00`, 5,32:1                  |

La colección del archivo quedó reconciliada con el CSS: **17 variables con el nombre del CSS**
(`ink-soft`, `ok-border`… en vez de `inkSoft`, `okBorde`), **dos modos** —Claro y Oscuro— con sus 17
valores cada uno, **ámbitos específicos** en lugar de `ALL_SCOPES` en las 17, y **sintaxis de código
`var(--color-*)`**, que es lo que ata cada variable a su token sin tabla de traducción. Comprobado
en una lectura aparte: cero diferencias. Lo genera
[`tokens.test.ts`](../../../apps/backoffice/src/presentation/tokens.test.ts) en
[tokens-backoffice.json](tokens-backoffice.json).
