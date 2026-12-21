# Plan de implementación — Back-office de Ayni

Estado: **en ejecución** (actualizado el 20 de diciembre de 2026). La propuesta v2 es del 9 de noviembre; las fases 1 a 3 y el grueso de la 4 están integradas en `develop` (§7.1), y el seguimiento está en la épica **COPAYNI-64** de Jira. Corresponde al pendiente **D13** de [pending-scope.md](pending-scope.md). Reemplaza la v1, que priorizaba el contenido de Home.

Convención: **[H]** hecho observado (código, Figma o docs), **[I]** inferencia técnica, **[?]** decisión pendiente. En este documento "círculo" es el término del dominio; la app lo muestra como **junta** ([ui-glossary.md](ui-glossary.md)).

## 1. Resumen

- **Qué es:** una aplicación web interna para operar Ayni: atender usuarios, revisar KYC, seguir los círculos, controlar el dinero y, más adelante, administrar contenido y reglas.
- **Por qué cambia la prioridad respecto de la v1:** para lanzar no falta contenido, falta **operación**. Hoy hay procesos del backend que exigen a una persona y no tienen dónde hacerse (§2).
- **MVP propuesto:** fases 1 a 3 (fundaciones, operación mínima y finanzas). Entre 55 y 89 story points, con confianza baja (§8).
- **Bloqueo principal:** cerrar el proveedor de identidad del personal (BO2). El código del login OIDC está hecho y probado, pero `STAFF_AUTH_PROVIDER` sigue en `dev` y la parte OIDC de Identity Center **está sin verificar contra el tenant real** (§7.2). Mientras tanto la API de administración solo funciona en local; en un entorno real responde 401.

## 2. Punto de partida (9 de noviembre de 2026)

Así estaba el backend antes del back-office. Lo implementado desde entonces está en §7.1.

| Pieza                               | Estado [H]                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Autorización del personal           | `StaffGuard` y `@RequireStaff(rol, { stepUp })` en el backend, con roles `support`, `operations`, `finance`, `admin` y `super_admin`                                                                                                                                                                                                                    |
| Autenticación reforzada (step-up)   | Las acciones críticas exigen haberse autenticado hace menos de `STAFF_STEP_UP_MAX_AGE_SECONDS` (300 s)                                                                                                                                                                                                                                                  |
| Proveedor de identidad del personal | **En curso (fase 1):** `STAFF_AUTH_PROVIDER` admite `oidc` (cualquier OIDC estándar, validado con su JWKS, con los grupos traducidos a roles por `STAFF_OIDC_GROUPS_MAP`) y `dev` (solo local). El front tiene el flujo PKCE y la vuelta en `/auth/callback`. Falta un proveedor verificado de punta a punta (BO2, ver §7.2) ([admin.md](api/admin.md)) |
| API de administración               | Solo `POST /admin/v1/circles/:id/pause` y `/resume` (COPAYNI-61), con rol `super_admin`, step-up y motivo                                                                                                                                                                                                                                               |
| Auditoría                           | `circle_admin_events`, de solo inserción, para pausas y reanudaciones                                                                                                                                                                                                                                                                                   |
| KYC sin proveedor                   | `KYC_PROVIDER=manual` deja cada documento **en revisión**; operaciones lo resuelve en la cola de KYC del back-office                                                                                                                                                                                                                                    |
| Fondo de garantía                   | Registro contable de doble entrada (COPAYNI-58). `RecordFundMovementUseCase` existe para el capital semilla y las correcciones, **sin endpoint**                                                                                                                                                                                                        |
| Ciclo mensual                       | La tarea diaria registra eventos (`circles.cycle.*`) solo en los logs. Los estados `approving` y `cancelled` (COPAYNI-62) no tienen vista para operaciones                                                                                                                                                                                              |
| Mora e impago                       | Gracia, expulsión, deuda con cargo por mora y bloqueo (COPAYNI-57), sin vista para el personal                                                                                                                                                                                                                                                          |
| Reglas de negocio                   | Siguen en variables de entorno: cambiar una regla exige un despliegue                                                                                                                                                                                                                                                                                   |

## 3. Alcance

### 3.1 Operación

| Módulo             | Funciones                                                                                                                                                      | Depende de     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Usuarios y soporte | Buscar por email o teléfono con PII enmascarada; ver perfil, círculos, documentos y pagos; revocar sesiones; bloquear o desbloquear; notas de soporte          | L3             |
| KYC                | Cola de documentos en revisión por antigüedad; ver el documento con URL prefirmada corta y acceso auditado; aprobar o rechazar con motivo; ajustar el límite   | T4, R5, L2, L5 |
| Círculos           | Listar por estado (`collecting`, `approving`, `contributing`, `paused`, `cancelled`, `finished`); detalle con miembros, turnos y calendario; pausar y reanudar | R2             |
| Ciclo mensual      | Ejecuciones de la tarea diaria, círculos que fallaron y propuestas de inicio vencidas                                                                          | COPAYNI-56, 62 |

### 3.2 Finanzas

| Módulo            | Funciones                                                                                                                              | Depende de |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Fondo de garantía | Saldo y movimientos; registrar el capital semilla y las correcciones con motivo y doble aprobación                                     | R18, R21   |
| Cuotas y pozos    | Cuotas por estado (pendiente, vencida, pagada, descontada), cobros fallidos y pozos pagados o pendientes; conciliación con la pasarela | T3, T5     |
| Mora              | Miembros en gracia y expulsados, deuda con cargo por mora, devoluciones pendientes y retenciones del pozo                              | R3, R20    |

### 3.3 Reglas y contenido (después del MVP)

- **Parámetros de negocio versionados:** montos, duraciones, precio de turnos, gastos de administración, métodos de cobro, elegibilidad, mora, riesgo, referidos y cashback. Cada cambio crea una versión con vigencia, autor, motivo y aprobador; nunca altera condiciones ya congeladas (COPAYNI-55). La política de OTP, la base de datos, JWT y CORS **no** entran: se quedan en el pipeline.
- **Contenido de la app:** ofertas y metas de Home, banners, carrusel del paso 1, ayuda y FAQ, y documentos legales versionados con aceptación registrada.
- **Reglas comunes al contenido:** ciclo `borrador → programado → publicado → archivado`; textos por idioma; destinos de un tipo cerrado (nunca un deep link libre); validación contra las reglas vigentes al publicar.
- **Otros:** plantillas de notificaciones (D6), referidos y reportes.

## 4. Arquitectura

```mermaid
flowchart LR
  staff[Personal interno] -->|SSO + MFA| bo[Back-office web<br/>apps/backoffice]
  bo -->|/admin/v1 · token de staff| api[Backend Ayni<br/>módulo admin]
  app[App mobile] -->|/v1 · token de usuario| api
  api --> db[(PostgreSQL)]
  api --> s3[(S3 documentos<br/>y contenido)]
```

1. **API de administración dentro del backend actual [I].** Las reglas ya viven ahí; un servicio aparte las duplicaría. Los controladores `/admin/v1` reutilizan los casos de uso existentes, como ya hace la pausa.
2. **Front en el monorepo, en `apps/backoffice`.** Decidido el 9 de noviembre de 2026: el front valida las respuestas de `/admin/v1`, así que un cambio de contrato toca backend y front en el mismo PR. SPA en TypeScript con React, Vite y TanStack Query, según la base técnica enterprise del front. Usa npm como el resto del monorepo (la base técnica propone pnpm; se revisará si el monorepo pasa a workspaces). Se publica como estático.
3. **Identidad del personal: Amazon Cognito recomendado [?].** Encaja con AWS (T1) y con SES y SNS si se eligen para el OTP. Un user pool solo para el personal, MFA obligatorio y grupos como roles. Alternativas: Microsoft Entra ID o Google Workspace, si la organización ya los usa. Se implementa como `CognitoStaffAuthenticator` sobre el puerto existente.
4. **Contrato tipado.** Hoy el back-office valida cada respuesta de `/admin/v1` con esquemas Zod, contrastados con las respuestas reales del backend. Propuesto [?]: que el backend publique OpenAPI y el back-office genere su cliente en CI, para que un cambio de contrato rompa el build.
5. **Exposición separada [?].** Recomendado: `/admin/*` por un ALB o listener interno, con acceso por VPN. Alternativa: el mismo ALB con una regla de WAF.

### Modelo de datos nuevo [I]

| Tabla                   | Para qué                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `staff_audit_log`       | Auditoría general de solo inserción: actor, acción, entidad, antes, después, IP y `requestId` |
| `staff_approvals`       | Doble aprobación: acción propuesta, quién la propone, quién la aprueba y cuándo vence         |
| `support_notes`         | Notas del personal por usuario                                                                |
| `business_parameters`   | Parámetros versionados (fase 4)                                                               |
| `content_items` y otros | Contenido, traducciones, ayuda y legales (fase 5)                                             |

`circle_admin_events` se mantiene; la auditoría general registra también la pausa para tener una sola vista. El personal y sus roles viven en el proveedor de identidad: el backend no guarda contraseñas del personal.

## 5. Roles y permisos

El código ya define 5 roles. Propuesta para el MVP, sin agregar roles hasta que haga falta **[?]**:

| Acción                                         | support | operations | finance | admin | super_admin |
| ---------------------------------------------- | :-----: | :--------: | :-----: | :---: | :---------: |
| Buscar usuarios y ver su detalle (enmascarado) |    ✓    |     ✓      |    ✓    |       |      ✓      |
| Revelar PII con motivo                         |         |     ✓      |         |       |      ✓      |
| Revocar sesiones, bloquear o desbloquear       |    ✓    |     ✓      |         |       |      ✓      |
| Revisar KYC y ajustar el límite                |         |     ✓      |         |       |      ✓      |
| Ver círculos y el ciclo mensual                |    ✓    |     ✓      |    ✓    |       |      ✓      |
| Pausar y reanudar círculos (step-up)           |         |            |         |       |      ✓      |
| Ver finanzas y conciliación                    |         |            |    ✓    |       |      ✓      |
| Proponer movimientos del fondo                 |         |            |    ✓    |       |      ✓      |
| Aprobar movimientos del fondo (otra persona)   |         |            |    ✓    |       |      ✓      |
| Gestionar el personal                          |         |            |         |   ✓   |             |

- `admin` gestiona el personal pero no opera.
- La v1 proponía roles de contenido (`content_editor`, `content_publisher`) y `kyc_reviewer`: se agregan cuando lleguen esas fases, si `operations` resulta demasiado amplio.
- Al menos 2 personas con `super_admin`. Ese rol tampoco aprueba lo que propuso.

## 6. Seguridad

- **Privilegio mínimo:** cada endpoint exige su rol. Nadie borra datos financieros: solo hay registros compensatorios.
- **PII enmascarada por defecto.** Revelar exige motivo y queda auditado (L3, Ley 29733).
- **Documentos de KYC:** solo con URLs prefirmadas de vida corta. La retención sigue a L5.
- **Step-up:** obligatorio para pausar, reanudar, desbloquear, revelar PII y aprobar movimientos de dinero.
- **Web:** CSP estricta, tokens en memoria con PKCE, rate limit propio para `/admin` y expiración por inactividad.
- **Alertas:** muchos rechazos de autorización, revelados de PII sobre un umbral o movimientos del fondo fuera de horario. Los umbrales los define negocio **[?]**.

## 7. Plan por fases

| Fase | Entregable                                                                                                                                                                                            | Desbloquea                                       | Depende de                       |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------- |
| 0    | Cerrar BO1–BO12                                                                                                                                                                                       | Todo                                             | PO, TL, UX                       |
| 1    | **Fundaciones:** proveedor de identidad y `CognitoStaffAuthenticator`; front en `apps/backoffice` con CI, lint, pruebas y contrato validado; login con MFA; `staff_audit_log`; exposición de `/admin` | Fases 2 a 6; la pausa deja de ser solo API       | BO2, BO8; pipeline de despliegue |
| 2    | **Operación mínima:** usuarios y soporte, cola de KYC, círculos (incluida la pausa ya existente) y ejecuciones del ciclo mensual                                                                      | Lanzar con `KYC_PROVIDER=manual`; soporte básico | Fase 1; L2, L5                   |
| 3    | **Finanzas:** fondo de garantía con capital semilla y doble aprobación, cuotas y pozos, cobros fallidos, mora y devoluciones                                                                          | Encender el scheduler con control; R18, R21      | Fase 1; T3; riel de pozos (T5)   |
| 4    | **Parámetros de negocio** versionados, con vista previa y doble aprobación                                                                                                                            | Cambiar reglas sin despliegue; R1, R4, R5        | Fase 1                           |
| 5    | **Contenido:** ofertas y metas de Home, banners, carrusel, ayuda y legales; `GET /v1/home/content` y secciones en la app                                                                              | Resto de COPAYNI-25; D7, D16, L4                 | Fase 1; BO4, BO5                 |
| 6    | **Notificaciones, referidos y reportes**                                                                                                                                                              | D6, E7                                           | T7, R7                           |

### 7.1 Avance (20 de diciembre de 2026)

| Fase | Estado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Jira                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 0    | Decididas BO3 a BO10. **BO7 se aprobó el 18/12/2026** y con ella **BO10 quedó en sí**. Siguen abiertas **BO1**, **BO2** —la que bloquea— y las dos que la propuesta destapó, **BO11** (i18n del back-office) y **BO12** (export CSV), que no son de maqueta                                                                                                                                                                                                                                                                                                              | —                    |
| 1    | **Parcial.** Hecho: `apps/backoffice` con CI, lint, pruebas y carga por sección; `staff_audit_log` de solo inserción; puerto de identidad con `oidc` y `dev`; login PKCE en el front y mapeo de grupos a roles en el backend; publicación del front (CloudFront sobre bucket privado, CSP estricta) y rate limit propio de `/admin`, con BO8 decidido sin filtro de red. Falta: verificar el proveedor de punta a punta (BO2, §7.2), aplicar el stack —que depende del despliegue (COPAYNI-12)— y el marco de la propuesta aprobada: barra lateral agrupada, step-up en la cabecera, distintivo de entorno y plantilla de página (**COPAYNI-179**), más la pantalla «Hoy» como destino del login (**COPAYNI-177**) | COPAYNI-65 · 72 · 74 · 177 y 179 |
| 2    | **Hecha.** Juntas con pausa y reanudación, cola y revisión de KYC, búsqueda de personas, acciones de soporte (sesiones, bloqueo, PII y notas) y ejecuciones del ciclo                                                                                                                                                                                                                                                                                                                           | COPAYNI-66 a 69 y 71 |
| 3    | **Parcial.** Hecha la lectura de cuotas, pozos y fondo de garantía, y los movimientos del fondo con doble aprobación (`staff_approvals`, regla provisional hasta BO6). Hecha la mora de lectura con las cuatro vistas (COPAYNI-94), el desglose de la deuda de un expulsado (COPAYNI-142) la condonación del cargo por mora (COPAYNI-143) y la quita de deuda con el piso del 5 % (COPAYNI-144), las dos con motivo y doble aprobación. Falta las devoluciones y la conciliación con la pasarela (T3)                                                                                                                                                                                                                                                        | COPAYNI-70 · 73 · 94 · 142 a 144 |
| 4    | **En curso.** Hecho: el precio congelado de la membresía deja de poder faltar y la lectura ya no recotiza (COPAYNI-131), y la política de mora se congela en la junta al empezar a aportar, con relleno de las juntas en curso en su siguiente corrida (COPAYNI-130). Son los dos `must` del grupo B: sin ellos, publicar un parámetro reescribe condiciones ya firmadas. Hecho también el almacenamiento versionado con vigencia, autor, aprobador y motivo, solo de inserción (COPAYNI-132), y el catálogo tipado de 52 parámetros con el puerto que resuelve por vigencia con respaldo al entorno y caché por fecha de negocio (COPAYNI-133). Hecha la pantalla con su propuesta, aprobación e historial (COPAYNI-134 a 137, 140 y 141). Migrados los puntos de lectura de los grupos **A** (10/10, lo que se congela al aceptar) y **B** (10/10, lo que relee el motor) al puerto que resuelve por vigencia; y migrado el grupo **C** (puerta de entrada) de 32 a 6 claves, en 11 sitios: de las seis que quedan, dos son `editable: false` —se migran, no se publican—, una solo vive en el log del arranque, dos esperaban que el proveedor de monedas fuese asíncrono —hecho en COPAYNI-167— y `JOIN_IDENTITY_CHECK` espera una decisión de producto (COPAYNI-166), porque resolverla por vigencia permitiría apagar el KYC desde el back-office ([detalle](api/admin.md#dónde-se-lee-cada-valor-copayni-133-paso-3)). El recuento lo fija `test/unit/modules/parameters/read-points.spec.ts`, que impide que suba. Hecho el runbook de cambio y vuelta atrás (COPAYNI-139, [runbook](runbooks/parametros.md)). El hueco del pagaré de quien toma una vacante de una junta en curso —el documento declaraba la morosidad vigente y el motor le aplicaba la congelada— **se cerró en COPAYNI-165**, así que ya no bloquea publicar las tres claves de mora; lo que sí las bloquea es el tope legal del cargo (L6, CM1–CM4). Falta el grupo **C** restante, que depende de COPAYNI-166 | COPAYNI-129 · 130 · 131 y 133 |
| 5–6  | Sin empezar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | —                    |

**Endpoints de la fase 2 [I]** (nombres provisionales):

- **[H] Implementado:** `GET /admin/v1/users?query=` (búsqueda exacta) y `GET /admin/v1/users/:id` ([admin.md](api/admin.md#búsqueda-de-personas))
- **[H] Implementado:** `POST /admin/v1/users/:id/sessions/revoke`, `POST /admin/v1/users/:id/block` y `/unblock`, y notas de soporte
- **[H] Implementado:** `POST /admin/v1/users/:id/pii/reveal` (motivo, step-up)
- **[H] Implementado:** `GET /admin/v1/kyc/reviews`, `GET /admin/v1/kyc/reviews/:id` y `GET /admin/v1/kyc/reviews/:id/pages/:page/url`
- **[H] Implementado:** `POST /admin/v1/kyc/reviews/:id/approve` y `/reject` (motivo de un catálogo; [admin.md](api/admin.md#revisión-manual-del-kyc))
- **[H] Implementado:** `GET /admin/v1/circles?state=` y `GET /admin/v1/circles/:id`
- **[H] Implementado:** `GET /admin/v1/cycle-runs` (la tarea diaria guarda cada ejecución)

**Endpoints de la fase 3 [I]:**

- **[H] Implementado, solo lectura:** `GET /admin/v1/finance/installments`, `/payouts` y `/guarantee-fund` ([admin.md](api/admin.md#finanzas-solo-lectura)). Lo que mueve dinero sigue pendiente de BO6
- **[H] Implementado:** `POST /admin/v1/guarantee-fund/movements` (propone), `GET /admin/v1/approvals` y `POST /admin/v1/approvals/:id/approve` y `/reject` ([admin.md](api/admin.md#doble-aprobación-del-fondo-de-garantía)). Regla provisional: `finance` y `super_admin`, nunca la misma persona (BO6)
- **[H] Implementado:** `GET /admin/v1/delinquency` (en gracia, expulsados, deudas y devoluciones; COPAYNI-94)

**Cadencias en el back-office (COPAYNI-118, implementado):**

Las vistas agrupaban por mes. Con tres cadencias conviviendo, un mes mezcla una junta mensual con cuatro semanas de otra: la cifra sale sumada y la conciliación deja de cuadrar a simple vista.

- **Juntas:** filtro por cadencia, y cada fila trae su cadencia y el día real de arranque (en semanal no es el día 1).
- **Cuotas:** cada fila se identifica por su turno y su fecha —«Semana 2 · 9 dic 2026»—, con el mes y el puesto como dato secundario, y hay filtro por cadencia.
- **Totales:** se agrupan por estado **y cadencia**, y nunca se suman entre sí. Con solo juntas mensuales sale una fila por estado, como antes, y además dice de qué cadencia es.
- **Pozos:** cada entrega trae su turno y su cadencia.
- **Fondo de garantía:** aporte y uso por cadencia, leídos por separado y no como un neto; los movimientos manuales no tienen junta y salen aparte.
- **Turnos de una junta:** el detalle pagina de 25 en 25, porque una junta semanal larga puede tener decenas.

### 7.2 Login del personal: qué está hecho y qué falta decidir (16 de noviembre de 2026)

**[H] Hecho y probado** (COPAYNI-72, sin depender del proveedor):

- **Backend (ST2):** `OidcStaffAuthenticator` valida el JWT del personal contra el JWKS del proveedor (firma RS256 o ES256, emisor, audiencia, vigencia con 60 s de tolerancia) y traduce los grupos a roles con `STAFF_OIDC_GROUPS_MAP`. `authenticatedAt` sale de `auth_time`, que es lo que exige el step-up.
- **Front (ST3):** flujo de código con PKCE S256, `state` de un solo uso contra CSRF, vuelta en `/auth/callback` que respeta la página que se quiso abrir, token solo en memoria y cierre de sesión también en el proveedor cuando publica `end_session_endpoint`.
- **Terraform (ST1):** aplicación OIDC en Identity Center, con acceso solo para los grupos `administradores`, `soporte` y `facturadores`, y la URI de vuelta registrada con `put-application-grant`.

**[?] Riesgo abierto: Identity Center puede no servir como proveedor de login del back-office.** La documentación de AWS apunta en contra y hay que comprobarlo contra el tenant real **antes** de dar BO2 por cerrado:

1. Su API de OIDC declara el `idToken` como **no soportado** y cubre sobre todo el _device authorization grant_ del inicio de sesión de la CLI.
2. Las aplicaciones _customer managed_ están pensadas para **trusted identity propagation** (canje de JWT con `CreateTokenWithIAM`), no para que una SPA inicie sesión con el flujo de código.
3. Está sin verificar que publique `/.well-known/openid-configuration` y un JWKS en el emisor, y **qué claim lleva los grupos** de la persona.

Qué comprobar, en este orden: que el emisor devuelva el documento de descubrimiento; que el token de la vuelta sea un JWT verificable con su JWKS; y qué claim trae los grupos (para fijar `STAFF_OIDC_ROLES_CLAIM`). Si algo de eso falla, la alternativa es **Cognito con MFA obligatorio** (la recomendación original de BO2): el código no cambia, porque el adaptador es de OIDC estándar; cambian la configuración y el stack de Terraform.

## 8. Estimación preliminar

Story points relativos al backlog actual. **Confianza baja:** no hay diseño del back-office ni velocidad histórica del equipo. No deben convertirse en horas ni fechas.

| Fase                                   | SP (rango) | Notas                                                           |
| -------------------------------------- | ---------- | --------------------------------------------------------------- |
| 1 Fundaciones                          | 21–34      | Lo más incierto: proveedor de identidad e infraestructura       |
| 2 Operación mínima                     | 21–34      | La pausa y el guard ya existen; KYC exige revisión de seguridad |
| 3 Finanzas                             | 13–21      | El registro contable y su caso de uso ya existen                |
| **MVP (1–3)**                          | **55–89**  |                                                                 |
| 4 Parámetros de negocio                | 13–21      |                                                                 |
| 5 Contenido                            | 21–34      | Incluye el endpoint público y las secciones en mobile           |
| 6 Notificaciones, referidos y reportes | 21–34      | Sujeto a D6, T7 y R7                                            |

## 9. Pruebas

- **Backend:** pruebas unitarias, de integración contra PostgreSQL y e2e de cada endpoint `/admin`, con los patrones del repositorio. Cada endpoint rechaza a los roles que no corresponden y exige step-up donde aplica.
- **Front:** pruebas de componentes y e2e (por ejemplo Playwright) de los flujos de revisión de KYC y de doble aprobación.
- **Contrato:** el cliente generado desde OpenAPI rompe el build si el contrato cambia.
- **Seguridad:** revisión antes de exponer PII o documentos (fase 2).

## 10. Riesgos

| Riesgo                                                                                     | Mitigación                                                                          |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Lanzar con `KYC_PROVIDER=manual` sin cola de revisión deja a los usuarios sin poder unirse | La cola de KYC entra en la fase 2, antes del lanzamiento                            |
| Un error del personal mueve dinero                                                         | Doble aprobación, motivo obligatorio y solo registros compensatorios                |
| Exposición de PII o documentos                                                             | Enmascarado por defecto, revelado auditado, URLs cortas y red interna               |
| El front depende de un pipeline de despliegue que todavía no existe                        | La fase 1 comparte el trabajo del pipeline de la API                                |
| Identity Center puede no servir de proveedor de login del back-office (§7.2)               | El adaptador es de OIDC estándar: si falla, se cambia a Cognito sin tocar el código |
| Las reglas sin definir (R1, R4, R5) cambian después de construir la fase 4                 | La fase 4 va después del MVP; los parámetros se versionan                           |

## 11. Decisiones pendientes

| #   | Pregunta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Responsable |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| BO1 | ¿Back-office propio para todo, o CMS headless solo para ayuda y legales? Sin issue: la ayuda y los legales se resolvieron por otra vía (COPAYNI-83)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | PO / TL     |
| BO2 | Proveedor de identidad del personal y política de MFA. Se eligió Identity Center y su aplicación OIDC ya está en Terraform, pero su parte OIDC **está sin verificar** (§7.2); la alternativa sigue siendo Cognito con MFA obligatorio                                                                                                                                                                                                                                                                                                                                                                                            | TL          |
| BO3 | ~~Confirmar la matriz de roles de §5~~ **Confirmada por el PO (8/12/2026) tal como está**, que es la que ya aplica `PERMISSIONS` en [Staff.ts](../apps/backoffice/src/domain/staff/Staff.ts). Sin cambios de código: levanta el último bloqueo para dar acceso a personal real. La matriz, por sección y rol, está tabulada en [D13/BO7](design/d13-bo7-backoffice.html) §6                                                                                                                                                                                                                | —           |
| BO4 | ~~Campos de "Popular Goals" y "Latest Offers"~~ **Decidido (16/11/2026) y construido en COPAYNI-25:** catálogo editable desde el back-office, con la ilustración por catálogo y el destino de lista cerrada ([home-content-plan.md](home-content-plan.md))                                                                                                                                                                                                                                                                                                                                                                       | —           |
| BO5 | ~~¿Las ofertas se segmentan por usuario?~~ **Decidido (16/11/2026): no en la v1**, con `audience` reservado para no romper el contrato después ([home-content-plan.md](home-content-plan.md) §3)                                                                                                                                                                                                                                                                                                                                                                                                                                 | —           |
| BO6 | **Decidido por el PO (14/11/2026):** solo los movimientos del **fondo de garantía** requieren doble aprobación, por el momento. Las demás acciones del backoffice no.                                                                                                                                                                                                                                                                                                                                                                                                                                                            | —           |
| BO7 | ~~Diseño UX del back-office (no existe en el Figma)~~ **Aprobada por el PO (18/12/2026):** la propuesta [D13/BO7](design/d13-bo7-backoffice.html) —marco, plantilla de página, mora (R20-1), doble aprobación y KYC—. Con ella **BO10 queda en sí**: la pantalla «Hoy» se construye. Siguen abiertas BO11 (i18n) y BO12 (export CSV) | —           |
| BO8 | ~~Exposición de `/admin`~~ **Decidido por el TL (17/11/2026): sin filtro de red.** `/admin` y el back-office quedan en internet; los protegen el login corporativo con MFA, un rate limit propio de la administración (WAF por IP y `ADMIN_RATE_LIMIT_MAX` en la API) y `staff_audit_log`. Se descartaron la lista de IP en el WAF (el personal no tiene IP fijas) y el ALB interno con VPN (del orden de 150 USD/mes y un cliente por operador). **Riesgo aceptado:** la puerta de la administración es una credencial, no una red; subir a lista de IP o a VPN es configuración, no código ([runbook](runbooks/backoffice.md)) | —           |
| BO9 | ~~Stack del front~~ **Decidido:** React, Vite y TanStack Query, sin librería de administración                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | TL          |
| BO10 | ~~¿Se construye la pantalla «Hoy»?~~ **Decidida por el PO (18/12/2026): sí.** Entró con la aprobación de la propuesta completa. Es la única pantalla nueva de D13/BO7 y la única con costo de desarrollo nuevo: los contadores ya existen. Ticket: **COPAYNI-177** | PO ✓ |
| BO11 | **COPAYNI-194.** ¿El back-office se traduce? Hoy los textos están en español en el código, sin i18n. Si alguna vez opera personal de otro país, hay que decidirlo **antes** de escribir dieciocho pantallas | PO / TL |
| BO12 | **COPAYNI-195.** ¿Exportar a CSV las vistas de finanzas y mora? Contabilidad lo va a pedir, y afecta a qué datos salen del sistema | PO / Legal |

## 12. Siguiente paso

Actualizado el 20 de diciembre de 2026.

1. **Cerrar BO2 con el TL.** Sigue siendo lo único que impide usar el back-office con personal real. No es trabajo de código: es comprobar contra el tenant que Identity Center devuelve el documento de descubrimiento, que el token de la vuelta es un JWT verificable con su JWKS y qué *claim* trae los grupos (§7.2). Si algo de eso falla, la alternativa es Cognito.
2. **Aplicar el stack en prd** (COPAYNI-12 y COPAYNI-74). El Terraform del CloudFront, la CSP y la zona delegada está escrito; en la cuenta de prd solo están aplicados `bootstrap` e `identity`.
3. **Construir el marco y la pantalla «Hoy»** (COPAYNI-179 y COPAYNI-177), en ese orden: los contadores del menú van sobre la barra lateral definitiva.
4. **Responder BO11 (COPAYNI-194) y BO12 (COPAYNI-195)** antes de empezar las fases 5 y 6. BO11 (i18n) deja de ser barato en cuanto existan dieciocho pantallas, que es justo lo que esas fases añaden; la propuesta recomendada es introducir el catálogo de claves dentro de COPAYNI-179, que ya va a tocar todas las pantallas. Las dos, con su propuesta, están en [decisiones-pendientes.md](decisiones-pendientes.md) §5.
5. ~~Confirmar la matriz de roles (BO3)~~ **hecho (8/12/2026)**.
6. ~~Si UX diseña el back-office en Figma (BO7), contrastarlo con lo construido~~ **hecho (18/12/2026)**: la propuesta se aprobó y lo que destapó son BO10, BO11 y BO12.
