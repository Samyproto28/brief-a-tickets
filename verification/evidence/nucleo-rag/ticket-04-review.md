# Ticket 04 — revisión de migración vectorial y repositorio único de Chunks

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base original: `49b3f2b`
Follow-up sobre: `17d7991`

## Prisma y migración contra spec y arquitectura

- `apps/api/prisma/schema.prisma` agrega `DocumentChunk` con `chunkId` como identificador, `source`, `heading`, `content`, `contentHash`, `embedding Unsupported("vector(384)")`, índice por `source` mapeado a `DocumentChunk_source_idx` e índice de `embedding` mapeado a `DocumentChunk_embedding_hnsw_cosine_idx`, igual que el snippet actualizado de `architecture.md`.
- La migración `20261229000000_add_document_chunks/migration.sql` crea la tabla con `embedding vector(384) NOT NULL`, la PK por `chunkId`, el índice por `source` y el índice HNSW `DocumentChunk_embedding_hnsw_cosine_idx` con `vector_cosine_ops`; no recrea la extensión `vector`, que ya existe desde la migración de `fundaciones`. La migración SQL no cambió en el follow-up.
- La deriva de Prisma queda alineada: `node scripts/prisma.mjs validate --schema apps/api/prisma/schema.prisma` pasa y `node scripts/prisma.mjs migrate diff --from-migrations apps/api/prisma/migrations --to-schema-datamodel apps/api/prisma/schema.prisma --shadow-database-url "$SHADOW_URL" --script` devuelve `-- This is an empty migration.` con exit code 0 y sin `DROP INDEX`.
- La evidencia real contra PostgreSQL con pgvector muestra la columna como `vector(384)`, la extensión `vector` `0.8.1`, la base local descartable `brief_a_tickets_followup` en `127.0.0.1:55432` y los tres índices esperados con `USING hnsw (embedding vector_cosine_ops)` y `USING btree (source)`.
- Prisma genera el cliente con el campo `Unsupported` sin exponerlo para escrituras tipadas; todo acceso a la tabla se hace por SQL parametrizado en el repositorio.

## Repositorio único de Chunks contra spec y arquitectura

- `apps/api/src/retrieval/document-chunk.repository.ts` expone las firmas de `architecture.md`: `DocumentChunkRepository(database: LazyPrisma)`, `replaceSource(source, chunks)`, `deleteSourcesNotIn(sources)` y `searchByEmbedding(embedding, topK)`, con `PersistableChunk` y `RetrievedChunk` en la entrada pública del módulo.
- `replaceSource` valida y serializa todos los vectores antes de abrir la transacción, borra los Chunks de la fuente e inserta los nuevos dentro de la misma transacción Prisma; si una inserción falla, la transacción revierte el borrado. Devuelve la cantidad de Chunks insertados y admite lista vacía para limpiar la fuente.
- `deleteSourcesNotIn` elimina únicamente las fuentes fuera de la lista retenida y, con lista vacía, elimina todos los Chunks sin construir SQL inválido.
- `searchByEmbedding` valida dimensión 384, componentes numéricos finitos, norma distinta de cero y `TOP_K` entero positivo seguro antes de acceder a la base; ordena por distancia coseno `<=>` ascendente con desempate estable por `chunkId`, aplica `LIMIT` parametrizado y devuelve `chunkId`, `source`, `heading`, `content` y `distance`.
- `serializeVector` es el dueño único de la validación en el borde del repositorio: rechaza dimensión distinta de 384, componentes no numéricos o no finitos y vectores de norma cero (todos los componentes en 0, incluido `-0`) con `RangeError` y mensaje estático `Invalid embedding vector`, sin incluir valores y antes de tocar la base o abrir la transacción tanto en `replaceSource` como en `searchByEmbedding`.
- Todo el SQL de `DocumentChunk` vive en el repositorio. Las escrituras y lecturas usan `$executeRaw`/`$queryRaw` con placeholders parametrizados, `Prisma.join` para listas de valores y cast explícito `::vector`; no se concatena ni interpola texto de usuario. El único otro uso de SQL crudo en `apps/api/src` es el health check de `pg_extension`, ajeno a la tabla de Chunks.
- Los errores de validación son `RangeError` con mensajes estáticos (`Invalid embedding vector`, `Invalid top K`) que no incluyen el valor recibido.

## Tests y guardrails

- `apps/api/test/unit/document-chunk-repository.spec.ts` prueba sin base ni red el rechazo de dimensiones distintas de 384, valores no finitos o no numéricos, vectores de norma cero con componentes `0` y `-0` en persistencia y búsqueda (verificando `RangeError`, mensaje estático y `database.calls === 0`), vectores inválidos entre Chunks válidos, `TOP_K` inválido y payload adversarial, verificando que el repositorio no toque la base antes de validar.
- `apps/api/test/db/document-chunk-repository.db.spec.ts` prueba contra PostgreSQL real el tipo `vector(384)`, nulabilidad, índices y HNSW cosine; reemplazo transaccional y rollback ante inserción fallida; preservación de la tabla ante vector inválido y vector de norma cero en persistencia y búsqueda; empates de distancia coseno con desempate observable por `chunkId` ascendente insertado fuera de orden; orden por distancia coseno de vectores no normalizados con distancias observables independientes de la magnitud; borrado de fuentes ausentes y de toda la tabla con lista vacía; orden por distancia coseno y `TOP_K`; tabla vacía; y valores adversariales en fuente, encabezado, contenido, vector y `TOP_K` sin alterar la tabla ni la consulta.
- `apps/api/vitest.db.config.ts` agrega `fileParallelism: false` y timeouts de 30 s, según el soporte previsto en `architecture.md`, para que los specs de DB que comparten `DocumentChunk` no se pisen.
- `npm test` queda en verde (114 tests de API y 2 de web), `npm run test:db` en verde (16 tests, 2 archivos) y los checks canónicos `typecheck`, `lint`, `boundaries`, `deadcode` y `build` en verde.

## Riesgo preexistente fuera de este arreglo

- `deleteSourcesNotIn([])` borra todos los Chunks de la tabla y el spec de DB lo invoca en `beforeEach`. Si `.env` apunta a una base no descartable y no se exportan `DATABASE_URL`/`DIRECT_URL`, el harness `--env-file-if-exists=../../.env` podría cargar esa URL y los tests borrarían `DocumentChunk` real. Queda documentado como riesgo preexistente, fuera de este arreglo y sin cambios de comportamiento. Los tests y la evidencia se corrieron con `DATABASE_URL` y `DIRECT_URL` exportadas explícitamente hacia la base local descartable `brief_a_tickets_followup` en `127.0.0.1:55432`, verificando el datasource antes de `npm run test:db`.

## Entorno de la evidencia de base

- El guardrail de base se corrió en una instancia PostgreSQL local/descartable (PostgreSQL 18.7 + pgvector 0.8.1) levantada en `/tmp`, pasando `DATABASE_URL` y `DIRECT_URL` por variables de entorno, sin usar bases de staging/producción ni leer o imprimir `.env`.
- El entorno no tenía Docker ni la imagen `pgvector/pgvector:pg17` disponible; el CI del repo mantiene `pgvector/pgvector:pg17` sin cambios. La verificación cubre el mismo contrato SQL/vectorial con PostgreSQL y pgvector reales.

Tras el follow-up no se encontraron desvíos respecto de `.scratch/nucleo-rag/spec.md` ni de `.scratch/nucleo-rag/architecture.md`.

Salida real de los checks canónicos y de base: [ticket-04-checks.txt](ticket-04-checks.txt).
