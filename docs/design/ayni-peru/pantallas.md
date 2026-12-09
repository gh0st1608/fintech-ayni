# Ayni · Perú — las 42 pantallas que hay que dibujar

Inventario de lo que la app **tiene hoy**, para el paso 3 de [README](README.md). Es la lista
cerrada: si una pantalla no está aquí, no existe en la app, y si está en el archivo de Figma y no
aquí, es herencia del producto de Marruecos.

Sale de [`apps/mobile/src/app/`](../../../apps/mobile/src/app), que con Expo Router **es** el mapa
de navegación: cada archivo que no sea `_layout.tsx` es una ruta. Son **45 rutas**, de las que tres
no tienen interfaz y por eso no se dibujan:

| Ruta sin interfaz             | Qué hace                                                            |
| ----------------------------- | ------------------------------------------------------------------- |
| `index.tsx`                   | Ruta ancla: redirige a privado, público o bloqueo según la sesión    |
| `(tabs)/join-action.tsx`      | Ruta técnica del botón central de la barra; devuelve `null`          |
| `invite.tsx`                  | Enlace de invitación `ayni://invite?code=…`: guarda el código y redirige |

La columna **Textos** da los dos o tres grupos de `es.json` que esa pantalla usa de verdad,
contados sobre sus llamadas a `t()`. Es de donde se copia el texto al dibujar (F6-4): el Figma
muestra lo que dice la app, nunca al revés.

`common.loading`, `common.retry` y `errors.*` aparecen en casi todas: son los estados de carga y
error que [D10](../d10-estados.html) especifica. No se repiten en la tabla salvo que sean lo único
que la pantalla usa.

## 1 · Entrada (4)

| Pantalla            | Ruta                   | Textos                        |
| ------------------- | ---------------------- | ----------------------------- |
| Bienvenida          | `(public)/welcome`     | `welcome.*`, `common.appName` |
| Ingresar            | `(public)/sign-in`     | `auth.signIn`, `countries.*`, `countryPicker.button` |
| Verificar el código | `(public)/verify-otp`  | `auth.verifyOtp`              |
| Bloqueo             | `locked`               | `auth.locked`                 |

El selector de país de `sign-in` cambia con **D14-1** (solo Perú al lanzar): prefijo fijo 🇵🇪 +51 y
sin desplegable. Se dibuja ya en su forma nueva, no en la de hoy. Ver
[D14 §4](../d14-selector-pais.html).

## 2 · Inicio y juntas (3)

| Pantalla          | Ruta                        | Textos                                       |
| ----------------- | --------------------------- | -------------------------------------------- |
| Inicio            | `(tabs)/home`               | `home.*` (incluye `home.streak`, la racha)   |
| Mis juntas        | `(tabs)/circles`            | `circles.empty`, `circles.card`, `circles.tabs` |
| Detalle de junta  | `circles/[circleId]`        | `circles.detail`, `circles.cadences`         |

Las dos últimas son **cadencia-dependientes**: la tarjeta dice `/mes`, `/quincena` o `/semana`
según la junta, y la duración «12 meses», «12 quincenas» o «12 semanas» (COPAYNI-120). Hay que
dibujar al menos una tarjeta no mensual, o el error vuelve.

## 3 · Unirse (9)

| Pantalla                  | Ruta                       | Textos                                  |
| ------------------------- | -------------------------- | --------------------------------------- |
| Elige un servicio         | `join`                     | `join.gameya`, `join.saving`, `join.question` |
| Frecuencia                | `join/frequency`           | `join.frequency`, `circles.cadences`    |
| Monto a recibir (paso 1)  | `join/payout-amount`       | `join.payout`, `circles.cadences`       |
| Cuota (paso 2)            | `join/monthly-pay-in`      | `join.monthlyPayIn`, `circles.cadences` |
| Turno (paso 3)            | `join/slot`                | `join.slot`, `join.monthlyPayIn`        |
| Método de cobro (paso 4)  | `join/payout-method`       | `join.payoutMethod`                     |
| Confirmar                 | `join/confirm`             | `join.confirm`, `join.slot`             |
| Programa de ahorro        | `join/saving-program`      | `saving.chooseCircle`                   |
| Confirmar el ahorro       | `join/saving-confirm`      | `saving.confirm`                        |

«Elige un servicio» cambia con **D16-1**, ya aprobado: las ilustraciones sustituyen el *clipart* en
inglés que hay hoy. Ver [D16](../d16-servicio-carrusel-ilustraciones.html).

La cabecera del paso 2 **no es fija**: dice «Cuota mensual», «Cuota quincenal» o «Cuota semanal»
según la cadencia del borrador (`useInstallmentTitle`). El paso 1 lleva además el carrusel y la
hoja «¿Cómo funciona?» de D16.

## 4 · Pagos (11)

| Pantalla                   | Ruta                                  | Textos                          |
| -------------------------- | ------------------------------------- | ------------------------------- |
| Pagos                      | `(tabs)/payment`                      | `payment.due`, `payment.others`, `payment.empty` |
| Pagar una cuota            | `payment/pay/[installmentId]`         | `payment.pay`, `payment.cards`  |
| Historial                  | `payment/history`                     | `payment.history`               |
| Detalle de un movimiento   | `payment/transaction/[transactionId]` | `payment.transaction`           |
| Tarjetas guardadas         | `payment/cards`                       | `payment.cards`                 |
| Añadir tarjeta             | `payment/add-card`                    | `payment.addCard`               |
| Cambiar método de cobro    | `payment/payout-method`               | `payment.settings`              |
| Ajustes de pago            | `payment/settings`                    | `payment.settings`              |
| Elegibilidad del cobro     | `payment/eligibility`                 | `payment.eligibility`           |
| Política de pagos          | `payment/policy`                      | `help.policyPendingTitle`       |
| Ayuda                      | `payment/help`                        | `help.policyTitle`              |

«Pagar una cuota» es [D1](../../pending-scope.md) y la pantalla con más estados: cuota al día, en
gracia, vencida, Yape, tarjeta nueva, tarjeta guardada, pago fallido y recibo. Las dos últimas de
la tabla muestran contenido que viene del backend, así que lo que se dibuja es el continente.

## 5 · Perfil y documentos (9)

| Pantalla                  | Ruta                                | Textos                     |
| ------------------------- | ----------------------------------- | -------------------------- |
| Perfil                    | `(tabs)/profile`                    | `profile.limit`, `profile.sections` |
| Datos personales          | `profile/personal-info`             | `profile.personalInfo`     |
| Cambiar correo o teléfono | `profile/contact/[type]`            | `profile.contact`, `countries.*` |
| Clave de acceso           | `profile/passcode`                  | `profile.passcode`         |
| Invita a un amigo         | `profile/referral`                  | `referrals.*`              |
| Documentos                | `profile/documents`                 | `agreements.list`          |
| Escanear el DNI           | `profile/documents/national-id`     | `documents.nationalId`     |
| Verificación de identidad | `profile/documents/identity`        | `identity.refresh`         |
| Comprobante de ingresos   | `profile/documents/proof-of-income` | `documents.income`         |

«Clave de acceso» y el bloqueo se rediseñan con [D9](../d9-passcode-biometria.html), que además
propone agrupar clave y biometría en una sección «Seguridad» del Perfil y añade la pantalla de
restablecimiento, que **no existe todavía**. Con M4-2 ya aplicada, en pantalla se llama «clave de
acceso», no «passcode».

## 6 · Acuerdos (3)

| Pantalla                | Ruta                                       | Textos                 |
| ----------------------- | ------------------------------------------ | ---------------------- |
| Mis acuerdos            | `agreements`                               | `agreements.list`      |
| Firmar                  | `agreements/[agreementId]`                 | `agreements.sign`      |
| Leer un documento       | `agreements/[agreementId]/[document]`       | `agreements.documents` |

El texto de los documentos lo pone Legal y cambia por cadencia
([registro](../../legal/plantillas-aprobadas.md)): en Figma va el continente y un ejemplo
renderizado, nunca el texto legal escrito a mano.

## 7 · Avisos (2)

| Pantalla            | Ruta                     | Textos                  |
| ------------------- | ------------------------ | ----------------------- |
| Bandeja de avisos   | `notifications`          | `notifications.tabs`    |
| Ajustes de avisos   | `notifications/settings` | `notifications.settings` |

Los títulos de cada tipo de aviso están en `notifications.types.*`. El del turno de cobro tiene
**dos variantes**: `payoutTurn` («¡Este mes cobras!») solo para juntas mensuales y
`payoutTurnDated`, con la fecha exacta, para las demás.

## 8 · Catálogo del design system (1)

| Pantalla  | Ruta      | Textos                      |
| --------- | --------- | --------------------------- |
| Catálogo  | `catalog` | `catalog.*` y `CATALOG_SAMPLES` |

Solo en entorno de desarrollo. Es la comprobación viva de la biblioteca del paso 2: lo que se
dibuje en Figma tiene que coincidir con lo que esta pantalla muestra, no al contrario.

**Aviso para quien la use de referencia:** sus datos de ejemplo
([`catalogSamples.ts`](../../../apps/mobile/src/presentation/dev/catalogSamples.ts)) son de la
época del Figma heredado —«Admin Fees», «mes de payout», «Bank Transfer», «Fawry»— y **no** son
textos de la app, así que M4 no los toca. Sirven para ver la forma de cada componente, no para
copiar palabras. Ponerlos al día es un arreglo pequeño y pendiente.

## Resumen

| Área                 | Pantallas |
| -------------------- | --------- |
| Entrada              | 4         |
| Inicio y juntas      | 3         |
| Unirse               | 9         |
| Pagos                | 11        |
| Perfil y documentos  | 9         |
| Acuerdos             | 3         |
| Avisos               | 2         |
| Catálogo             | 1         |
| **Total**            | **42**    |

Más las que **no existen y están propuestas**: el restablecimiento de la clave
([D9](../d9-passcode-biometria.html)), la pantalla «Hoy» del back-office
([D13/BO7](../d13-bo7-backoffice.html)) y los estados de [D10](../d10-estados.html), que no son
pantallas sino variantes de estas 42.
