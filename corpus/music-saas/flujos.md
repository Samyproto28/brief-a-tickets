# Flujos — SaaS musical sintético

Documentación sintética de prueba de los flujos operativos de un SaaS musical ficticio. Los procedimientos usan identificadores inventados como `art_demo_001`, `track_demo_001`, `release_demo_001` y `statement_demo_001`, y no contienen datos personales ni información de empresas reales.

## Flujo de liquidación de regalías

1. El periodo se abre en UTC con formato `YYYY-MM` y ámbito por territorio y moneda.
2. El servicio de liquidación recibe eventos de consumo ya validados y deduplica por `eventId`.
3. Para cada evento resuelve el `trackId`, el artista mediante alias y fusiones, y el contrato vigente en la fecha UTC del consumo.
4. Calcula la regalía bruta multiplicando unidades por tarifa y redondea cada línea con half-up a dos decimales.
5. Suma los ajustes del periodo y aplica el arrastre negativo del artista y la moneda antes de decidir si hay pago.
6. Crea o actualiza el `RoyaltyStatement` en `draft` con sus `RoyaltyLine` y guarda totales calculados desde líneas ya redondeadas.
7. Valida que la suma de líneas coincida con el total y pasa el estado a `calculated`.
8. Tras la revisión, pasa a `approved`; desde ese momento las líneas quedan congeladas y los cambios se difieren al periodo siguiente.

Si un evento llega después del cierre, no se reabre el periodo: se registra como ajuste en el siguiente periodo abierto con referencia a la línea original. Un recálculo de un estado `draft` o `calculated` reemplaza sus líneas en una transacción y conserva la auditoría del motivo.

## Flujo de carga de lanzamientos

1. La solicitud de carga llega con `idempotencyKey`, `artistId`, título, fecha, territorio y lista de pistas.
2. El borde valida el esquema estricto, calcula el `payloadHash` con SHA-256 y consulta si el `idempotencyKey` ya existe.
3. Si existe con el mismo hash, responde con el resultado previo sin crear otro lanzamiento. Si existe con otro hash, responde HTTP 409 con `IDEMPOTENCY_CONFLICT`.
4. Si es nueva, verifica que el artista esté `active` o redirige una referencia fusionada a su artista destino; un artista `archived` se rechaza.
5. Crea `ReleaseUpload` y `Release` en `draft`, y encola un `IngestionJob`.
6. El procesador toma el lanzamiento y lo pasa de `draft` a `validated`.
7. El lanzamiento pasa de `validated` a `queued` y luego de `queued` a `processing` cuando el procesador lo toma.
8. El procesador valida fechas, títulos, duraciones, orden de pistas, duplicados y checksums de archivos. Si algo falla, el lanzamiento pasa de `validated` o `processing` a `rejected` con un código estático y la tarea `IngestionJob` queda en `failed`; ese error de validación no se reintenta.
9. Si todo es válido, asigna las pistas en `ReleaseTrack`, pasa el lanzamiento de `processing` a `published` y emite `ReleasePublished`.
10. Un lanzamiento `published` solo puede pasar a `withdrawn`; su metadata de pistas no se modifica y cualquier cambio requiere retirarlo y publicar una versión nueva con un `idempotencyKey` nuevo. Un lanzamiento `rejected` conserva el motivo y se corrige con una carga nueva que use un `idempotencyKey` nuevo.

Ejemplo de solicitud sintética:

```json
{
  "idempotencyKey": "upload_demo_001",
  "artistId": "art_demo_001",
  "title": "Lanzamiento Demo",
  "tracks": ["track_demo_001", "track_demo_002"]
}
```

## Flujo de alta de artistas

1. El alta recibe un nombre visible sintético, país y un alias inicial; no acepta datos personales reales.
2. Normaliza el nombre y busca coincidencias entre alias normalizados de artistas activos.
3. Si encuentra un artista activo equivalente, devuelve ese artista sin crear duplicados o propone una fusión.
4. Si no hay coincidencia, crea `Artist` con estado `active` y un `ArtistAlias` de tipo `stage`.
5. Registra el evento `ArtistCreated` en el outbox y devuelve el identificador sintético nuevo.
6. Antes de liquidar, vincula un `Contract` vigente con tarifa, moneda y rango de fechas en UTC.

Un artista creado por error puede quedar sin contratos ni lanzamientos; si ya tiene historial, la baja se resuelve archivándolo con estado `archived`, nunca borrando sus líneas o pagos.

## Flujo de correcciones

1. La corrección identifica el estado de cuenta, la línea o el ajuste afectado, el motivo y un `requestId`.
2. Si el estado está en `draft` o `calculated`, se recalcula el estado completo en una transacción y se reemplazan sus líneas.
3. Si el estado está en `approved`, `paid` o `disputed`, no se toca: se crea una línea de ajuste en el siguiente periodo abierto con `sourceLineId` y `adjustmentNote`.
4. El ajuste se redondea con half-up, se suma al neto del nuevo periodo y puede generar o aumentar un arrastre negativo.
5. Se registra auditoría con estado anterior, estado nuevo, motivo y actor sintético.
6. Repetir la corrección con el mismo `requestId` devuelve el resultado previo sin duplicar el ajuste.

Las correcciones nunca modifican un estado `paid` ni un estado `voided`. Si el artista fusionó su identidad entre ambos periodos, el ajuste se imputa al artista destino y conserva la referencia histórica.

## Flujo de cierre mensual

1. El primer día del mes siguiente a las 00:00 UTC, el servicio de liquidación marca el corte del periodo anterior.
2. Se congelan los eventos de consumo del periodo y se procesan los pendientes hasta vaciar la cola del mes.
3. Se calculan o recalculan los estados en `calculated` y se revisan totales, ajustes y arrastres negativos.
4. Los estados conformes pasan a `approved`; los que tienen diferencias quedan en `calculated` o pasan a `disputed` con motivo.
5. El servicio de pagos crea `Payout` para los estados aprobados con neto positivo superior al mínimo de `1.00` y aplica el arrastre correspondiente.
6. Los pagos avanzan de `pending` a `processing` y luego a `paid` tras la confirmación simulada; los fallos quedan en `failed` para reintento.
7. Se concilia cada pago contra su estado de cuenta y se cierra el periodo sin reabrir estados ya aprobados.
8. Cualquier consumo o corrección tardía se registra en el siguiente periodo abierto como ajuste trazable.

El cierre no borra eventos ni líneas. Si un pago mínimo no se alcanza, el saldo queda a favor para el periodo siguiente y no se emite pago parcial.

## Flujo de reintentos y recuperación

1. Un fallo transitorio de ingesta o de integración se registra con código estático y se reintenta hasta tres veces con esperas de uno, cinco y veinticinco minutos.
2. Cada reintento reutiliza la misma tarea `IngestionJob` o el mismo registro de dominio e incrementa el contador de intentos.
3. La operación aplicada debe ser idempotente por `idempotencyKey`, `eventId` o `requestId` para que un reintento no duplique efectos.
4. Los errores de validación no se reintentan y pasan directamente a estado fallido o rechazado.
5. Agotados los intentos, el mensaje queda en la cola de fallidos para revisión.
6. El reproceso manual exige un motivo auditado, verifica el estado actual y vuelve a usar el mismo identificador de idempotencia.
7. Si el trabajo ya estaba completado, el reproceso devuelve el resultado existente sin crear lanzamientos, líneas ni pagos nuevos.

Los circuitos abiertos y las colas de fallidos se revisan durante el cierre mensual. Los reintentos nunca reabren un estado de cuenta pagado ni duplican un pago confirmado.

## Flujo de fusión de artistas

1. Se eligen un artista origen y un artista destino distintos, ambos con estado `active` o `archived`, pero no ambos `archived`, y se registra el motivo.
2. Se verifica que ninguno esté ya fusionado y que la operación no cree un ciclo de redirecciones. No se permite fusionar un artista consigo mismo ni fusionar dos artistas archivados.
3. Se copian al destino los alias del origen que no existan; las colisiones se conservan y se registran para revisión.
4. Se reasignan pistas, lanzamientos, contratos, líneas históricas y saldos al artista destino dentro de una transacción.
5. El origen pasa a estado `merged` y su `mergedIntoId` apunta al destino.
6. Se emite `ArtistMerged` y las consultas posteriores redirigen el identificador antiguo al destino.

La fusión es irreversible. No se permite dividir un artista fusionado; si se descubre un error, se corrige con un artista nuevo y ajustes trazables sobre el destino.

## Flujo de pago y reverso

1. El pago se crea solo desde un estado de cuenta `approved`, con importe positivo después de aplicar el arrastre y el mínimo.
2. El `idempotencyKey` del pago se deriva del estado de cuenta y del artista para evitar duplicados en reintentos.
3. El pago pasa de `pending` a `processing` y luego a `paid` cuando la confirmación simulada es correcta.
4. Si la confirmación falla, el pago queda en `failed` con un código estático y puede reintentarse con el mismo identificador.
5. Una reversión no edita el pago original: crea un registro compensatorio y marca el original como `reversed`.
6. El reverso genera un ajuste negativo en el siguiente periodo abierto y actualiza el arrastre del artista.
7. La conciliación compara estado de cuenta y pagos; cualquier diferencia bloquea el cierre del lote hasta resolverla.
