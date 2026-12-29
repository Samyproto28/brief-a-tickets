# Ticket 04 — revisión de migración vectorial y repositorio único de Chunks

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base: `49b3f2b`

## Prisma y migración contra spec y arquitectura

- `apps/api/prisma/schema.prisma` agrega `DocumentChunk` con `chunkId` como identificador, `source`, `heading`, `content`, `contentHash`, `embedding Unsupported("vector(384)")` e índice por `source` mapeado a `DocumentChunk_source_idx`, igual que el contrato de `architecture.md`.
- La migración `20261229000000_add_document_chunks/migration.sql` crea la tabla con `embedding vector(384) NOT NULL`, la PK por `chunkId`, el índice por `source` y el índice HNSW `DocumentChunk_embedding_hnsw_cosine_idx` con `vector_cosine_ops`; no recrea la extensión `vector`, que ya existe desde la migración de `fundaciones`.
- La evidencia real contra PostgreSQL con pgvector muestra la columna como `vector(384)`, la extensión `vector` `0.8.1` y los tres índices esperados con `USING hnsw (embedding vector_cosine_ops)` y `USING btree (source)`.
- Prisma genera el cliente con el campo `Unsupported` sin exponerlo para escrituras tipadas; todo acceso a la tabla se hace por SQL parametrizado en el repositorio.

## Repositorio único de Chunks contra spec y arquitectura

- `apps/api/src/retrieval/document-chunk.repository.ts` expone las firmas de `architecture.md`: `DocumentChunkRepository(database: LazyPrisma)`, `replaceSource(source, chunks)`, `deleteSourcesNotIn(sources)` y `searchByEmbedding(embedding, topK)`, con `PersistableChunk` y `RetrievedChunk` en la entrada pública del módulo.
- `replaceSource` valida y serializa todos los vectores antes de abrir la transacción, borra los Chunks de la fuente e inserta los nuevos dentro de la misma transacción Prisma; si una inserción falla, la transacción revierte el borrado. Devuelve la cantidad de Chunks insertados y admite lista vacía para limpiar la fuente.
- `deleteSourcesNotIn` elimina únicamente las fuentes fuera de la lista retenida y, con lista vacía, elimina todos los Chunks sin construir SQL inválido.
- `searchByEmbedding` valida dimensión 384, componentes numéricos finitos y `TOP_K` entero positivo seguro antes de acceder a la base; ordena por distancia coseno `<=>` ascendente con desempate estable por `chunkId`, aplica `LIMIT` parametrizado y devuelve `chunkId`, `source`, `heading`, `content` y `distance`.
- Todo el SQL de `DocumentChunk` vive en el repositorio. Las escrituras y lecturas usan `$executeRaw`/`$queryRaw` con placeholders parametrizados, `Prisma.join` para listas de valores y cast explícito `::vector`; no se concatena ni interpola texto de usuario. El único otro uso de SQL crudo en `apps/api/src` es el health check de `pg_extension`, ajeno a la tabla de Chunks.
- Los errores de validación son `RangeError` con mensajes estáticos (`Invalid embedding vector`, `Invalid top K`) que no incluyen el valor recibido.

## Tests y guardrails

- `apps/api/test/unit/document-chunk-repository.spec.ts` prueba sin base ni red el rechazo de dimensiones distintas de 384, valores no finitos o no numéricos, vectores inválidos entre Chunks válidos, `TOP_K` inválido y payload adversarial, verificando que el repositorio no toque la base antes de validar.
- `apps/api/test/db/document-chunk-repository.db.spec.ts` prueba contra PostgreSQL real el tipo `vector(384)`, nulabilidad, índices y HNSW cosine; reemplazo transaccional y rollback ante inserción fallida; preservación de datos ante vector inválido; borrado de fuentes ausentes y de toda la tabla con lista vacía; orden por distancia coseno y `TOP_K`; tabla vacía; y valores adversariales en fuente, encabezado, contenido, vector y `TOP_K` sin alterar la tabla ni la consulta.
- `apps/api/vitest.db.config.ts` agrega `fileParallelism: false` y timeouts de 30 s, según el soporte previsto en `architecture.md`, para que los specs de DB que comparten `DocumentChunk` no se pisen.
- `npm test` queda en verde (113 tests de API y 2 de web), `npm run test:db` en verde (12 tests, 2 archivos) y los checks canónicos `typecheck`, `lint`, `boundaries`, `deadcode` y `build` en verde.

## Entorno de la evidencia de base

- El guardrail de base se corrió en una instancia PostgreSQL local/descartable (PostgreSQL 18.7 + pgvector 0.8.1) levantada en `/tmp`, pasando `DATABASE_URL` y `DIRECT_URL` por variables de entorno, sin usar bases de staging/producción ni leer o imprimir `.env`.
- El entorno no tenía Docker ni la imagen `pgvector/pgvector:pg17` disponible; el CI del repo mantiene `pgvector/pgvector:pg17` sin cambios. La verificación cubre el mismo contrato SQL/vectorial con PostgreSQL y pgvector reales.

No se encontraron desvíos respecto de `.scratch/nucleo-rag/spec.md` ni de `.scratch/nucleo-rag/architecture.md`.

Salida real de los checks canónicos y de base: [ticket-04-checks.txt](ticket-04-checks.txt).
