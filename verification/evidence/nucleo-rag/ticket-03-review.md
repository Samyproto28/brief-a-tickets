# Ticket 03 — revisión de Corpus sintético y chunker

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base: `343e562`

## Corpus contra spec y arquitectura

- `corpus/music-saas/` contiene los cuatro archivos exigidos: `schema.prisma`, `reglas-de-negocio.md`, `arquitectura.md` y `flujos.md`.
- La documentación está en español y se declara sintética de prueba en cada archivo. Usa identificadores y nombres ficticios como `art_demo_001`, `track_demo_001`, `release_demo_001`, `statement_demo_001` y `Sello Demo`.
- Cubre los tres dominios exigidos: liquidación de regalías, carga de lanzamientos y catálogo de artistas. Incluye reglas de negocio, arquitectura, flujos operativos y un esquema Prisma de ejemplo con modelos, enums, generador y datasource.
- Bajo la configuración por defecto (`CHUNK_SIZE=500`, `CHUNK_OVERLAP=75`) produce 106 chunks y 59 secciones citables únicas entre encabezados Markdown y bloques Prisma de nivel superior, por encima del mínimo de 10.
- No contiene PII, secretos, datos de clientes, correos, URLs con credenciales, teléfonos, claves ni términos de credenciales. El test del Corpus escanea los cuatro archivos contra esos patrones.

## Chunker contra spec y arquitectura

- `apps/api/src/ingestion/chunker.ts` implementa la firma pura de `architecture.md`: `chunkDocument(document, options)` devuelve `ChunkDraft[]` con `chunkId`, `source`, `heading`, `content` y `contentHash`, sin Nest, Prisma, red ni estado global.
- Valida las opciones en el borde: `chunkSize` entero positivo y `chunkOverlap` entero mayor o igual a 0 y menor que `chunkSize`; rechaza ceros, negativos, igualdad, exceso, decimales, `NaN` e infinitos con `RangeError` de mensajes estáticos sin interpolar valores.
- Normaliza `source` a ruta relativa POSIX: convierte barras invertidas, colapsa separadores y segmentos `.`/`..`, y quita prefijos `./` y `/`. Fuentes equivalentes producen el mismo `source` y los mismos `chunkId`.
- Reconoce encabezados Markdown de `#` a `######`, arma el breadcrumb con los encabezados activos separados por `>`, resetea niveles hermanos y usa la fuente normalizada cuando no hay encabezado. Ignora encabezados dentro de bloques de código con fences de backticks o tildes.
- Para un archivo con basename `schema.prisma`, reconoce bloques de nivel superior `model`, `enum`, `generator` y `datasource` por profundidad de llaves, con heading `<tipo> <nombre>` y contenido completo del bloque; el preámbulo usa la fuente normalizada. Un bloque nunca se mezcla con otro.
- Cada sección se recorta en los extremos y se parte por caracteres con `chunkSize`; los cortes consecutivos de una misma sección solapan exactamente `chunkOverlap` caracteres, no cruzan secciones y descartan slices vacíos o solo con espacios. El contenido de cada slice conserva los caracteres originales para citas textuales.
- `contentHash` es SHA-256 hexadecimal del contenido; `chunkId` es SHA-256 hexadecimal de `JSON.stringify([source, index, content])`, estable entre llamadas y reingestas, y cambia si cambia fuente, índice o contenido.
- No se encontraron desvíos respecto de `.scratch/nucleo-rag/spec.md` ni de `.scratch/nucleo-rag/architecture.md`.

## Tests herméticos

- `apps/api/test/unit/chunker.spec.ts` cubre encabezados y breadcrumbs, reset de niveles, preámbulo, fences, bloques Prisma y no cruce de bloques, tamaño, solapamiento exacto, límites exactos, chunks de un carácter, secciones vacías, rechazo de configuraciones inválidas, determinismo, equivalencia de fuentes normalizadas, normalización CRLF/CR, cambio de contenido, derivación de `chunkId` por fuente/índice/contenido y hash SHA-256 independiente.
- Los invariantes del Corpus real verifican existencia de los cuatro archivos, marcador sintético, cobertura de los tres dominios, al menos 10 secciones, reglas de negocio esperadas, chunks acotados y normalizados, hashes únicos y bien formados, ausencia de patrones de PII/secretos y separación de bloques Prisma.

Salida real de los checks canónicos: [ticket-03-checks.txt](ticket-03-checks.txt).
