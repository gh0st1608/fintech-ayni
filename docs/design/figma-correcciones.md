# Figma §6 · Las seis correcciones, revisadas

Pendiente **§6** de [pending-scope](../pending-scope.md): seis incoherencias detectadas en el archivo de Figma (`wu18eeCY4284Te2ITa8W5X`), anotadas cuando ese archivo era la fuente del producto.

Antes de pedirle a UX que las corrija conviene comprobar una cosa: **ninguna de las seis sigue viva en la app**. Todas se resolvieron al implementar, y en cinco casos el dato ya no sale de una maqueta sino del backend. Así que §6 dejó de ser una lista de correcciones y pasó a ser una decisión: **para qué sirve hoy ese archivo**.

## 1. Triage

| #   | Lo que dice el Figma                                                                 | Estado en la app [H]                                                                                                                                       | ¿Corregir el Figma? |
| --- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 1   | Banner de referidos con **150 USD** en una pantalla y **150 MAD** en otra            | No existe el conflicto: `referrals.headline` usa `{{amount}}` y lo formatea con la moneda del dato (`useFormatMoney`). Ya **decidido por el PO el 10/11** (M5): no se corrige | **No**              |
| 2   | Dos planes de ahorro llamados **«Silver Saver»** (60 k y 100 k)                      | Renombrados: `platinum` → «Ahorro Platino» y `diamond` → «Ahorro Diamante» ([savings.md](../api/savings.md))                                                | **Sí**, ver §3      |
| 3   | Choose Duration: fecha de cobro **Apr 2024** anterior al inicio **Nov 2024**, y un total que no cuadra con el cashback | Las tres cifras —inicio, fecha de cobro y total— vienen de `GET /v1/savings/quote`. Una fecha imposible no se puede dibujar          | **No**              |
| 4   | Personal Info con etiquetas que no son Nombre / Apellido / Teléfono / Email          | Ya son exactamente esas cuatro (`profile.personalInfo.*`)                                                                                                   | Opcional            |
| 5   | Payout History: un ítem **«40,00 MAD … You have paid»** colocado en la pestaña Payouts | Las dos pestañas se llenan con transacciones reales filtradas por tipo: un pago no puede aparecer en «Cobros»                                              | **No**              |
| 6   | Payment Settings con el subtítulo copiado de Eligibility                             | No hay subtítulo copiado; la pantalla tiene su propio texto                                                                                                 | Opcional            |

**Resumen:** de las seis, solo la 2 merece tocarse, y por una razón que no tiene que ver con el error original (§3).

## 2. La decisión de fondo: qué es hoy el archivo de Figma — **decidida**

El archivo nació siendo un producto para Marruecos y Egipto: dírhams, árabe, Fawry, la marca «Dart» y el nombre «Game'ya». Encima de eso se añadió la página **Screens → «Propuestas D1–D16»**, aprobada el 11/11/2026, que sí es diseño de Ayni.

Es decir: **el mismo archivo contiene dos productos distintos**, y nada distingue uno de otro para quien lo abre. Ahí está el riesgo real, mucho más que en las seis erratas: cada pantalla nueva que alguien diseñe tomando como referencia la parte vieja reintroduce dírhams, «Dart» o pantallas que la app ya no tiene.

> **Decisión F6-1 (PO, 2026-12-08, con el criterio delegado al equipo técnico): archivo nuevo —opción C— y el viejo congelado como histórico —la parte de A que importa.**
>
> El encargo fue «alinear todo a la aplicación que estamos usando». Eso no se puede conseguir editando el archivo actual, y la razón no es de coste sino de verificabilidad: en un archivo que mezcla dos productos **no hay forma de demostrar que no quedó nada del viejo**. Si el criterio es «lo que está en el archivo es lo que es la app», hace falta un archivo cuyo contenido completo se haya puesto ahí a propósito. Dos razones más, concretas:
>
> - Los permisos, el historial y las bibliotecas publicadas de Figma son **por archivo**. Congelar lo heredado solo es real si vive en otro archivo; una página bloqueada dentro del mismo se desbloquea con un clic y sin rastro.
> - La biblioteca de componentes (§4.3) tiene que ser una **librería publicada** para que otros archivos la consuman. Publicarla desde el archivo mezclado arrastra sus estilos y sus páginas viejas al selector de activos de todo el equipo.
>
> Lo que **no** se hace: rehacer los diseños. El archivo nuevo no se dibuja desde cero (eso era el coste alto de C); se siembra con lo que ya existe y es correcto.

### 2.1 Plan ejecutable

Dos archivos, un solo nombre que se usa:

| Archivo                               | Qué es                                                                                                                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ayni · Perú** (nuevo)               | La única referencia de diseño. Lo que no esté aquí no es diseño de Ayni                                                                                                     |
| `wu18eeCY4284Te2ITa8W5X` (el de hoy)  | Se renombra a **«Archivo histórico — Dart/Game'ya (Marruecos, 2024). No usar como referencia»**, se pasa a solo lectura para todo el equipo y se enlaza desde el nuevo. No se corrige nada en él, con la excepción de §3 |

> **Estado al 9/12/2026: el plan está ejecutado.** El archivo existe —`5t4foJFcsN4l61zqHNfuOE`— con
> las fundaciones, los 27 componentes, las 42 pantallas y una página por propuesta. Los cinco pasos
> de abajo están hechos; lo que queda —publicar la biblioteca y congelar el heredado, que se hacen
> en la cuenta de Figma y no desde aquí— está en [ayni-peru §6](ayni-peru/README.md#6--lo-que-sigue-abierto).

Orden de trabajo, de más barato a más caro, cada paso útil por sí solo:

1. **Fundaciones (horas, no días).** **Hecho e importado en Figma:** [ayni-peru/tokens.json](ayni-peru/tokens.json), en formato DTCG, con los 31 colores, las 16 dimensiones, los 7 estilos de texto y las 3 familias que hay en [`tokens.ts`](../../apps/mobile/src/presentation/theme/tokens.ts). Se importa en Figma como variables y estilos. No se escribió a mano: lo genera `figmaTokens.test.ts`, que además **falla si alguien cambia `tokens.ts` y no lo regenera**.
2. **Biblioteca de componentes** (§4.3 y F6-3), construida sobre esas variables. **Hecha:** los **27** componentes con sus variantes y medidas reales, extraídas del código, en [ayni-peru/componentes.md](ayni-peru/componentes.md). La fuente son los componentes, no una maqueta.
3. **Las pantallas que la app ya tiene**, página por área. **Dibujadas.** Son **42**: las 45 rutas de [`src/app/`](../../apps/mobile/src/app) menos tres que no tienen interfaz —la ruta ancla `index.tsx`, el botón central `join-action.tsx` y el enlace de invitación `invite.tsx`, que redirige—. El inventario completo, con la ruta de cada una y los grupos de `es.json` de donde se copia su texto, está en [ayni-peru/pantallas.md](ayni-peru/pantallas.md):

   | Página del archivo nuevo | Pantallas |
   | ------------------------ | --------- |
   | Entrada                  | 4         |
   | Inicio y juntas          | 3         |
   | Unirse                   | 9         |
   | Pagos                    | 11        |
   | Perfil y documentos      | 9         |
   | Acuerdos                 | 3         |
   | Avisos                   | 2         |
   | Catálogo del DS          | 1         |
   | **Total**                | **42**    |

   Cada pantalla se dibuja **mirando la app**, no el archivo viejo. Los textos se copian de [`es.json`](../../apps/mobile/src/presentation/i18n/locales/es.json) (F6-4), nunca se reescriben en Figma.
4. **Las pantallas propuestas y aún no construidas**: [D9](d9-passcode-biometria.html), [D10](d10-estados.html), [D13/BO7](d13-bo7-backoffice.html), [D14](d14-selector-pais.html) —con la decisión D14-1 ya tomada, así que su hoja de países **no** se dibuja—, [D15](d15-marca.html) y [D16](d16-servicio-carrusel-ilustraciones.html). Las maquetas HTML de esas propuestas están hechas con los tokens reales y se pueden importar con un plugin de HTML a Figma como punto de partida medible.
5. **Las ocho ilustraciones** de D16 (D16-1). **Hechas:** en [ayni-peru/ilustraciones/](ayni-peru/ilustraciones/) y en el archivo.

Los pasos 1 a 3 son el «alinear todo a la app». El 4 y el 5 son diseño nuevo y pueden ir después, o en paralelo si hay dos manos.

### 2.2 Cómo se nota que funcionó

Tres comprobaciones, no una opinión:

- Buscar «MAD», «dírham», «Dart», «Game'ya» y «Silver Saver» en el archivo nuevo no devuelve nada. En el viejo seguirán estando, y da igual.
- Las 42 pantallas del paso 3 existen y sus textos coinciden con `es.json`.
- El archivo viejo está en solo lectura y su nombre lo dice; nadie necesita saber qué páginas de él eran válidas.

## 3. Por qué la 2 sí

Los nombres de los planes de ahorro **no son solo diseño**: son claves de contenido (`saving.plans.lite`, `.bronze`, `.silver`, `.gold`, `.platinum`, `.diamond`) y en la app ya salen de los JSON de idioma. Un Figma con dos «Silver Saver» no produce un error visual: produce una conversación equivocada cada vez que alguien dice «el plan Silver». Conviene renombrarlos en el Figma aunque el archivo pase a ser histórico, por tres minutos de trabajo:

| Plan   | Figma         | Nombre real (es)  | Nombre real (en) |
| ------ | ------------- | ----------------- | ---------------- |
| 3.000  | Lite Saver    | Ahorro Lite       | Lite             |
| 6.000  | Bronze Saver  | Ahorro Bronce     | Bronze           |
| 12.000 | Silver Saver  | Ahorro Plata      | Silver           |
| 30.000 | Gold Saver    | Ahorro Oro        | Gold             |
| 60.000 | ~~Silver Saver~~ | **Ahorro Platino** | **Platinum**  |
| 100.000 | ~~Silver Saver~~ | **Ahorro Diamante** | **Diamond** |

Los montos siguen pendientes de confirmar con el PO (R6, M6): la tabla recoge los del adaptador, no una decisión.

## 4. Lo que sí hacía falta en Figma, y no estaba en §6 — **hecho**

Las tres cosas que valían más que las seis erratas. Las tres están en el archivo nuevo desde el 9/12/2026:

1. **Las pantallas propuestas y no construidas**, una página por propuesta: [D9](d9-passcode-biometria.html), [D10](d10-estados.html), [D13/BO7](d13-bo7-backoffice.html), [D15](d15-marca.html), [D16](d16-servicio-carrusel-ilustraciones.html), las cadencias y **D4**, que no tiene maqueta HTML y vive solo en Figma. De [D14](d14-selector-pais.html) está la página, pero **no la hoja de países**: D14-1 la dejó fuera.
2. **Las ilustraciones** de [D16](d16-servicio-carrusel-ilustraciones.html): las ocho piezas, en [ayni-peru/ilustraciones/](ayni-peru/ilustraciones/) y en el archivo. Queda el paso de app: retirar el *clipart* `gameya.png`, que dice «JOIN» en inglés (COPAYNI-87).
3. **La biblioteca de componentes**: los **27** componentes de la app (`Button`, `TextField`, `Card`, `RadioCard`, `BottomSheet`, `Badge`, `EmptyState`…) están construidos en Figma sobre las variables, con sus variantes. Falta **publicarla**, que solo hace falta si otro archivo va a consumirlos (F6-7).

## 5. Preguntas abiertas

| #     | Pregunta                                                                                                                                                              | Para    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| ~~F6-1~~ | **Decidida (2026-12-08): archivo nuevo «Ayni · Perú», y el actual congelado como histórico.** Plan en §2.1                                                                 | PO ✓ |
| ~~F6-2~~ | **Decidida (2026-12-08): desde lo que ya existe**, en este orden: tokens → biblioteca de componentes → las 42 pantallas de la app → las maquetas HTML de estas propuestas. Desde cero, nada | UX ✓ |
| ~~F6-3~~ | **Decidida (2026-12-08): sí, y es el paso 2**, antes de dibujar pantallas: dibujar 42 pantallas sin biblioteca es hacer el trabajo dos veces                               | PO ✓ |
| ~~F6-4~~ | **Decidida (2026-12-08): `es.json`.** Es lo que significa alinear el Figma a la app: el archivo muestra textos copiados de ahí, nunca al revés, y un cambio de texto se hace en la app y después se refleja | PO ✓ |
| ~~F6-5~~ | **Resuelta de hecho (2026-12-09): el trabajo está hecho** y el archivo construido. Lo que queda no es «quién dibuja», sino dos operaciones en la cuenta de Figma: publicar la biblioteca y congelar el heredado | UX ✓ |
| F6-6  | **Congelar `wu18eeCY4284Te2ITa8W5X`**: renombrarlo y pasarlo a solo lectura. Comprobado el 18/12/2026: **ninguna de las tres partes se puede automatizar**. Renombrar lo rechaza el propio Figma (`Setting the document name is currently not supported`), y mover el archivo y cambiar permisos no están en el plugin API ni en la REST API. Mientras no se haga, siguen existiendo dos archivos que parecen válidos | UX |
| F6-7  | **Publicar la biblioteca** del archivo nuevo. El plan del equipo es **Professional**, que sí publica bibliotecas, así que es una acción en la interfaz y no un límite de plan. Dentro del archivo los 27 componentes ya se usan; publicarla hace falta solo si otro archivo va a consumirlos | UX |
