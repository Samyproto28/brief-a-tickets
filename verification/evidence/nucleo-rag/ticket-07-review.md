# Ticket 07 — revisión de recuperación por similitud coseno con SQL parametrizado

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base: `84aa3ec`

## Servicio de recuperación

- `apps/api/src/retrieval/retrieval.service.ts` implementa `RetrievalService(embeddings: EmbeddingsProvider, repository: DocumentChunkRepository, config: AppConfig)` con `retrieve(text: string): Promise<readonly RetrievedChunk[]>`.
- `retrieve` llama exactamente una vez a `embeddings.embedQuery(text)` con el texto recibido, pasa el vector devuelto y `config.retrieval.topK` a `repository.searchByEmbedding(embedding, topK)` y devuelve los resultados del repositorio en orden de distancia ascendente. Si el repositorio devuelve cero filas devuelve `[]`; un `ProviderError` del proveedor de embeddings se propaga tipado y sin cambios.
- El servicio no importa ni invoca al LLM, no registra logs, no persiste ni incluye el texto de consulta en errores. No contiene SQL: toda la búsqueda vectorial parametrizada sigue viviendo en `DocumentChunkRepository.searchByEmbedding`.
- `apps/api/src/retrieval/index.ts` exporta `RetrievalService` junto a `DocumentChunkRepository`, `PersistableChunk` y `RetrievedChunk`. No se modificaron migraciones, esquema, contratos, configuración, modelo, dimensión 384, umbrales ni el repositorio.

## Tests unitarios

- `apps/api/test/unit/retrieval.service.spec.ts` (3 tests, sin base de datos ni red, con dobles de prueba): verifica que `retrieve` embebe la consulta una sola vez con el texto exacto, no llama a `embedDocuments`, pasa el embedding devuelto y el `TOP_K` configurado no default (`7`) al repositorio, devuelve los campos `chunkId`, `source`, `heading`, `content` y `distance` en el orden del repositorio; verifica que un resultado vacío del repositorio devuelve `[]` sin error con `TOP_K=4`; y verifica que un `ProviderError` se propaga como la misma instancia tipada (`name`, `reason`, mensaje estático) sin incluir el texto centinela de la consulta en el error ni en el stack, sin llamadas a `console.*`, sin red (`fetch` espiado) y sin invocar al repositorio ni a `embedDocuments`.

## Tests de base de datos y aislamiento HNSW

- `apps/api/test/db/retrieval.db.spec.ts` (3 tests) usa una configuración con `TOP_K=3` (no default), `FakeEmbeddingsProvider` y el Corpus real `corpus/music-saas` ingestado con `IngestionService`. Verifica que la recuperación devuelve exactamente `TOP_K=3` Chunks con distancia finita en rango, orden ascendente de distancia, campos observables `chunkId`, `source`, `heading`, `content` y `distance`, resultados idénticos a la búsqueda directa del repositorio con el embedding de la consulta y correspondencia con la fila almacenada; verifica que una tabla sin Chunks devuelve `[]`; y verifica que el texto de consulta adversarial exacto `'; DROP TABLE "DocumentChunk";--` devuelve resultados ordenados sin alterar la tabla ni los datos (snapshot de `chunkId`, `source`, `heading`, `content` y `contentHash`) y que una consulta normal posterior devuelve el mismo resultado que la línea base.
- Aislamiento: un helper local `resetChunks()` ejecuta `TRUNCATE TABLE "DocumentChunk"` en `beforeEach`, `afterEach` y `afterAll`, y cierra `LazyPrisma` en `afterAll`. Cada test parte de tabla e índice HNSW vacíos, sin tuplas muertas, y el spec no afecta a otros specs de la suite. No se modificaron `document-chunk-repository.db.spec.ts` ni `ingestion.db.spec.ts`.
- Nota HNSW: sobre la tabla sembrada y reseteada con `TRUNCATE`, la búsqueda aproximada devolvió siempre las `TOP_K` filas esperadas en las dos corridas consecutivas de `npm run test:db` (28/28) y en la corrida enfocada del spec de recuperación (3/3). No se observó un problema de recuperación por aproximación HNSW ni se cambió el índice o la migración.

## Verificación

- Checks canónicos en verde: `npm test` (API 152 tests en 19 archivos; web 2 tests), `npm run test:db` dos veces consecutivas sobre la misma base fresca (28 tests en 4 archivos en cada corrida), `npm run typecheck`, `npm run lint`, `npm run boundaries` (106 módulos, 290 dependencias, 0 violaciones), `npm run deadcode` y `npm run build`, todos con exit code 0.
- `apps/api/.cache/embeddings` estuvo ausente antes y después de los checks; no se cargó ni descargó el modelo local.
- Base fresca local/descartable `brief_a_tickets_ticket07_sub` en PostgreSQL 18.7 + pgvector 0.8.1 (`127.0.0.1:55432`, binarios en `/tmp/pgroot`), con `DATABASE_URL`/`DIRECT_URL` exportadas como variables de entorno. `npm run db:deploy` aplicó 2 migraciones; `npm run test:db` pasó dos veces consecutivas; la corrida enfocada con reporter verbose pasó 3/3; la base se eliminó al final y `pg_database` devolvió 0. No se inspeccionaron ni imprimieron archivos `.env*` ni secretos.
- Archivos tocados: `apps/api/src/retrieval/retrieval.service.ts`, `apps/api/src/retrieval/index.ts`, `apps/api/test/unit/retrieval.service.spec.ts`, `apps/api/test/db/retrieval.db.spec.ts`, `verification/evidence/nucleo-rag/ticket-07-checks.txt`, `verification/evidence/nucleo-rag/ticket-07-review.md` y `.scratch/nucleo-rag/issues/07-recuperacion-coseno.md`.

## Hallazgos y contradicciones

- No hubo desviaciones respecto de `.scratch/nucleo-rag/architecture.md`: el constructor de tres argumentos `(embeddings, repository, config)` y `retrieve(text)` coinciden con el contrato.
- No se encontraron contradicciones nuevas entre el ticket 07, la spec, la arquitectura y el código. La recuperación devuelve `distance` como campo observable, tal como fija la arquitectura y el ticket.
- No se cambiaron modelo, dimensión, umbrales, contratos, migraciones, esquema, flags, repositorio ni otros tickets.

Salida real de los checks canónicos y de la base descartable: [ticket-07-checks.txt](ticket-07-checks.txt).
