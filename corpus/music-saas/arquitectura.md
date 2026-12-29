# Arquitectura — SaaS musical sintético

Documentación sintética de prueba de la arquitectura de referencia de un SaaS musical ficticio. Describe servicios, datos, consistencia, integraciones y observabilidad para los dominios de liquidación de regalías, carga de lanzamientos y catálogo de artistas. Todos los identificadores, nombres y ejemplos son inventados y no corresponden a personas ni empresas reales.

## Visión general de servicios

La plataforma se organiza en servicios de dominio con límites explícitos: catálogo, lanzamientos, liquidación, pagos, ingesta y notificaciones simuladas. Cada servicio es dueño de sus tablas y expone operaciones internas; ningún servicio lee directamente las tablas de otro. La comunicación asíncrona usa eventos de dominio versionados y un patrón outbox transaccional.

Los servicios comparten un modelo de identificadores sintéticos estables y un contrato común de errores estáticos. Las operaciones de escritura son idempotentes por `idempotencyKey`, `eventId` o `requestId` según corresponda. Las lecturas de catálogo resuelven alias y fusiones antes de responder. El entorno de demostración usa datos inventados en todas las capas.

### Servicio de catálogo

El servicio de catálogo es dueño de `Artist`, `ArtistAlias` y `Track`. Mantiene los alias normalizados, las fusiones irreversibles y la redirección de identificadores fusionados hacia el artista destino. Valida que el nombre visible no esté vacío, que el estado sea válido y que un artista fusionado no se modifique como entidad independiente.

Publica eventos de dominio como `ArtistCreated`, `ArtistAliasAdded` y `ArtistMerged` a través del outbox. Las consultas de pistas y artistas pasan siempre por este servicio para aplicar la resolución de alias. No calcula regalías ni conoce contratos, salvo el identificador del artista que comparten los demás dominios.

### Servicio de lanzamientos

El servicio de lanzamientos es dueño de `Release`, `ReleaseTrack` y `ReleaseUpload`. Recibe solicitudes de carga, valida el payload en el borde, calcula el `payloadHash` con SHA-256 y aplica idempotencia por `idempotencyKey`. Si la solicitud es nueva, crea el lanzamiento en `draft` y encola una tarea `IngestionJob`.

Durante el procesamiento verifica metadata, orden de pistas, duplicados y checksums de archivos. Al publicar, emite `ReleasePublished`; al fallar una validación, marca el lanzamiento como `rejected` y emite `ReleaseRejected`. No escribe líneas de regalía ni estados de cuenta: solo informa qué lanzamientos y pistas quedaron disponibles para el catálogo y la liquidación.

### Servicio de liquidación

El servicio de liquidación es dueño de `Contract`, `RoyaltyStatement` y `RoyaltyLine`. Consume eventos de consumo validados y eventos de publicación de lanzamientos, resuelve el artista mediante alias y fusiones, elige el contrato vigente en la fecha UTC del evento y calcula las líneas con precisión decimal.

Aplica redondeo half-up una vez por línea, suma totales desde líneas redondeadas y gestiona el arrastre negativo por artista y moneda. Controla la máquina de estados del estado de cuenta: `draft`, `calculated`, `approved`, `paid`, `disputed` y `voided`. Un recálculo de un estado abierto reemplaza sus líneas dentro de una transacción; un estado aprobado o pagado no se modifica y se corrige en el periodo siguiente.

### Servicio de pagos

El servicio de pagos es dueño de `Payout`. Toma estados de cuenta en `approved`, aplica el pago mínimo y el arrastre negativo ya resuelto por liquidación, y crea un pago por artista, moneda y estado de cuenta. Cada pago tiene un `idempotencyKey` derivado de forma determinista para que un reintento no duplique el desembolso.

Los estados de un pago son `pending`, `processing`, `paid`, `failed` y `reversed`. Un pago `paid` no se edita; una reversión genera un registro compensatorio y conserva el original. Los pagos se reconcilian contra el estado de cuenta antes de marcarse como `paid` y cualquier diferencia bloquea el cierre del lote.

## Modelo de datos

La fuente de verdad es PostgreSQL y el acceso se describe con el esquema Prisma sintético. Las tablas principales son `Artist`, `ArtistAlias`, `Track`, `Release`, `ReleaseTrack`, `ReleaseUpload`, `Contract`, `RoyaltyStatement`, `RoyaltyLine`, `Payout` e `IngestionJob`. Las relaciones usan identificadores sintéticos estables y no almacenan datos personales.

Los importes se guardan como decimal de dos posiciones y las fechas como marcas UTC. Los estados usan enums cerrados para que la base rechace valores desconocidos. Los campos de idempotencia son únicos y los índices cubren las consultas por artista, estado y periodo. El historial de estados y las líneas aprobadas no se borran físicamente.

### Consistencia y transacciones

Cada agregado se modifica dentro de una transacción local de PostgreSQL. Los eventos se escriben en una tabla outbox en la misma transacción que el cambio de dominio y se publican después del commit. La entrega es al menos una vez, por lo que cada consumidor deduplica por `eventId` antes de aplicar efectos.

Las transiciones de estado validan el estado actual dentro de la transacción para evitar carreras entre dos procesos. No hay transacciones distribuidas entre servicios. La liquidación solo lee eventos de consumo ya confirmados; un evento tardío se procesa en el siguiente periodo abierto. Los recálculos y los pagos son idempotentes ante reintentos.

## Integraciones externas simuladas

Las integraciones de demostración representan un feed de consumo, un feed de distribución de lanzamientos, un almacenamiento de archivos y una pasarela de pagos simulada. Cada integración tiene un adaptador en el borde que valida la forma del mensaje, aplica un tiempo máximo de espera y traduce la respuesta a tipos de dominio.

Los adaptadores no confían en la entrada externa: rechazan campos desconocidos, validan tamaños y normalizan fechas a UTC. La configuración sensible se inyecta por variables de entorno y no se guarda en el repositorio. Los ejemplos usan identificadores sintéticos como `art_demo_001` y nunca incluyen datos reales ni direcciones externas reales.

### Reintentos y circuitos

Las llamadas salientes usan un tiempo máximo de cinco segundos y hasta tres intentos con espera exponencial. Solo se reintentan errores transitorios de red o respuestas 5xx; los errores de validación 4xx no se reintentan. Si un adaptador acumula cinco fallos consecutivos, el circuito se abre durante un minuto y luego prueba una llamada de sondeo.

Los mensajes que agotan reintentos van a una cola de mensajes fallidos con su código de error estático y el `eventId`. El reproceso manual exige un motivo auditado y reutiliza el mismo identificador de idempotencia. Un reintento nunca duplica lanzamientos, líneas de regalía, estados de cuenta ni pagos.

## Observabilidad

Los servicios emiten registros estructurados en JSON con `requestId`, `eventId`, servicio, operación, duración y resultado. La lista permitida de campos excluye contenido de pistas, nombres de archivos, datos personales y cuerpos completos de solicitudes. Los errores se registran con códigos estáticos y no con valores de entrada.

Las métricas incluyen latencia por operación, tasa de errores, antigüedad de la cola, tareas `IngestionJob` fallidas, diferencias de totales en liquidación y pagos rechazados. Las alertas se activan por cola retrasada, aumento de fallos de ingesta, estados en `disputed` sin revisar y diferencias entre estado de cuenta y pago. Las trazas distribuidas usan identificadores sintéticos y no propagan contenido de negocio.

### Salud y operación

Cada servicio expone verificaciones internas de salud y estado que no tocan tablas de negocio ni cargan modelos pesados. Los interruptores de función permiten apagar ingesta o generación de pagos sin desplegar y tienen valor apagado por defecto en entornos sensibles. Las migraciones de esquema son compatibles hacia atrás y se aplican antes de arrancar la versión nueva.

Los procedimientos operativos documentan cómo revisar una cola detenida, cómo reprocesar una tarea fallida y cómo anular un estado de cuenta en borrador. Los estados aprobados o pagados solo se corrigen con ajustes en el periodo siguiente. Las operaciones de mantenimiento se registran con actor sintético y motivo.

### Seguridad y privacidad

El Corpus y las tablas de ejemplo son completamente sintéticos: no contienen datos personales, información de contacto ni datos de empresas reales. Las entradas externas se validan con esquemas estrictos y se escapan al mostrarse en interfaces o exportaciones. Los servicios aplican el mínimo privilegio entre módulos y no comparten tablas de escritura.

La configuración sensible se inyecta desde el entorno y nunca se versiona ni se expone en respuestas. Los registros aplican una lista permitida de campos y no incluyen contenido de negocio. Las pruebas usan identificadores inventados y verifican que no aparezcan datos reales en el repositorio.

## Despliegue y entornos

La plataforma se despliega en tres entornos de demostración: local, staging y producción simulada. Cada entorno usa una base PostgreSQL separada y variables de configuración propias. Las migraciones se aplican de forma controlada antes del arranque y los servicios nuevos arrancan con interruptores de función apagados.

El pipeline verifica tipos, formato, límites de importación, pruebas herméticas y construcción antes de desplegar. Las pruebas no llaman a servicios externos ni usan datos reales. Un despliegue fallido se revierte apagando los interruptores o volviendo a la versión anterior sin modificar los datos históricos.
