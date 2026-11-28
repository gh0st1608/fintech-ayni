# Ayni — App mobile

App React Native + Expo de la cooperativa Ayni (ahorro colaborativo / Game'ya). Sigue la _Base Técnica Enterprise Senior Frontend Mobile_ (arquitectura hexagonal).
Backlog: Jira **COPAYNI** (épica COPAYNI-1, Fundaciones técnicas).

## Requisitos

- **Node.js ≥ 22.13**, exigido por Expo SDK 58. Está fijado en `.nvmrc` (`nvm use`) y en `engines` de `package.json`.
- npm (el lockfile es `package-lock.json`).
- Expo Go o un development build para ejecutar en dispositivo.

## Inicio rápido

```bash
cd apps/mobile
npm ci
cp .env.example .env.local   # ajustar EXPO_PUBLIC_API_URL
npm start
```

Sin backend, el login funciona con la API de autenticación falsa (`EXPO_PUBLIC_AUTH_API=fake`, solo en `dev`):

1. Bienvenida → **Continuar**.
2. Ingresa cualquier email válido o un teléfono con código de país (`+51…`).
3. En Verify OTP escribe **`1234`**.

Otro código descuenta intentos; el reenvío se habilita a los 30 s.

**Con el backend real en un teléfono:** ver [docs/dev-environment.md](../../docs/dev-environment.md). Ahí está el `.env.local` con las nueve APIs en `http`, la URL de ngrok y los datos de prueba (tarjetas, Yape, OTP).

## Scripts

| Script                                      | Uso                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------- |
| `npm start` / `android` / `ios` / `web`     | Servidor de desarrollo de Expo                                      |
| `npm run lint` / `lint:fix`                 | ESLint (config Expo + Prettier + reglas de i18n y moneda)           |
| `npm run format` / `format:check`           | Prettier                                                            |
| `npm run typecheck`                         | `tsc --noEmit` (TypeScript strict)                                  |
| `npm test` / `test:watch` / `test:coverage` | Jest + React Native Testing Library                                 |
| `npm run doctor`                            | `expo-doctor`                                                       |
| `npm run validate`                          | lint + typecheck + format:check + test:coverage (lo que ejecuta CI) |

## Builds y publicación (eas.json)

`eas.json` es JSON estricto y no admite comentarios, así que los perfiles se explican aquí.

| Perfil        | Para qué                                                                | De dónde sale su configuración               | Android           |
| ------------- | ----------------------------------------------------------------------- | -------------------------------------------- | ----------------- |
| `development` | Desarrollar en un teléfono, contra tu backend local                     | `.env.local` de tu máquina, en vivo          | APK de depuración |
| `preview`     | Un APK que se instala y funciona solo, con datos simulados              | el bloque `env` del propio `eas.json`        | APK               |
| `tunnel`      | Un APK para que el equipo pruebe contra tu backend, desde cualquier red | el bloque `env` del propio `eas.json`        | APK               |
| `production`  | Lo que se sube a App Store y Play                                       | variables guardadas en los servidores de EAS | App Bundle        |

### Por qué cada perfil trae su configuración

Todo build de EAS corre en **modo producción**, así que Expo busca `.env.production.local`, `.env.local`, `.env.production` y `.env`, en ese orden, y desde el SDK 58 ningún otro archivo. Pero los cuatro están en `.gitignore`, y lo que no está en el repositorio **no llega a un build en la nube**.

Un perfil sin variables compila y produce una app que no abre: `EXPO_PUBLIC_API_URL` no tiene valor por defecto y `loadEnv` corta con `Invalid configuration: apiUrl` (`bootstrap/env.ts`). Por eso `preview` lleva sus valores en el propio `eas.json` —ninguno es secreto— y `production` los toma de EAS.

### Probar en dev

**Con el backend local**, que es lo normal para desarrollar. Ese APK solo trae el cliente de desarrollo: el JavaScript y las variables los sirve tu máquina, así que `.env.local` se aplica sin reconstruir nada.

```bash
npx eas-cli@latest build --profile development --platform android
npx expo start   # con el APK ya instalado, escanear el QR
```

Para que el teléfono alcance la API de tu máquina hace falta el túnel: [docs/dev-environment.md](../../docs/dev-environment.md).

**Sin backend**, para que otra persona lo pruebe. `preview` deja todos los adaptadores en `fake`, así que el APK funciona solo, sin servidor ni túnel ni cuenta:

```bash
npx eas-cli@latest build --profile preview --platform android
```

- OTP `1234`; tarjeta aprobada `4509 9535 6623 3704`, rechazada `4000 0000 0000 0002`; Yape con código `123456`.
- Los datos viven en memoria: se reinician al cerrar la app, y el ciclo mensual no corre.
- Con `appEnv` en `dev` también aparece Perfil → "Catálogo de componentes (dev)", útil para revisar el design system con UX.

**Para el equipo, contra tu backend.** `tunnel` es un APK de release —no trae cliente de desarrollo, así que no hace falta Metro ni tu red— con todos los adaptadores en `http` apuntando a tu dominio de ngrok. Sirve para que otra persona pruebe el flujo real desde su casa:

```bash
npx eas-cli@latest build --profile tunnel --platform android
```

Mientras lo usen tienen que estar encendidos **tu máquina, la API en el 3000 y el perfil `tunnel` del compose** (gateway y ngrok); si apagas cualquiera de los tres, el APK deja de responder. Entran con cualquier email y el OTP `1234`, y cada quien crea su propia cuenta contra tu base.

Dos cosas que conviene dejar listas antes de repartirlo: `TRUST_PROXY=true` en `apps/backend/.env`, porque detrás de Caddy y ngrok todas las peticiones llegan con la misma IP y compartirían un solo cupo de rate limit; y `npm run dev:jwt-key >> .env`, para que reiniciar la API no cierre la sesión de todos.

El tokenizador va en `fake` a propósito: el APK se reparte y la public key de Mercado Pago no se commitea, y el backend de desarrollo simula la pasarela igual (`PAYMENT_GATEWAY=fake`).

Los bloques `env` de `preview` y de `tunnel` los valida un test de `bootstrap.test.ts` con el mismo esquema que usa la app: si quedan incompletos falla la suite, no el APK en el teléfono.

**iOS todavía no.** `distribution: internal` en iOS exige cuenta de Apple Developer y los dispositivos registrados de antemano. Hasta tenerla, Android.

### Antes del primer build de production

`production` declara `environment: "production"`, o sea las variables guardadas en EAS. Hay que crearlas una vez, y ahí va la URL real de la API:

```bash
npx eas-cli@latest env:set --name EXPO_PUBLIC_API_URL --value https://…/v1 \
  --environment production --visibility plaintext
```

Lo mismo con `EXPO_PUBLIC_APP_ENV=prod` y las demás de `.env.example` que no deban quedarse en su valor por defecto. También se administran en expo.dev. Ninguna es secreta —`EXPO_PUBLIC_*` viaja dentro del bundle— pero tampoco se commitean, porque cambian según el ambiente.

```bash
npx eas-cli@latest build --profile production --platform all
npx eas-cli@latest submit --profile production --platform android
```

**Versiones:** `cli.appVersionSource` es `remote`, así que el `versionCode` y el `buildNumber` los lleva EAS en sus servidores y `autoIncrement` los sube en cada build de `production`. El `version` visible sigue en `app.json`.

**Credenciales de envío.** `submit.production` no guarda ningún dato de cuenta en el repositorio: los toma del entorno de quien ejecuta el envío.

| Variable                          | De dónde sale                                        |
| --------------------------------- | ---------------------------------------------------- |
| `GOOGLE_SERVICE_ACCOUNT_KEY_PATH` | Ruta al JSON de la cuenta de servicio de Google Play |
| `EXPO_APPLE_ID`                   | Apple ID de la cuenta de desarrollador               |
| `EXPO_ASC_APP_ID`                 | Apple ID numérico de la app en App Store Connect     |
| `EXPO_APPLE_TEAM_ID`              | Team ID de Apple Developer                           |

El `track` de Android es `internal` a propósito: la primera subida va a pruebas internas, no directo a producción. Pasarlo a `production` es una decisión, no un valor por omisión.

**Pendientes para poder publicar:**

- Cuenta de Google Play con la organización verificada, y cuenta de Apple Developer.
- Las variables de `production` en EAS, que hoy no existen.
- `EXPO_PUBLIC_PRIVACY_URL` está vacío y Google Play exige la política de privacidad publicada; lo mismo con `EXPO_PUBLIC_TERMS_URL`.
- No hay actualizaciones por aire: `expo-updates` no está instalado y por eso los perfiles no declaran `channel`. Si se decide usarlas, hay que instalarlo, definir `runtimeVersion` y recién entonces agregar el canal.

## Arquitectura hexagonal

Capas organizadas por módulo de negocio (`auth`, `i18n`, `shared`…). Las capas internas no dependen de las externas: los puertos viven en `domain` y los adaptadores de `infrastructure` los implementan.

```
src/
  domain/                         # Reglas puras: sin React Native, Expo, HTTP ni almacenamiento
    shared/value-objects/Money.ts #   Dinero en unidades menores + ISO 4217
    shared/errors/                #   DomainError (invariantes) y AppError (clasificación de fallos)
    shared/ports/HttpClientPort   #   Contrato HTTP (los fallos son AppError)
    auth/                         #   AuthTokens, SessionStatus, TokenStoragePort
    i18n/                         #   SupportedLanguage + LanguagePreference/DeviceLocale/LayoutDirection ports
  application/                    # Casos de uso: coordinan puertos, se prueban en Jest sin UI
    auth/usecases/                #   RestoreSession, SignIn, SignOut
    i18n/usecases/                #   ResolveLanguage, ChangeLanguage
    AppContainer.ts               #   Contrato de lo que la UI puede usar
  infrastructure/                 # Adaptadores, nombrados por tecnología
    http/FetchHttpClient.ts       #   fetch: timeout, cancelación, correlación, errores normalizados
    storage/                      #   SecureStoreTokenStorage, AsyncStorageLanguagePreference
    device/                       #   ExpoDeviceLocale, ReactNativeLayoutDirection
  presentation/                   # Pantallas, componentes, hooks y providers
    providers/                    #   AppProviders, ContainerProvider (DI), SessionProvider
    <módulo>/screens/             #   Pantallas por módulo (auth, home, circles, join, payment, profile)
    navigation/                   #   Configuración de pestañas y cabeceras (sin URLs)
    shared/components/            #   Design system
    i18n/ formatters/ query/ theme/
  bootstrap/
    env.ts                        # Variables EXPO_PUBLIC_* validadas con Zod (falla rápido)
    container.ts                  # Raíz de composición: único lugar que instancia adaptadores
  app/                            # Adaptador de navegación (Expo Router): re-exporta pantallas
test/
  fakes/                          # Puertos en memoria + createTestContainer
  navigation.test.tsx             # Integración con las rutas reales
```

**Flujo de datos:** Screen → hook / provider → caso de uso (inyectado por `ContainerProvider`) → puerto → adaptador → backend o capacidad del sistema operativo.

**Límites protegidos por lint** (`no-restricted-imports` en `eslint.config.js`):

| Capa             | No puede importar                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `domain`         | otras capas, React/React Native/Expo, AsyncStorage, TanStack, i18next, Zod                                                     |
| `application`    | infrastructure, presentation, bootstrap, frameworks                                                                            |
| `infrastructure` | application, presentation, bootstrap                                                                                           |
| `presentation`   | infrastructure, bootstrap, SecureStore, AsyncStorage, expo-localization                                                        |
| `app` (rutas)    | todo excepto `expo-router`, `presentation/<módulo>/screens` y `presentation/providers`                                         |
| `app` (layouts)  | domain, application, infrastructure, UI (`react-native`, i18n, theme, componentes). Solo el `_layout.tsx` raíz usa `bootstrap` |

**`app/` frente a `presentation/`:** `app/` es parte de la capa de presentación, pero se mantiene aparte porque Expo Router convierte cada archivo de `src/app` en una ruta. Contiene solo layouts, guards y re-exports como `export { HomeScreen as default } from '@/presentation/home/screens/HomeScreen'`. Las URLs se deciden en `app/`; por ejemplo, `useMainTabs({ onJoinPress })` recibe la navegación desde el layout. Cambiar de router solo afectaría a `app/`.

Convenciones: casos de uso `VerbObjectUseCase`, puertos `ConceptoPort`, adaptadores `<Tecnología><Concepto>`, componentes en PascalCase y hooks `useXxx`.

Decisiones:

- **Inyección por contexto, no singleton:** `createContainer(env)` se instancia una vez en `app/_layout.tsx` y se entrega por `ContainerProvider`. Las pruebas inyectan `createTestContainer()` con adaptadores en memoria.
- **El puerto HTTP no depende de Zod:** recibe `parse?: (data) => T`, y los repositorios pasan `schema.parse`.
- **Sin capas vacías:** el `FetchHttpClient` se compone en el contenedor junto con `AuthApiRepository` (COPAYNI-19) y la renovación de sesión ante 401 (COPAYNI-21).

## Internacionalización: un JSON por idioma (COPAYNI-16)

- Textos en `src/presentation/i18n/locales/<código>.json`, registrados en `LANGUAGE_CATALOG` (`languages.ts`).
- Resolución del idioma (`ResolveLanguageUseCase`): preferencia guardada → idioma del dispositivo soportado → `EXPO_PUBLIC_DEFAULT_LANGUAGE` → primer idioma del catálogo.
- Cambio en caliente con `useLanguage().changeLanguage(code)`: persiste la preferencia y, si cambia LTR↔RTL, lo indica con `requiresRestart`.
- Las claves están tipadas: `t('clave.inexistente')` no compila.
- **Prohibido el texto literal en JSX** (`i18next/no-literal-string`, también en `title`, `label`, `placeholder` y `accessibilityLabel`).
- Un test exige que todos los JSON tengan las mismas claves y variables de interpolación, sin textos vacíos ni monedas.

**Agregar un idioma:**

1. Copiar `locales/es.json` a `locales/<código>.json` y traducirlo.
2. Registrarlo en `LANGUAGE_CATALOG` (`languages.ts`) con `nativeName` y `direction` (`ltr`/`rtl`).
3. Añadir el código a `supportedLocales` del plugin `expo-localization` en `app.json`.

El cambio LTR↔RTL requiere reiniciar la app y no funciona en Expo Go.

**Selector de idioma (COPAYNI-50):** Perfil → Idioma abre `LanguageSheet`, que lista `LANGUAGE_CATALOG` con `nativeName`.

- "Guardar" se habilita solo si cambia la selección; si cambia la dirección de lectura, avisa que el diseño se actualiza al reiniciar.
- Al guardar, `useLanguage` aplica el idioma y, sin esperar, lo envía al perfil (`SyncLanguagePreferenceUseCase` → `PATCH /v1/me` con `preferredLanguage`).
- Si el envío falla, el idioma local se mantiene y queda pendiente en AsyncStorage (`pref.language.syncPending`). Se reintenta al entrar a la zona privada en el siguiente arranque.
- `PATCH /v1/me` ya existe en el backend; la API falsa sigue disponible con `EXPO_PUBLIC_PROFILE_API=fake` (solo `dev`).
- Los métodos de cobro (paso 4, COPAYNI-37) usan `GET/PUT /v1/me/payout-method` ([docs/api/payouts.md](../../docs/api/payouts.md)); la API falsa se elige con `EXPO_PUBLIC_PAYOUTS_API=fake` (solo `dev`).
- El diseño del sheet (Figma 55:10285) no se pudo leer por el límite de la integración de Figma: usa `BottomSheet`, `RadioCard` y `Button` del design system y queda pendiente de validar con UX.

## Moneda configurable (COPAYNI-17)

- Los montos son el value object `Money` (`domain/shared/value-objects`): `amount` es un entero en unidades menores y `currency` un código ISO 4217, igual que en el backend. Es inmutable y `add` rechaza monedas distintas.
- Se formatean **solo** con `formatMoney` / `useFormatMoney` (`presentation/formatters`), que usan Intl con el idioma activo.
- La moneda por defecto es `EXPO_PUBLIC_DEFAULT_CURRENCY` (propuesta: `PEN`, pendiente de confirmación en `docs/pending-scope.md` M1). La moneda real de cada monto llega del backend.
- Lint bloquea literales como `MAD`, `PEN`, `USD`, `S/` o `$` en `src/` (salvo en `bootstrap/`).

## Seguridad

- Los tokens se guardan solo en `expo-secure-store`; AsyncStorage solo guarda preferencias no sensibles.
- `EXPO_PUBLIC_*` es público: nunca poner secretos en `.env`.
- El cliente HTTP no reintenta por su cuenta. TanStack Query reintenta solo los errores transitorios de las lecturas; las mutaciones nunca se reintentan solas.
- Las operaciones no idempotentes envían un `Idempotency-Key`.

## Pruebas

| Nivel        | Qué se prueba                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Dominio      | `Money`, `AuthTokens`, `AppError`: invariantes y errores                                                                           |
| Aplicación   | Casos de uso con puertos en memoria (`test/fakes/ports.ts`)                                                                        |
| Adaptadores  | `FetchHttpClient` (timeout, cancelación, contrato `{success,data,error,traceId}`, `parse`), SecureStore, AsyncStorage, dispositivo |
| Bootstrap    | Validación de env y cableado del contenedor                                                                                        |
| Presentación | Providers (sesión, contenedor, idioma), formatters, i18n (paridad de JSON), `Button`                                               |
| Integración  | `test/navigation.test.tsx` con las rutas reales: guard, tabs, botón central, login/logout sin loops                                |

- Los mocks globales de módulos nativos están en `test/setup.tsx`.
- RNTL 14: `render`, `renderHook` y `fireEvent` son asíncronos (usar `await`).

## Design system (COPAYNI-14)

- Tokens del Figma en `presentation/theme/tokens.ts`: colores (incluidos éxito y error), espaciados, radios, tipografía, elevación y alto de botón.
- Tipografía **Outfit** (`presentation/theme/fonts.ts`): se cargan solo los pesos Light, Regular y SemiBold; si falla la carga, la app usa la fuente del sistema.
- Componentes en `presentation/shared/components`:
  - Base: `AppText`, `Button`, `Screen`, `Card`, `ListItem`, `Toggle`, `SegmentedTabs`, `Badge`, `EmptyState`, `InfoBanner`, `Chevron` (se invierte en RTL), `JoinTabButton`, `ComingSoon`.
  - Formularios: `TextField`, `PhoneInput` (bandera calculada del código de región), `OTPInput`, `RadioCard` + `RadioGroup`, `FieldError`.
  - Superposiciones y dominio visual: `BottomSheet`, `Stepper`, `CircleCard` (recibe montos y fechas ya formateados con `formatMoney` / `formatDate`).
- Son de presentación pura: reciben datos, textos y eventos por props; no llaman casos de uso ni validan reglas de negocio (la validación vive en los value objects del dominio).
- Accesibilidad: roles y estados (`button`, `tab`, `switch`, `link`, `radio`, `radiogroup`, `alert`), áreas táctiles ≥ 48, ilustraciones ocultas a lectores de pantalla y tamaño de texto del sistema. Los errores de campo se anuncian como alerta.
- `OTPInput` usa un único `TextInput` oculto y las casillas son solo visuales: así funcionan pegar el código y el autocompletado desde SMS o email (`oneTimeCode` / `sms-otp`).
- `BottomSheet` es modal: el lector de pantalla solo alcanza su contenido; se cierra con la X, tocando el fondo o con el botón atrás de Android. Sin animación si el sistema pide reducir movimiento (`useReducedMotion`).
- **Catálogo visual** (`presentation/dev`): en el ambiente `dev`, Perfil → "Catálogo de componentes (dev)" muestra todos los componentes para revisarlos con UX. La ruta `/catalog` está protegida con `Stack.Protected` y no existe en staging ni en prod. Sus textos de ejemplo no van en los JSON de idioma.

## Autenticación (COPAYNI-18, 19, 20, 21)

```
SignInScreen    → useStartAuthentication → StartAuthenticationUseCase → AuthApiPort
VerifyOtpScreen → useVerifyOtp           → VerifyOtpUseCase           → AuthApiPort + TokenStoragePort
                → useResendOtp           → ResendOtpUseCase           → AuthApiPort
```

**Arranque y bienvenida**

- El splash nativo (`expo-splash-screen`) se mantiene hasta que el idioma, las fuentes y la sesión están resueltos: nunca se ve una pantalla en blanco.
- Con sesión, la app va directo a Home; sin sesión, a la bienvenida.

**Validación y contrato**

- `LoginIdentifier` (email normalizado o teléfono E.164) y `OtpCode` (4 dígitos) validan en el dominio.
- La pantalla reutiliza esa misma regla para validar en vivo. Un formato inválido nunca llega a la red.
- Contrato de API en [docs/api/auth.md](../../docs/api/auth.md): `AuthApiRepository` lo implementa sobre el backend y `InMemoryAuthApi` lo imita en `dev`.
  - La API falsa se elige con `EXPO_PUBLIC_AUTH_API=fake`.
  - La configuración la rechaza fuera de `dev`.

**Sesión y Remember Me**

- Remember Me marcado (por defecto): los tokens se guardan en SecureStore.
- Remember Me desmarcado: los tokens quedan solo en memoria y la sesión termina al cerrar la app.

**Errores**

- Errores del OTP tipados: `OtpVerificationError` con los motivos `invalid`, `expired` y `attempts_exceeded`.
  - Un código rechazado se borra.
  - Ante un fallo de red se conserva y se ofrece reintentar.
- Rate limit: el cliente HTTP lee `Retry-After` y la app muestra cuántos segundos esperar.
- El contador de reenvío se calcula desde `resendAvailableAt` del backend, no desde ticks locales.

**Navegación y enlaces**

- Los parámetros de ruta de Verify OTP solo llevan datos no sensibles: id del desafío y destino enmascarado.
- Si la ruta se abre sin ellos, la app vuelve al ingreso.
- Los enlaces de Términos y Privacidad se configuran con `EXPO_PUBLIC_TERMS_URL` / `EXPO_PUBLIC_PRIVACY_URL` (solo https). Sin URL se muestran como texto.

**Renovación de sesión sin bucles (COPAYNI-21)**

```
Petición → 401 → ¿endpoint de auth (skipSessionRefresh)? ─ sí → error, sin renovar
                     │ no
                     ▼
          RefreshSessionUseCase (una sola renovación en vuelo)
             ├─ tokens nuevos → la petición se reintenta UNA vez
             │                    └─ 401 otra vez → expire() → sessionExpired
             ├─ /auth/refresh rechazado → expire() → sessionExpired (sin reintentar)
             └─ fallo de red → se propaga; la sesión sigue abierta
```

- `expire()` borra los tokens y avisa por `SessionEvents`. El `SessionProvider` pasa a `sessionExpired` y limpia la caché de TanStack Query.
- La bienvenida muestra "Tu sesión expiró. Vuelve a ingresar.".
- La renovación conserva la elección de Remember Me: `save` sin `persist` mantiene el modo actual.
- **Cerrar sesión** borra la sesión local de inmediato. La revocación del refresh token (`/auth/logout`) va en segundo plano y no bloquea si no hay red.

## Unirse a un círculo (COPAYNI-27, 28, 29, 30)

```
JoinScreen / PayoutAmountScreen → useJoinConfig → GetJoinConfigUseCase → JoinConfigRepositoryPort
MonthlyPayInScreen → useInstallmentOptions → ListInstallmentOptionsUseCase → CircleQuoteRepositoryPort
SlotScreen → useAvailableSlots / useConfirmSlot
           → ListAvailableSlotsUseCase / ConfirmSlotSelectionUseCase → CircleQuoteRepositoryPort
                                → JoinFlowProvider (JoinCircleDraft en memoria)
PayoutMethodScreen → usePayoutMethods / useSelectPayoutMethod → PayoutMethodRepositoryPort
JoinConfirmScreen → useJoinCircle → JoinCircleUseCase → CircleMembershipRepositoryPort + IdGeneratorPort
```

- Botón central "+" → **Elige un servicio** (`/join`) → Game'ya (`/join/payout-amount`) o programa de ahorro (`/join/saving-program`, COPAYNI-32).
- Los montos máximos y el rango del slider llegan de `GET /circles/join-config` ([docs/api/circles.md](../../docs/api/circles.md)). Mientras no cargan, las opciones se muestran sin monto.
  - La API falsa se elige con `EXPO_PUBLIC_CIRCLES_API=fake` (solo `dev`).
- `PayoutRange` (dominio) ajusta cualquier monto al salto y lo limita al máximo del usuario (`capTo`).
- `JoinCircleDraft` es inmutable y vive en `JoinFlowProvider` (nunca en disco). "Unirme a un Game'ya" empieza un borrador limpio; "Join now" de Home podrá empezarlo con un monto (`start(amount)`).
- `Slider` del design system: se arrastra o se toca la pista; con lector de pantalla es `adjustable` y sube o baja de a un salto, anunciando el monto formateado.
- **Cuota mensual** (`/join/monthly-pay-in`, paso 2): las combinaciones cuota × meses llegan de `GET /circles/installment-options`; la app no las calcula.
  - Resumen del monto con "Editar", que vuelve al paso 1 conservando el monto.
  - Una cuota con `withinMonthlyLimit: false` aparece deshabilitada con el motivo. El campo es una propuesta para R5: si el backend no lo envía, ninguna cuota se restringe.
  - Cambiar el monto en el paso 1 descarta la cuota elegida; volver desde el paso 3 la conserva.
  - El diseño (Figma 55:9334) no se pudo leer por el límite de la integración de Figma: se armó con el inventario de `docs/product-context.md` y queda pendiente de validar con UX.
- **Turno de cobro** (`/join/slot`, paso 3): los slots llegan de `GET /circles/slots` ([docs/api/circles.md](../../docs/api/circles.md)), con el `circleId` del círculo ofrecido (`null` si es uno nuevo), que cada `Slot` guarda para la unión.
  - Resumen editable del monto y de la cuota; pestañas por tipo (Cobro más rápido, Menos fees, Mayor retorno) con el rango de meses y la etiqueta del tipo seleccionado.
  - Cada mes muestra su posición y el fee o el descuento. Los slots ocupados aparecen deshabilitados.
  - El botón dice "Continuar con <mes>". Antes de avanzar, `ConfirmSlotSelectionUseCase` revalida el slot; si se ocupó, avisa, invalida la query y quita la selección.
  - Cambiar la cuota o el monto descarta el turno elegido.
  - "Learn More" del aviso de Admin Fees no tiene destino diseñado y no se muestra (igual que en el paso 1, pending-scope D16). El diseño (Figma 55:9377 y 55:9444) tampoco se pudo leer; se armó con el inventario y queda pendiente de validar con UX.
- **Método de cobro** (`/join/payout-method`, paso 4, COPAYNI-37): ver más arriba.
- **Confirmar** (`/join/confirm`, COPAYNI-31): sin diseño (pending-scope D2), armado con los componentes del flujo.
  - Resume los cuatro pasos con "Editar", que vuelve a cada paso conservando el borrador.
  - "Confirmar y unirme" llama a `POST /circles/join`. `JoinCircleUseCase` genera la `Idempotency-Key` (UUID de `expo-crypto`) una vez por pedido (círculo, payout, duración y slot) y la repite en los reintentos, también al volver atrás sin cambiar nada: si una respuesta se perdió, el backend devuelve la misma unión.
  - Cada rechazo se traduce a un error tipado con su mensaje y su acción: método de cobro → paso 4; turno ocupado, círculo iniciado o ya miembro → paso 3, con la lista de slots invalidada.
  - National ID (COPAYNI-47) y límite mensual (Proof of Income, R5) todavía no tienen ruta: se muestra el motivo sin botón. La pantalla acepta `onVerifyIdentity` y `onIncreaseLimit` para cuando existan.
  - Tras unirse muestra el mes de cobro y la primera cuota, invalida `['circles','mine','active']`, y "Ver mis círculos" lleva a Circles con el borrador reiniciado.
  - La API falsa (`EXPO_PUBLIC_CIRCLES_API=fake`) repite la unión con la misma clave y simula rechazos con `rejectWith`. La firma del contrato (D3) y el primer pago (D1) quedan fuera hasta que se diseñen.

## Mis círculos (COPAYNI-26)

```
CirclesScreen → useMyCircles(status) (useInfiniteQuery) → ListMyCirclesUseCase → CircleMembershipRepositoryPort.listMine
```

- La pestaña Circles tiene dos pestañas, Activos y Finalizados, y abre en Activos. Los datos llegan de `GET /me/circles` ([docs/api/circles.md](../../docs/api/circles.md)).
  - Activos incluye los círculos que todavía no empezaron.
  - Cada pestaña tiene su query `['circles','mine',status]` y conserva su caché y sus páginas.
- Cada círculo usa `CircleCard` con el badge "Unido". Muestra el monto total, la cuota del mes actual (`installmentFor`), "Tu turno" en el mes de cobro de la línea de meses, el inicio, el fin, la duración y las Admin Fees.
- Lista virtualizada (`FlatList`): pide la página siguiente al llegar al final, con el cursor del backend, y se puede refrescar deslizando hacia abajo.
- Estados:
  - **Carga:** indicador mientras llega la primera página.
  - **Error sin datos:** mensaje con "Reintentar".
  - **Error con datos** (por ejemplo, sin conexión al refrescar): conserva la lista y muestra un aviso.
  - **Vacío en Activos:** "¡Tus círculos activos aparecerán aquí!" con un botón que abre "Elige un servicio". Los recomendados de debajo llegan con COPAYNI-25.
  - **Vacío en Finalizados:** un mensaje.
- Unirse (COPAYNI-31) invalida la query de Activos. En la API falsa, lo que se une aparece en la lista.
- El diseño (Figma 55:9572 y 55:9688) no se pudo leer por el límite de la integración. Se armó con el inventario y queda pendiente validarlo con UX. El detalle de un círculo no tiene diseño (D8).

## Home y círculos recomendados (COPAYNI-25)

```
HomeScreen / CirclesScreen (vacío) → RecommendedCircles → useRecommendedCircles
           → ListRecommendedCirclesUseCase → CircleQuoteRepositoryPort.listRecommended
```

- "Recomendados para ti" llega de `GET /circles/recommended`, con un criterio provisional del backend ([docs/api/circles.md](../../docs/api/circles.md)).
- Es un carrusel horizontal de `CircleCard` con monto, cuota base, fechas, duración, Admin Fees y el botón "Únete ahora".
- "Únete ahora" empieza el flujo de unión con el payout del círculo (`start(payout)`) y abre el paso 1 con ese monto.
- La sección tiene su propia query `['circles','recommended']`:
  - Muestra un skeleton mientras carga.
  - Un error muestra el motivo con "Reintentar" sin bloquear la pantalla.
  - Si una actualización falla, conserva los datos con un aviso.
  - Sin recomendados, la sección se oculta.
- Home se refresca deslizando hacia abajo. Si no hay recomendados, ofrece unirse a un Game'ya nuevo.
- En Circles > Activos vacío, los recomendados aparecen debajo del estado vacío.
- Unirse invalida los recomendados: el círculo deja de recomendarse.
- **Pendiente:**
  - "Latest Offers" y "Popular Goals" no tienen fuente de datos (CMS o back-office, D13).
  - El banner de invitación espera las reglas de referidos (R7).
  - Faltan los iconos de fuego (D11) y campana (D6).
  - El diseño (Figma 55:8637 y 55:8853) queda pendiente de validar con UX.

## Pendientes conocidos

- Cierre del `BottomSheet` deslizando hacia abajo: requiere `react-native-gesture-handler` + Reanimated; se evaluará cuando una historia lo necesite.
- Validación visual del catálogo con UX en dispositivo (COPAYNI-14).
- Selector de país del `PhoneInput`: sin diseño; hoy el prefijo es fijo o abre un callback.
- Backend de autenticación (`/auth/start`, `/auth/verify`, `/auth/resend`): las historias COPAYNI-19/20 se cierran con la integración real.
- Backend de `/auth/refresh` (rotación con detección de reutilización) y `/auth/logout`: COPAYNI-21 se cierra con la integración real y la prueba de expiración en dispositivo.
- Marca final (logo, icono y splash nativo) y selector de país del teléfono: pending-scope D15 y D14.
- Política de OTP (duración, intentos, reenvíos): pending-scope R10.
- Backend de `/circles/join-config`; rangos y salto definitivos (M6, R15); carrusel y "Learn More" del paso 1 (D16).
- Crash reporting y telemetría mobile: decisión técnica pendiente (pending-scope T8).
- React Hook Form: los formularios de auth tienen un solo campo y no lo necesitan; se evaluará con el primer formulario de varios campos (KYC). Hoy `@hookform/resolvers` tiene un conflicto de dependencias opcionales.
