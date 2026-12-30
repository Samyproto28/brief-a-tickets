# Reglas de negocio — SaaS musical sintético

Documentación sintética de prueba de un SaaS musical ficticio. Describe reglas para liquidación de regalías, carga de lanzamientos y catálogo de artistas usando identificadores inventados como `art_demo_001`, `track_demo_001`, `release_demo_001` y `Sello Demo`. No contiene datos personales, información de empresas reales ni datos de producción.

## Liquidación de regalías

### Cálculo de regalías

La regalía bruta de cada línea se calcula como las unidades informadas multiplicadas por la tarifa del contrato vigente en la fecha de consumo. La fecha se evalúa en UTC y el contrato aplicable es aquel cuyo rango `validFrom`/`validTo` cubre esa fecha. Si dos contratos se solapan, gana el de `validFrom` más reciente y el otro se conserva solo como historial.

Los importes intermedios se calculan con precisión decimal y se redondean una sola vez por línea, al final del cálculo, con redondeo half-up (mitad hacia arriba, alejándose de cero en el empate) a dos decimales. El total del estado de cuenta es la suma de las líneas ya redondeadas; nunca se recalcula el total desde valores sin redondear. Una línea con unidades iguales a cero no genera regalía salvo que tenga un ajuste explícito con motivo.

### Importes, monedas y redondeo

Todos los importes se guardan en la moneda del contrato, que por defecto es `USD`, con dos decimales. El redondeo half-up se aplica al resultado de cada línea y al total de ajustes. Por ejemplo, `12.345` se redondea a `12.35` y un ajuste de `0.005` se redondea a `0.01`. Los valores negativos siguen la misma regla alejándose de cero en el empate.

Si un contrato usa una moneda distinta, la conversión se realiza con la tasa publicada para el periodo y se redondea a dos decimales antes de sumar las líneas. Un estado de cuenta no mezcla monedas: se genera un estado por periodo, territorio y moneda. Los redondeos parciales no se acumulan entre líneas ni entre periodos.

### Arrastre negativo y pago mínimo

Si el neto de un artista en un periodo es negativo por adelantos, contracargos, devoluciones o ajustes, no se genera pago. El saldo negativo se registra en `carryForward` del artista y la moneda, y se arrastra al siguiente periodo abierto. El arrastre negativo se aplica antes de calcular si corresponde un pago y nunca se compensa entre artistas distintos ni entre monedas distintas.

El pago mínimo por operación es de `1.00` en la moneda del contrato. Si el neto disponible después de aplicar el arrastre es positivo pero menor que el mínimo, el importe queda como saldo a favor y se traslada al periodo siguiente. Un arrastre negativo de más de doce periodos consecutivos requiere revisión antes de aprobar nuevos pagos del artista.

### Estados de liquidación

Los estados de un estado de cuenta (`StatementStatus`) son `draft` (borrador), `calculated` (calculado), `approved` (aprobado), `paid` (pagado), `disputed` (disputado) y `voided` (anulado). Las transiciones permitidas son: `draft` a `calculated`, `calculated` a `approved`, `approved` a `paid`, `calculated` o `approved` a `disputed`, y `draft` o `calculated` a `voided`.

Un estado en `approved` congela líneas, tarifas, arrastres y totales. Un estado `paid` es definitivo y no se edita ni se elimina. Si aparece un error después de aprobar, se crea una corrección en el siguiente periodo abierto en lugar de modificar el estado cerrado. Pasar a `voided` conserva el registro completo con su motivo de anulación y no borra líneas históricas.

### Ajustes y correcciones

Las correcciones sobre un estado en `draft` o `calculated` recalculan el estado completo dentro de una transacción y reemplazan sus líneas. Las correcciones sobre un estado `approved`, `paid` o `disputed` se registran como líneas de ajuste en el siguiente periodo abierto. Cada línea de ajuste conserva `sourceLineId` para apuntar a la línea original, `adjustmentNote` con el motivo y el periodo de origen.

Un ajuste puede ser positivo o negativo y sigue las mismas reglas de redondeo half-up y de arrastre negativo que las líneas normales. Un estado `paid` nunca se edita ni se elimina: el ajuste posterior se liquida en un estado nuevo y se audita con actor sintético, motivo y `requestId`. Repetir la misma solicitud de corrección con el mismo identificador no duplica líneas de ajuste.

## Carga de lanzamientos

### Identificador de idempotencia

Cada solicitud de carga de lanzamiento incluye un `idempotencyKey` único por artista y operación. La plataforma calcula el `payloadHash` con SHA-256 sobre el contenido normalizado de la solicitud. Si se repite la misma solicitud con el mismo `idempotencyKey` y el mismo `payloadHash`, se devuelve el resultado original sin crear otro lanzamiento ni otra tarea de ingesta.

Si el mismo `idempotencyKey` llega con un `payloadHash` distinto, la solicitud se rechaza con el código `IDEMPOTENCY_CONFLICT` y respuesta HTTP 409, y el lanzamiento existente no se modifica. El identificador de idempotencia se conserva en `ReleaseUpload` y en `Release`. Un reintento interno del procesamiento reutiliza el mismo registro y no solicita un identificador nuevo.

### Validación de lanzamientos

Un lanzamiento requiere título, artista existente con estado `active`, fecha de publicación, territorio y al menos una pista con título y duración mayor que cero. El artista no puede estar `archived` ni `merged`; si está fusionado, la carga se redirige al artista destino antes de validar. La fecha de publicación puede ser pasada o futura hasta veinticuatro meses; fuera de ese rango se rechaza con el código `RELEASE_DATE_RANGE`.

Las pistas se identifican por `trackId` cuando ya existen en el catálogo o por un código de referencia sintético cuando son nuevas. El orden dentro de cada disco debe ser único y no puede haber posiciones duplicadas. Los archivos aceptados son audio WAV o FLAC e imagen PNG o JPG; cada pista se valida con su checksum SHA-256. Un lanzamiento con algún archivo faltante o corrupto no se publica.

### Estados de lanzamiento

Los estados de un lanzamiento (`ReleaseStatus`) son `draft`, `validated`, `queued`, `processing`, `published`, `rejected` y `withdrawn`. El flujo normal avanza de `draft` a `validated`, luego a `queued` y `processing`, y termina en `published`. Un lanzamiento `validated` o `processing` puede pasar a `rejected`; un lanzamiento `published` puede pasar a `withdrawn`.

Un lanzamiento `rejected` conserva el motivo y puede corregirse con una carga nueva que use un `idempotencyKey` nuevo. Un lanzamiento `published` no se modifica en su metadata de pistas: cualquier cambio requiere retirarlo y publicar una versión nueva. Repetir el procesamiento de un lanzamiento ya `published` con el mismo identificador devuelve el estado actual sin duplicar pistas ni asociaciones `ReleaseTrack`.

### Reprocesos y reintentos

Los fallos técnicos de ingesta se reintentan hasta tres veces con esperas exponenciales de uno, cinco y veinticinco minutos. Los errores de validación no se reintentan: el lanzamiento pasa a `rejected` y la tarea `IngestionJob` queda en `failed` con un `errorCode` estático. Cada reintento incrementa `attempt` en la misma tarea y mantiene el mismo `payloadHash`.

Si se agotan los reintentos, la tarea queda en `failed` y se registra para revisión. Un reproceso posterior debe usar el mismo `ReleaseUpload` y verificar que el lanzamiento no haya sido publicado ya. Los reintentos nunca crean dos lanzamientos, dos asociaciones de pistas ni dos estados de cuenta por el mismo evento.

## Catálogo de artistas

### Alta de artistas

El alta crea un `Artist` con estado `active`, nombre visible, país y un alias inicial de tipo `stage`. El nombre visible se normaliza para detectar duplicados: se eliminan espacios repetidos, se pasa a minúsculas y se retiran diacríticos. Si ya existe un artista activo con un alias normalizado igual, no se crea un duplicado; se devuelve el artista existente o se propone una fusión.

Cada artista nace con un identificador sintético estable como `art_demo_001`. El alta no acepta datos personales reales ni información de contacto; solo usa identificadores de demostración y nombres claramente ficticios como `Artista Demo`. Antes de recibir líneas de regalía, el artista debe tener un contrato vigente y un alias activo.

### Alias y fusiones de artistas

Un artista puede tener varios `ArtistAlias` de tipo `legal`, `stage`, `transliteration` o `spelling`. Al fusionar dos artistas, el origen pasa a estado `merged`, su campo `mergedIntoId` apunta al artista destino y todos sus alias se copian al destino si no existen. Las pistas, lanzamientos, contratos y líneas históricas se reasignan al destino sin perder el identificador original.

La fusión es irreversible: un artista fusionado no se puede dividir ni reactivar por separado. Los alias normalizados del origen siguen resolviendo al artista destino en búsquedas, cargas y liquidaciones. Si un alias ya existe en el destino con otro origen, se conserva el alias del destino y se registra la colisión para revisión. No se permite fusionar un artista consigo mismo ni fusionar dos artistas archivados.

### Catálogo y metadata

Un `Track` pertenece a un solo artista y puede participar en varios lanzamientos mediante `ReleaseTrack`. El título y la duración son obligatorios; la duración se guarda en milisegundos y debe ser mayor que cero. Las pistas se referencian por identificador y no por título para evitar ambigüedad cuando cambian los alias o los títulos visibles.

Las búsquedas de catálogo resuelven primero los alias activos y redirigen los identificadores de artistas fusionados al artista destino. Un lanzamiento puede agrupar pistas existentes y pistas nuevas, pero una pista no puede aparecer dos veces en el mismo lanzamiento. Los títulos se conservan con su texto original para citas y se comparan con su forma normalizada solo para detectar duplicados.

### Integridad y bajas

Un artista con líneas de regalía, contratos, lanzamientos o pagos no se elimina físicamente: se archiva con estado `archived`. Archivar conserva alias e historial, bloquea nuevas cargas y no cambia estados de cuenta ya emitidos. Un artista fusionado no se archiva por separado; su historial se consulta a través del artista destino.

Las eliminaciones físicas solo se permiten en registros de prueba sin historial y requieren un motivo auditado. Los estados de cuenta, líneas y pagos son inmutables una vez aprobados o pagados. Cualquier baja que afecte regalías debe resolverse con ajustes y no borrando información.

## Reglas transversales

### Zona horaria y periodos

Todas las fechas y horas se guardan y comparan en UTC. El periodo mensual usa el formato `YYYY-MM` y se cierra el primer día del mes siguiente a las 00:00 UTC. Un evento de consumo con marca 23:59 UTC del último día del mes pertenece al periodo que termina; un evento con marca 00:00 UTC del día siguiente pertenece al periodo nuevo.

No se usa la zona horaria local del navegador ni la del servidor para decidir el periodo. Las fechas de publicación y de vigencia de contratos se interpretan en UTC. Un evento tardío que llega después del cierre se registra en el siguiente periodo abierto como ajuste, nunca reabriendo un periodo ya cerrado.

### Auditoría y trazabilidad

Cada cambio de estado registra actor sintético, motivo, estado anterior, estado nuevo y `requestId`. Los registros de auditoría son append-only y no se editan ni se eliminan. Las tareas de ingesta guardan su checksum, número de intento y código de error estático. Los registros operativos no incluyen contenido de pistas, datos personales ni información de contacto.

Las correcciones, fusiones, anulaciones y reintentos deben poder reconstruirse a partir de la auditoría y del historial de estados. Un identificador de solicitud repetido devuelve el resultado anterior sin crear un efecto nuevo. La trazabilidad usa identificadores sintéticos y nunca valores de producción.
