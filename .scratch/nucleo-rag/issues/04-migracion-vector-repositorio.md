# 04: Migración `vector(384)`, índice HNSW cosine y repositorio único de Chunks

**What to build:** Se agrega el modelo Prisma `DocumentChunk` con `chunkId` como identificador, fuente, encabezado, contenido, hash de contenido y embedding `vector(384)`, junto con la migración que crea la tabla, el índice por fuente y un índice HNSW con operador de distancia coseno. La dimensión 384 es la única compartida por la migración, el modelo local, el proveedor falso y los tests. Un único repositorio de Chunks es dueño de todo el SQL de la tabla: reemplaza atómicamente los Chunks de una fuente en una transacción, elimina los Chunks de fuentes que ya no existen en el Corpus y busca por similitud coseno con `TOP_K`, validando dimensión 384 y valores finitos antes de consultar. Las escrituras y consultas vectoriales usan SQL parametrizado con cast explícito a vector, sin concatenar texto de usuario ni interpolar valores; los servicios no acceden directamente a Prisma para esta tabla.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 03 — Corpus sintético de SaaS musical y chunker determinista.

Status: done

- [x] La migración crea `DocumentChunk` con `vector(384)` y el índice HNSW cosine; Prisma modela la tabla sin intentar insertar el campo vectorial por su API tipada.
- [x] El repositorio único implementa reemplazo transaccional por fuente, limpieza de fuentes ausentes y búsqueda coseno parametrizada con validación de vector y `TOP_K`.
- [x] Ningún otro módulo ejecuta SQL de Chunks; no hay concatenación de texto en consultas vectoriales.
- [x] Guardrail/evidencia: `npm run db:deploy && npm run test:db` contra PostgreSQL con pgvector, verificando tipo `vector(384)`, índice HNSW, reemplazo y borrado de fuentes, orden por distancia coseno y parámetro adversarial sin alterar la tabla; `npm test` para validaciones herméticas del repositorio si aplica; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** [ticket-04-checks.txt](../../../verification/evidence/nucleo-rag/ticket-04-checks.txt) con la salida real de `npm run db:deploy` (2 migraciones aplicadas), `npm run test:db` (12 tests en verde), la verificación en PostgreSQL con pgvector del tipo `vector(384)`, extensión `vector` e índice HNSW cosine, el chequeo de alcance del SQL de Chunks y los checks canónicos (`npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode`, `npm run build`) en verde; [ticket-04-review.md](../../../verification/evidence/nucleo-rag/ticket-04-review.md) con la revisión del diff contra la spec y la arquitectura.
