# Ticket 06 — revisión de ingesta idempotente compartida y CLI segura

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base: `e697a7f`

## Rutas del Corpus

- `apps/api/src/ingestion/corpus-paths.ts` resuelve `<repo>/apps/api` y la raíz del repo desde `import.meta.url` mediante `resolveRepoPaths(moduleUrl)`; funciona igual desde `src/ingestion/` y `dist/ingestion/` y nunca usa `process.cwd()`. `resolveCorpusSourceDir(source)` resuelve fuentes relativas contra la raíz del repo y acepta rutas absolutas; `defaultCorpusSourceDir()` expone el Corpus fijo `<repo>/corpus/music-saas` para el futuro endpoint admin.
- El test unitario prueba las dos URLs simuladas (`src` y `dist`), la resolución de `corpus/music-saas` con `process.chdir` a un directorio temporal y el rechazo de fuentes vacías o con NUL.

## Carga determinista del Corpus

- `apps/api/src/ingestion/corpus-loader.ts` exporta `CorpusDocument`, `CorpusLoadFailureReason`, `CorpusLoadError` y `loadCorpus(sourceDir)`.
- Lee solo archivos regulares con extensión `.md` o `.prisma` del directorio, en orden determinista por puntos de código; ignora archivos no soportados, directorios y symlinks sin seguirlos.
- Decodifica UTF-8 estricto con `TextDecoder(..., { fatal: true })`, quita el BOM UTF-8 inicial y normaliza CRLF/CR a LF. Un error de decodificación produce `CorpusLoadError("invalid_encoding")`.
- El `source` es una ruta POSIX relativa normalizada: relativa al repo cuando el archivo está dentro (por ejemplo `corpus/music-saas/arquitectura.md`) y relativa al directorio fuente cuando está fuera; nunca es absoluta ni contiene `..`.
- Ausencia, no-directorio, directorio/archivo ilegible, UTF-8 inválido, directorio sin archivos soportados o documentos solo en blanco rechazan con `CorpusLoadError` de mensaje estático y `reason` tipado; los mensajes no incluyen rutas, contenido ni códigos de error del sistema.
- La carga ocurre antes de cualquier limpieza o escritura del repositorio; una fuente inválida o vacía nunca llega a `deleteSourcesNotIn`.

## Servicio de ingesta compartido

- `apps/api/src/ingestion/ingestion.service.ts` implementa `IngestionService(embeddings, repository, chunking)` con `ingestCorpus(sourceDir): Promise<IngestSummary>`.
- **Desviación aceptada respecto de la arquitectura:** `.scratch/nucleo-rag/architecture.md` esbozaba dos argumentos para el constructor (`embeddings`, `repository`). El ticket 06 exige que el servicio reciba las opciones de chunking validadas (`config.ingestion.chunkSize/chunkOverlap`), así que se agregó el tercer argumento `chunking: ChunkerOptions`; no cambia el flujo ni los contratos y queda documentado en este ticket sin editar `architecture.md` fuera de alcance.
- Flujo: carga documentos; rechaza cero documentos o cero Chunks antes de llamar al proveedor o a la base; chunkifica cada documento; embebe los contenidos en lotes secuenciales de tamaño fijo 16 con `await` en un bucle; valida la cantidad de vectores devuelta por lote y lanza `ProviderError("invalid_vector")` si no coincide; recién después de obtener todos los embeddings persiste cada fuente con `repository.replaceSource(source, chunksWithEmbeddings)` y al final limpia fuentes ausentes con `repository.deleteSourcesNotIn(sourceNames)`.
- Un `ProviderError` del proveedor se propaga sin cambios y sin mutación de la base. El servicio no registra contenido, rutas, vectores ni tokens.

## CLI segura y script de workspace

- `apps/api/src/ingestion/ingest-cli.ts` exporta `runIngestCli(options?)` con `argv`, `env`, `stdout`, `stderr` y `createRuntime` inyectables. El runtime por defecto usa `parseConfig(env)`, `createEmbeddingsProvider(config)`, `LazyPrisma`, `DocumentChunkRepository` e `IngestionService` con las opciones de `config.ingestion`.
- El parser de argumentos acepta solo `--source <path>` o `--source=<path>` y rechaza faltantes, vacíos, desconocidos, duplicados, valores con prefijo de opción y argumentos extra.
- Ante argumentos inválidos, configuración inválida, resumen inválido, error de ingesta o fallo de cierre imprime solo el mensaje estático `Ingestion failed` en stderr y devuelve 1; no emite detalles, rutas, contenido, vectores, tokens, valores de entorno, stack ni causa.
- El éxito valida el resumen con `ingestSummarySchema` y escribe solo `{"documents":N,"chunks":N}` en stdout, después de cerrar el runtime. `LazyPrisma.onModuleDestroy()` se llama siempre en `finally`; si el cierre falla no se imprime la línea de éxito y se devuelve 1.
- El guard de entrypoint compara `import.meta.url` con `process.argv[1]`, por lo que importar el módulo en tests no tiene efectos laterales. Verificado en ejecución real con `tsx` desde `src` y con `node` sobre `dist/ingestion/ingest-cli.js`.
- `apps/api/package.json` agrega el script `ingest`: `node --env-file-if-exists=../../.env --import tsx src/ingestion/ingest-cli.ts`; en CI/Render las variables se inyectan por entorno (en la verificación real se exportaron `DATABASE_URL`/`DIRECT_URL` como variables y se sanitizaron en la evidencia).
- `apps/api/src/ingestion/index.ts` expone la superficie pública de ingesta (chunker, loader, rutas y `IngestionService`) sin exportar helpers internos ni el CLI. `knip.json` solo agrega `src/ingestion/index.ts` a los entries de API; `ingest-cli.ts` ya era descubierto por knip y se quitó la entrada redundante.

## Tests agregados

- `apps/api/test/unit/corpus-loader.spec.ts` (10 tests): orden determinista por puntos de código, solo `.md`/`.prisma` regulares, ignorancia de no soportados/directorios/symlinks, BOM/CRLF/CR/acentos, Corpus del repo con fuentes relativas POSIX, fuentes temporales relativas, resolución de raíces desde URLs `src`/`dist`, `resolveCorpusSourceDir` independiente de cwd y rutas absolutas, y errores `CorpusLoadError` seguros para ruta faltante, no-directorio, directorio vacío/no soportado/solo blanco, UTF-8 inválido, archivo y directorio ilegibles y fuente inválida.
- `apps/api/test/unit/ingest-cli.spec.ts` (8 tests): argumentos inválidos sin crear runtime, configuración inválida con centinelas de secretos sin filtrar valores ni crear runtime, éxito con salida JSON validada y cierre, resolución de fuente relativa al repo aunque cambie el cwd, forma `--source=<path>`, fallo de ingesta con centinelas de secreto/ruta/vector ocultos y cierre igual, `ProviderError` oculto, fallo de cierre que suprime el éxito y resumen inválido rechazado.
- `apps/api/test/db/ingestion.db.spec.ts` (8 tests): repetición idempotente del Corpus del repo y de un Corpus temporal con mismos conteos/IDs y sin duplicados, limpieza de fuentes obsoletas, reemplazo por fuente cambiando solo la fuente modificada, lotes secuenciales máximos de 16 con máximo en vuelo 1, `ProviderError` propagado sin mutar la base, conteo de vectores inválido como `ProviderError("invalid_vector")` sin escrituras, y fuentes inválidas/faltantes/vacías/solo-encabezado que rechazan sin tocar Chunks existentes ni invocar embeddings.
- La limpieza del spec de ingesta usa un helper local `resetChunks()` que ejecuta `TRUNCATE TABLE "DocumentChunk"` vía Prisma `$executeRaw` en `beforeEach`, `afterEach` y `afterAll`. Reemplaza la limpieza anterior con `repository.deleteSourcesNotIn([])` porque los `DELETE` dejaban tuplas muertas en el índice HNSW y, en una base reutilizada, la búsqueda aproximada de `document-chunk-repository.db.spec.ts` devolvía menos filas que `LIMIT` (3 tests fallaban). `TRUNCATE` reinicia la tabla y el índice sin tocar aserciones ni código de producción.

## Verificación

- Checks canónicos en verde: `npm test` (API 149 tests en 18 archivos; web 2 tests), `npm run test:db` dos veces consecutivas sobre la misma base fresca (25 tests en 3 archivos en cada corrida), `npm run typecheck`, `npm run lint`, `npm run boundaries` (103 módulos, 274 dependencias, 0 violaciones), `npm run deadcode` y `npm run build`, todos con exit code 0.
- `apps/api/.cache/embeddings` estuvo ausente antes y después de los checks y de las ejecuciones reales del CLI; no se cargó ni descargó el modelo local.
- Base fresca local/descartable `brief_a_tickets_ticket06_sub` en PostgreSQL 18.7 + pgvector 0.8.1 (`127.0.0.1:55432`), con `DATABASE_URL`/`DIRECT_URL` exportadas; `npm run db:deploy` aplicó 2 migraciones, `npm run test:db` corrió dos veces sobre la misma base con 25/25 en ambas y la base se eliminó al final (`pg_database` devolvió 0). No se inspeccionaron ni imprimieron `.env*` ni secretos.
- Ejecución real del CLI desde TypeScript dos veces (`npm run ingest -w apps/api -- --source corpus/music-saas`): ambas imprimieron `{"documents":4,"chunks":108}` con exit 0; las dos consultas `psql` dieron 108 Chunks, 108 `chunkId` únicos, 4 fuentes y el mismo digest ordenado `13a11c947673c1dab3560a8cd8e106d6`. La consulta de duplicados devolvió 0.
- Ejecución real del CLI compilado dos veces (`node apps/api/dist/ingestion/ingest-cli.js --source corpus/music-saas`): ambas imprimieron `{"documents":4,"chunks":108}` con exit 0 y el mismo snapshot; tras insertar la fuente sintética `corpus/music-saas/stale-test.md` (1 Chunk), la primera corrida compilada la eliminó (0 Chunks de esa fuente) y mantuvo 108 Chunks/108 IDs únicos/4 fuentes con el mismo digest.
- Fallo controlado con fuente inexistente: exit 1, stdout de 0 bytes y stderr `Ingestion failed`; sin coincidencias de ruta, URL, `SECRET`, `Provider` ni `Error`; el snapshot de la base quedó intacto (108 Chunks y mismo digest).
- Nota de entorno: la suite existente `document-chunk-repository.db.spec.ts` deja su fixture final en la base al terminar `test:db`; para las corridas reales del CLI se vació la tabla descartable con `TRUNCATE TABLE "DocumentChunk"` antes de la primera corrida, como registra la evidencia. Ese spec preexistente no se modificó.

## Hallazgos y contradicciones

- Única desviación de diseño: el constructor de tres argumentos de `IngestionService` descrito arriba, requerido por el ticket para pasar las opciones de chunking validadas.
- Hallazgo de aislamiento corregido: el `DELETE FROM "DocumentChunk"` de la limpieza del spec de ingesta dejaba tuplas muertas en el índice HNSW; tras correr `ingestion.db.spec.ts` en una base reutilizada, 3 tests de `searchByEmbedding` en `document-chunk-repository.db.spec.ts` devolvían menos filas que el `LIMIT`. Se corrigió solo el setup/teardown del spec de ingesta con `TRUNCATE TABLE "DocumentChunk"` (`resetChunks()`), que también reinicia el índice HNSW; no se tocaron código de producción, otros specs, contratos, esquema ni migraciones.
- Observación para el ticket 07 (recuperación, sin cambio de alcance): la búsqueda HNSW es aproximada y puede devolver menos de `LIMIT` filas si el índice acumula tuplas muertas o no está calibrado; conviene tenerlo en cuenta al probar recuperación sobre tablas reutilizadas.
- No se encontraron otras contradicciones nuevas entre el ticket 06, la spec, la arquitectura y el código. No se cambiaron modelo, dimensión 384, umbrales, contratos, migraciones, esquema, flags ni se agregaron endpoints, rate limit, retrieval o generación.

Salida real de los checks canónicos, base y CLI: [ticket-06-checks.txt](ticket-06-checks.txt).
