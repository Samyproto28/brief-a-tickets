# Ticket 03 — revisión de Corpus sintético y chunker

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base: `343e562` · Seguimiento de hallazgos bajos sobre `397ee98`

## Corpus contra spec y arquitectura

- `corpus/music-saas/` contiene los cuatro archivos exigidos: `schema.prisma`, `reglas-de-negocio.md`, `arquitectura.md` y `flujos.md`.
- La documentación está en español y se declara sintética de prueba en cada archivo. Usa identificadores y nombres ficticios como `art_demo_001`, `track_demo_001`, `release_demo_001`, `statement_demo_001` y `Sello Demo`.
- Cubre los tres dominios exigidos: liquidación de regalías, carga de lanzamientos y catálogo de artistas. Incluye reglas de negocio, arquitectura, flujos operativos y un esquema Prisma de ejemplo con modelos, enums, generador y datasource.
- `schema.prisma` alinea la liquidación con `reglas-de-negocio.md`: `RoyaltyStatement` es único por `[period, territory, currency]` y `ArtistCarryForward` modela el arrastre por `[artistId, currency]`.
- `flujos.md` alinea la fusión de artistas con las reglas (solo artistas distintos, no ambos `archived`, y ninguno ya fusionado) y la carga de lanzamientos con la secuencia `draft → validated → queued → processing → published`, las transiciones `validated`/`processing → rejected` y `published → withdrawn`.
- Bajo la configuración por defecto (`CHUNK_SIZE=500`, `CHUNK_OVERLAP=75`) produce 108 chunks y 60 secciones citables únicas entre encabezados Markdown y bloques Prisma de nivel superior, por encima del mínimo de 10.
- No contiene PII, secretos, datos de clientes, correos, URLs con credenciales, teléfonos, claves ni términos de credenciales. El test del Corpus escanea los cuatro archivos contra esos patrones.

## Chunker contra spec y arquitectura

- `apps/api/src/ingestion/chunker.ts` implementa la firma pura de `architecture.md`: `chunkDocument(document, options)` devuelve `ChunkDraft[]` con `chunkId`, `source`, `heading`, `content` y `contentHash`, sin Nest, Prisma, red ni estado global.
- Valida las opciones en el borde: `chunkSize` entero positivo y `chunkOverlap` entero mayor o igual a 0 y menor que `chunkSize`; rechaza ceros, negativos, igualdad, exceso, decimales, `NaN` e infinitos con `RangeError` de mensajes estáticos sin interpolar valores.
- Normaliza `source` a ruta relativa POSIX: convierte barras invertidas, colapsa separadores y segmentos internos `.`/`..`, y quita prefijos `./` y `/`. Rechaza con `RangeError` estático (`Invalid source`, sin interpolar valores) fuentes vacías o en blanco, las que normalizan a cadena vacía (`""`, `"."`, `"/"`, `"corpus/.."`) y las rutas relativas que escapan de la raíz (`"../evil.md"`, `"corpus/../../evil.md"`). Fuentes válidas equivalentes producen el mismo `source` y los mismos `chunkId`, y el fallback de `heading` a la fuente normalizada nunca queda vacío.
- Reconoce encabezados Markdown de `#` a `######`, arma el breadcrumb con los encabezados activos separados por `>`, resetea niveles hermanos y usa la fuente normalizada cuando no hay encabezado. Ignora encabezados dentro de bloques de código con fences de backticks o tildes.
- Para un archivo con basename `schema.prisma`, reconoce bloques de nivel superior `model`, `enum`, `generator` y `datasource` por profundidad de llaves, con heading `<tipo> <nombre>` y contenido completo del bloque; el preámbulo usa la fuente normalizada. Un bloque nunca se mezcla con otro.
- Cada sección se recorta en los extremos y se parte por caracteres con `chunkSize`; los slices consecutivos de una misma sección solapan exactamente `chunkOverlap` caracteres y no cruzan secciones. El chunker descarta slices vacíos o solo con espacios, por lo que dos chunks emitidos consecutivos de una misma sección pueden no solapar y dejar un hueco de caracteres en blanco descartados; `architecture.md` no exige solapamiento continuo tras ese descarte. El contenido de cada slice conserva los caracteres originales para citas textuales.
- `contentHash` es SHA-256 hexadecimal del contenido; `chunkId` es SHA-256 hexadecimal de `JSON.stringify([source, index, content])`, estable entre llamadas y reingestas, y cambia si cambia fuente, índice o contenido.
- Se corrigieron los cuatro hallazgos de severidad baja de la verificación independiente (endurecimiento de `source`, alineación del esquema con las reglas de liquidación, alineación de `flujos.md` con las reglas de lanzamientos y fusiones, y precisión del alcance del solapamiento); no quedan desvíos conocidos respecto de `.scratch/nucleo-rag/spec.md` ni de `.scratch/nucleo-rag/architecture.md`.

## Tests herméticos

- `apps/api/test/unit/chunker.spec.ts` cubre encabezados y breadcrumbs, reset de niveles, preámbulo, fences, bloques Prisma y no cruce de bloques, tamaño, solapamiento exacto, límites exactos, chunks de un carácter, secciones vacías, rechazo de fuentes vacías/raíz/rutas que escapan con error estático, fallback de `heading` no vacío, huecos posibles entre chunks emitidos al descartar slices solo-espacios, rechazo de configuraciones inválidas, determinismo, equivalencia de fuentes normalizadas, normalización CRLF/CR, cambio de contenido, derivación de `chunkId` por fuente/índice/contenido y hash SHA-256 independiente.
- Los invariantes del Corpus real verifican existencia de los cuatro archivos, marcador sintético, cobertura de los tres dominios, al menos 10 secciones, reglas de negocio esperadas, alineación del esquema y de `flujos.md` con las reglas de negocio, chunks acotados y normalizados, hashes únicos y bien formados, ausencia de patrones de PII/secretos y separación de bloques Prisma.

Salida real de los checks canónicos: [ticket-03-checks.txt](ticket-03-checks.txt).
