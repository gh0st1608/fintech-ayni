# Propuestas de diseño

Maquetas y especificaciones para los pendientes de diseño de [pending-scope](../pending-scope.md) y [backoffice-plan](../backoffice-plan.md).

Las maquetas son **HTML medible**, no capturas: están construidas con los tokens reales del producto —`apps/mobile/src/presentation/theme/tokens.ts` para la app (Outfit 300/400/600, primario `#3051BB`) y `apps/backoffice/src/index.css` para el back-office (Inter, `#0b6b5d`)—, así que los tamaños, los colores y los espaciados que se ven son los que hay que implementar. Se abren en cualquier navegador y se pueden llevar a Figma con un plugin de HTML a Figma.

La hoja común es [propuestas.css](propuestas.css). Si los tokens cambian en el código, cambian ahí.

| Propuesta                                                                  | Cubre                                                  | Tickets                          | Estado                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------- | ------------------------ |
| [Cadencias](cadencias-propuestas.html)                                     | Elegir frecuencia, cuotas y avisos por cadencia        | COPAYNI-116, 117, 118, 120       | Propuesta                |
| [D9 · Passcode y biometría](d9-passcode-biometria.html)                    | Bloqueo, crear y cambiar la clave de acceso, y **recuperarla** | COPAYNI-22, 23            | Propuesta · M4-2 aplicada |
| [D10 · Estados](d10-estados.html)                                          | Carga, error, vacío, sin conexión, sesión expirada     | —                                | Propuesta                |
| [D13 / BO7 · Back-office](d13-bo7-backoffice.html)                         | Marco, plantilla de página, mora (R20-1), 4 ojos, KYC  | COPAYNI-65 a 94                  | Propuesta · **BO3 confirmada** |
| [D14 · Selector de país](d14-selector-pais.html)                           | Prefijo en el ingreso y en el Perfil; lista de países  | COPAYNI-19                       | **D14-1 decidida: solo Perú** |
| [D15 · Marca](d15-marca.html)                                              | Wordmark, símbolo, icono, splash y paquete de entrega  | COPAYNI-18, 90                   | Especificación           |
| [D16 · Servicio, carrusel e ilustraciones](d16-servicio-carrusel-ilustraciones.html) | Sistema de ilustración, paso 1 y textos finales | COPAYNI-27, 28, 87      | **D16-1 aprobada** |
| [M4 · Tono y terminología](m4-tono-y-terminologia.md)                      | Glosario, reglas de tono y lista de cambios en `es.json` | COPAYNI-120                    | **§3.3 y M4-2 aplicadas** |
| [Figma §6 · Correcciones](figma-correcciones.md)                           | Triage de las seis erratas y qué hacer con el archivo  | —                                | **Decidida: archivo nuevo** |
| [Ayni · Perú](ayni-peru/README.md)                                         | Semilla del archivo de Figma nuevo: tokens, biblioteca y las 42 pantallas | — | Pasos 1–3 preparados |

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

## Un hallazgo que se repite

El texto secundario del sistema de diseño, `neutral500` (`#898384`), da ≈ 3,6:1 sobre blanco y **no alcanza el AA** de 4,5:1 para texto pequeño, que es justo donde más se usa. Todas estas propuestas usan `neutral600` (`#726C6C`, ≈ 4,8:1) en su lugar. Cambiarlo en `tokens.ts` es una decisión transversal que merece su propio ticket.
