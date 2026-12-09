# Ayni · Perú — el archivo de Figma nuevo

Semilla del archivo de diseño que sustituye al heredado, por la decisión **F6-1 del 8/12/2026**
([por qué, en figma-correcciones.md §2](../figma-correcciones.md)).

Lo que hay aquí es **todo lo que se puede preparar desde el repositorio**. Crear el archivo en
Figma, importar los tokens y publicar la biblioteca lo tiene que hacer alguien con acceso a la
cuenta de Figma: desde aquí no hay integración con Figma, así que no se ha tocado ningún archivo
suyo. §4 dice exactamente qué hacer allí, en orden.

## 1 · Los dos archivos

| Archivo                               | Qué es                                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Ayni · Perú** (por crear)           | La única referencia de diseño. Lo que no esté aquí no es diseño de Ayni                          |
| `wu18eeCY4284Te2ITa8W5X` (el de hoy)  | Pasa a **«Archivo histórico — Dart/Game'ya (Marruecos, 2024). No usar como referencia»**, en solo lectura |

El viejo no se corrige. Nació siendo un producto para Marruecos y Egipto —dírhams, árabe, Fawry,
la marca «Dart», el nombre «Game'ya»— y encima se le añadió la página de propuestas D1–D16 de
Ayni, sin que nada distinga una cosa de la otra. Alinearlo a la app editándolo no es verificable:
en un archivo mezclado no hay forma de demostrar que no quedó nada del viejo. La excepción son los
dos planes «Silver Saver» duplicados, que sí se renombran allí porque son nombres de contenido y
provocan conversaciones equivocadas ([§3 de figma-correcciones](../figma-correcciones.md)).

## 2 · Qué hay en esta carpeta

| Archivo                            | Para qué                                                                                                        | Estado |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| [tokens.json](tokens.json)         | Variables y estilos de Figma: 25 colores, 16 dimensiones, 7 estilos de texto, 3 familias. Formato DTCG, importable | Hecho  |
| [componentes.md](componentes.md)   | Los 27 componentes del design system con sus variantes y medidas reales, extraídas del código                     | Hecho  |
| [pantallas.md](pantallas.md)       | Las 42 pantallas que la app tiene hoy, con su ruta y los grupos de `es.json` de donde se copia su texto           | Hecho  |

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

## 3 · El orden del trabajo

Cada paso sirve por sí solo; el siguiente se apoya en el anterior.

| # | Paso                                                                 | Dónde                                     | Estado                                    |
| - | -------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------- |
| 1 | Fundaciones: variables y estilos                                     | [tokens.json](tokens.json)                | **Preparado**; falta importarlo en Figma  |
| 2 | Biblioteca de componentes, publicada                                 | [componentes.md](componentes.md)          | **Especificado**; falta construirla       |
| 3 | Las 42 pantallas que la app ya tiene                                 | [pantallas.md](pantallas.md)              | **Inventariado**; falta dibujarlas        |
| 4 | Las pantallas propuestas y no construidas: D9, D10, D13/BO7, D15, D16 | [las propuestas](../README.md)            | Maquetas HTML medibles listas             |
| 5 | Las ocho ilustraciones de D16 (D16-1 aprobada)                       | [D16](../d16-servicio-carrusel-ilustraciones.html) | Reglas escritas; faltan las piezas |

Los pasos 1 a 3 son el «alinear todo a la app». El 4 y el 5 son diseño nuevo y pueden ir después,
o en paralelo si hay dos manos. Las maquetas de las propuestas están hechas con estos mismos
tokens y se pueden importar con un plugin de HTML a Figma como punto de partida medible.

**No dibujar la hoja de selección de país** (D14): la decisión D14-1 dejó solo Perú al lanzar, con
prefijo fijo 🇵🇪 +51. La hoja queda documentada para cuando exista la opción B de
[D14 §4](../d14-selector-pais.html).

## 4 · Lo que hay que hacer en Figma

En este orden, por alguien con acceso a la cuenta:

1. Renombrar `wu18eeCY4284Te2ITa8W5X` a «Archivo histórico — Dart/Game'ya (Marruecos, 2024). No
   usar como referencia» y ponerlo en **solo lectura** para todo el equipo.
2. Crear el archivo **Ayni · Perú** y enlazar el histórico desde su primera página, con una nota de
   una línea de por qué está congelado.
3. Importar [tokens.json](tokens.json) como variables y estilos, con un plugin que lea DTCG. Dos
   colores son `rgba(...)` y puede que haya que crearlos a mano: están señalados en
   [componentes.md §4](componentes.md).
4. Construir la biblioteca de §2 **sobre esas variables** y publicarla desde este archivo. Ningún
   componente con un color o una medida escrita a mano.
5. Dibujar las 42 pantallas, página por área, mirando la app y copiando los textos de `es.json`.

## 5 · Cómo se sabe que funcionó

Tres comprobaciones, no una opinión:

- Buscar «MAD», «dírham», «Dart», «Game'ya» y «Silver Saver» en Ayni · Perú no devuelve nada. En el
  histórico seguirán estando, y da igual.
- Las 42 pantallas de [pantallas.md](pantallas.md) existen y sus textos coinciden con `es.json`.
- El archivo viejo está en solo lectura y su nombre lo dice, así que nadie necesita saber qué
  páginas de él eran válidas.

## 6 · Lo que sigue abierto

**F6-5: quién hace el trabajo y en qué sprint.** Los pasos 1 y 2 son de horas; el 3, de días. Hoy
no hay UX asignado. Lo demás —qué archivo, con qué contenido, en qué orden y quién es la fuente del
texto— está decidido (F6-1 a F6-4).
