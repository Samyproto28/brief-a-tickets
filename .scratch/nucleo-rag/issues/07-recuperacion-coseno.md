# 07: Recuperación por similitud coseno con SQL parametrizado

**What to build:** El servicio de recuperación embebe la consulta con el `EmbeddingsProvider` configurado, ejecuta la búsqueda por similitud coseno a través del repositorio único de Chunks con el límite `TOP_K` y devuelve Chunks con `chunkId`, fuente, encabezado, contenido y distancia, ordenados por distancia ascendente. No registra ni persiste el texto de consulta y no concatena texto en SQL; toda la consulta vectorial sigue viviendo en el repositorio parametrizado. Si no hay filas devuelve una lista vacía para que el pipeline de Generación decida el error sin llamar al LLM. Un texto de búsqueda adversarial que incluya sentencias SQL no altera la consulta ni la tabla.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 04 — Migración `vector(384)`, índice HNSW cosine y repositorio único de Chunks; 05 — Embeddings falsos, selección de proveedor y carga perezosa sin modelo en salud; 06 — Ingesta idempotente compartida y CLI segura.

Status: done

- [x] La recuperación embebe la consulta, aplica `TOP_K` configurado y devuelve Chunks ordenados por distancia coseno con sus campos observables.
- [x] Toda la SQL vectorial permanece en el repositorio único y es parametrizada, sin concatenación ni interpolación de texto.
- [x] Un texto de búsqueda adversarial no altera la consulta, la tabla ni los datos.
- [x] Si no hay Chunks devuelve lista vacía sin error no controlado ni invocación al LLM desde este servicio.
- [x] Guardrail/evidencia: `npm run test:db` con Corpus ingestado, orden por distancia, respeto de `TOP_K`, lista vacía y prueba con parámetro adversarial `'; DROP TABLE ...` sin efecto; `npm test` y checks canónicos `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salidas reales de `npm run test:db` (28 tests en 4 archivos, dos corridas consecutivas sobre base fresca), la corrida enfocada del caso adversarial (3/3), `npm test` (API 152 tests en 19 archivos; web 2 tests) y los checks canónicos `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde: [ticket-07-checks.txt](../../../verification/evidence/nucleo-rag/ticket-07-checks.txt) y [ticket-07-review.md](../../../verification/evidence/nucleo-rag/ticket-07-review.md).
