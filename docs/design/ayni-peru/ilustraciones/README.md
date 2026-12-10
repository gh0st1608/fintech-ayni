# Ilustraciones

Las ocho piezas de **D16-1**, aprobadas por el PO el 8/12/2026 y dibujadas el 9/12/2026.

La regla de construcción está en
[d16-servicio-carrusel-ilustraciones.html §1](../../d16-servicio-carrusel-ilustraciones.html) y
dónde va cada una, en [ayni-peru §2.1](../README.md#21--las-ilustraciones). En resumen: lienzo de
160×160, círculo de fondo de radio 66 en `primary100` o `success100`, trazo de 4 con extremos
redondeados, geometría simple, **solo colores de `tokens.ts`** y **ningún texto dentro del
dibujo** —el texto va en la pantalla, donde se traduce—.

Tamaños que fija D16 §1: **160** en el estado vacío, **120** en una hoja y **56** en una fila de
lista. En la tarjeta de «Elige un servicio» la maqueta 2a las pinta a **72**, aunque la tabla de
tamaños del documento diga 160 para ese caso: la app sigue la maqueta.

Estos archivos son la fuente del diseño. La app no los carga: los dibuja con `react-native-svg` en
[`apps/mobile/src/presentation/shared/illustrations/`](../../../../apps/mobile/src/presentation/shared/illustrations),
un componente por pieza y con los colores tomados de `tokens.ts`. Son dos copias del mismo dibujo:
si cambia una, cambia la otra.
