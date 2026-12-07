# Runbook: cambiar un parámetro de negocio

Cómo se cambia una regla con la que opera el producto —un tramo de precio, el cargo por mora, una duración de junta—, cómo se comprueba que surtió efecto y qué se puede deshacer.

Todo se hace desde el back-office, en **Parámetros**. No hace falta desarrollo ni despliegue.

**Lo primero, porque ahorra tiempo:** un cambio nunca lo publica una sola persona, y la vigencia tiene que ser **posterior a hoy**. Si necesita que algo rija hoy mismo, no hay forma de hacerlo por aquí; es a propósito.

---

## 1. Antes de proponer

Abra **Parámetros** y busque la clave. Cada fila dice tres cosas que conviene leer antes de escribir nada:

| Lo que dice la fila               | Qué significa                                                                                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Valor vigente** y de dónde sale | `versión` si alguien lo cambió por aquí, `entorno` si viene del despliegue. El número puede ser idéntico; «lo decidió alguien» y «viene del despliegue» no son lo mismo |
| **Grupo**                         | A quién alcanza el cambio. Es lo que decide qué se puede deshacer después (§5)                                                                                          |
| **Si se puede cambiar**           | Dos motivos distintos para un «no»: que **usted** no lleve ese dominio, o que **nadie** pueda cambiarlo en caliente. La pantalla los explica por separado               |

Use **Ver impacto** antes de enviar. No registra nada y responde dos cosas:

- **`violations`**: la propuesta rompe una regla del sistema. Nombra la regla y las claves en conflicto. Si aparece algo aquí, la propuesta se va a rechazar sola; corrija el valor.
- **`impact`**: **lo que falta congelar**, no «a cuánta gente afecta». Es deliberado: un número bajo no promete que no pase nada, dice cuántos casos quedarían resolviéndose con el valor nuevo porque todavía no fijaron el suyo.

---

## 2. Proponer

**Parámetros → la clave → Proponer cambio.** Tres campos:

- **Valor nuevo.** Con el formato que indica la fila (puntos básicos, días, unidades menores, lista `clave:valor` separada por comas).
- **Vigencia.** **Tiene que ser posterior a hoy.** Deje margen: ese intervalo es su ventana para revisar y, si hace falta, para echarse atrás antes de que entre.
- **Motivo.** Al menos 10 caracteres. Queda en la auditoría y es lo que alguien va a leer dentro de seis meses para entender por qué.

Se rechaza en el momento, sin registrar nada:

| Si ve                            | Qué pasó                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| Una regla nombrada               | Un invariante incumplido. Se evalúa el conjunto completo que quedaría vigente, no el valor aislado |
| «La vigencia debe ser futura»    | Pidió efecto hoy o antes                                                                           |
| «Ya hay una propuesta pendiente» | Alguien propuso otro cambio sobre la misma clave. Decídanla primero                                |
| «Su rol no lleva este dominio»   | El dominio lo lleva otro equipo (§6)                                                               |
| «No es editable»                 | Nadie puede cambiarlo en caliente, con el motivo                                                   |

---

## 3. Aprobar

**Parámetros → Propuestas pendientes.** Hacen falta dos cosas:

- **Llevar el dominio** del parámetro (§6), y
- **Poder decidir ese grupo de retroactividad**: `super_admin` si se congela al aceptar o lo relee el motor; `finance` o `super_admin` si es puerta de entrada.

**Quien aprueba no puede ser quien propuso.** Lo impide la base de datos, no la pantalla.

Al aprobar **se vuelve a comprobar todo**, porque entre proponer y aprobar pudo cambiar otra cosa:

| Si la aprobación se niega         | Qué hacer                                                                                                                                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PARAMETER_EFFECTIVE_DATE_PASSED` | La vigencia pasó mientras la propuesta esperaba. **No se publica con efecto retroactivo.** Propóngala de nuevo con fecha futura                                                                                                               |
| Un invariante nombrado            | El valor era válido al proponerlo y dejó de serlo. Ejemplo real: bajar la gracia de la semanal es válido hasta que alguien deshabilita esa cadencia. **La propuesta sigue pendiente**, no se cierra sola: decida si la rechaza o la reescribe |

Si la publicación falla después de aprobar, la propuesta **vuelve a pendiente**. Aprobada sin publicar sería una mentira en la auditoría. Vuelva a aprobarla.

---

## 4. Comprobar que surtió efecto

**El día antes de la vigencia.** En el historial de la clave, la entrada tiene que estar en **`scheduled`**: aprobada y todavía sin entrar. Si no está, no se publicó.

**El día de la vigencia.**

1. **Parámetros** muestra el valor nuevo, con origen `versión`.
2. En el historial, la entrada pasó a **`effective`** y la anterior a **`superseded`**.
3. Según el grupo, la comprobación real:

| Grupo                 | Dónde se ve que entró                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Se congela al aceptar | La siguiente unión, suscripción o reclamo de código usa el valor nuevo. Lo anterior **no se mueve**: está en su fila |
| Lo relee el motor     | La siguiente corrida del ciclo. Se ve en **Ejecuciones del ciclo**                                                   |
| Puerta de entrada     | La oferta cambia en la app en la petición siguiente                                                                  |

**Si no se ve en la app**, mire primero el origen en Parámetros. Si dice `entorno`, la versión no está publicada y el problema es de propuesta, no de lectura.

---

## 5. Volver atrás

**No se borra una versión.** La tabla es de solo inserción. Volver atrás es **publicar otra versión con el valor anterior**, con su propio motivo, siguiendo los pasos 2 y 3. El historial conserva las dos, que es lo que se quiere en una auditoría.

Y como toda vigencia es futura, **la vuelta atrás también lo es**: entre que decide revertir y que el valor anterior rige, pasa al menos un día.

Qué se deshace y qué no, por grupo:

| Grupo                     | Revertir deshace                                                    | Revertir **no** deshace                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Se congela al aceptar** | La oferta a partir de la vigencia                                   | Nada de lo cotizado mientras regía el valor nuevo. Una cuota, un cashback o un beneficio de referido ya congelados se quedan como están. **Si el valor estuvo mal un día, ese día quedó** |
| **Lo relee el motor**     | Lo que el motor resuelva a partir de la vigencia                    | Lo ya cobrado, y la política de cualquier junta que la haya fijado. Una junta fija la suya al empezar a aportar, así que revertir no alcanza a las que ya la tienen                       |
| **Puerta de entrada**     | La oferta: los montos, duraciones y cadencias vuelven a lo de antes | Las uniones hechas en el intervalo. Conservan sus condiciones y siguen su curso                                                                                                           |

**Lo que no se puede revertir por aquí, de ninguna manera:** dinero ya cobrado o pagado, un documento ya firmado y una cuota ya emitida. Eso es soporte caso por caso, no un parámetro.

### Antes de cambiar la mora, lea esto

Las tres claves de mora —`DELINQUENCY_GRACE_DAYS`, `LATE_FEE_BPS` y `EXPULSION_REFUND_PENALTY_BPS`— **ya se pueden publicar**. Tenían un requisito previo abierto y COPAYNI-165 lo cerró.

Lo que ocurría: quien tomaba una vacante de una junta **en curso** firmaba un pagaré que declaraba la morosidad **vigente**, mientras el motor le aplicaba la que **esa junta congeló**. Mientras las dos salían del mismo despliegue coincidían siempre y la diferencia era cero; publicar una de las tres la habría hecho real.

Ahora el documento declara **la que rige**: la congelada si la junta la congeló, y la vigente si todavía no empezó a aportar. El reintento de una unión reabre el mismo documento con los mismos números.

Lo que sigue siendo cierto, y conviene recordar al publicar una de las tres:

- **Una junta que ya aporta no cambia.** Fijó su política en su primera corrida y ningún cambio posterior la alcanza, así que el valor nuevo solo rige para las que arranquen después.
- **Eso vale también para sus vacantes.** Quien entre a ocupar el turno de un expulsado se rige por la política de esa junta, no por la del día en que entra, y su documento lo dice.

---

## 6. Quién lleva cada dominio

| Dominio       | Lo propone                             | Qué incluye                                                         |
| ------------- | -------------------------------------- | ------------------------------------------------------------------- |
| `risk`        | `finance`, `super_admin`               | mora, retención, fondo, confianza, límites de pay-in                |
| `pricing`     | `finance`, `super_admin`               | tramos de turno, fee, descuento, gastos de administración           |
| `commercial`  | `operations`, `finance`, `super_admin` | montos, duraciones, cadencias, planes de ahorro, referidos, monedas |
| `identity`    | `operations`, `super_admin`            | consentimiento, intentos de verificación, sesión de identidad       |
| `operational` | `operations`, `super_admin`            | plazos, día de vencimiento, versión de términos, zona de negocio    |

**Este mapeo es provisional** hasta que el PO lo confirme. Si le bloquea algo que debería llevar, es un cambio de una tabla en el código: pídalo, no busque la vuelta.

---

## 7. Lo que **no** se cambia por aquí

Estos **no están en el back-office** y seguirán siendo despliegue:

**OTP y passcode, base de datos, JWT, CORS, rate limits, observabilidad, pasarelas de pago y secretos.**

No es un olvido. No son reglas de negocio, y poder cambiarlas desde una pantalla web ampliaría la superficie de ataque sin ganar nada: quien entrara en una sesión del personal podría bajar la seguridad del producto en lugar de, como mucho, mover un precio que queda auditado y se revierte.

Tampoco se publican, aunque **sí** están en el catálogo, la **moneda oficial** y la **zona de negocio**: cambiarlas reinterpretaría todo importe y toda fecha ya guardados. Esas se migran con un cambio preparado, no con una versión.

---

## 8. Reconstruir quién cambió qué

En `staff_audit_log`, de solo inserción (un trigger rechaza `UPDATE`, `DELETE` y `TRUNCATE`). Las tres acciones:

| Acción                       | Entidad                | Qué guarda                          |
| ---------------------------- | ---------------------- | ----------------------------------- |
| `business_parameter.propose` | la clave del parámetro | `value`, `effectiveFrom` y `reason` |
| `business_parameter.approve` | la propuesta           | quién aprobó y cuándo               |
| `business_parameter.reject`  | la propuesta           | el motivo del rechazo               |

Cada fila trae el actor (id y correo), el resultado (`succeeded` o `failed`), el `trace_id` y la IP. Un intento rechazado **también** queda registrado, con su código de error: saber que alguien intentó bajar la mora y no pudo es información.

Para la pregunta «qué regía el 14 de marzo», no hace falta el registro de auditoría: el historial de la clave acepta una fecha y la responde directamente.

---

## Ver también

- [`docs/api/admin.md`](../api/admin.md) — los endpoints, el detalle de los grupos y las reglas que se comprueban
- [`docs/runbooks/backoffice.md`](backoffice.md) — cómo se publica y se protege el back-office
- [`docs/backoffice-plan.md`](../backoffice-plan.md) — el plan de la fase 4 y qué falta
