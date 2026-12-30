# Ticket 05 — revisión de embeddings falsos, selección de proveedor y carga perezosa

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base: `55d2a9c`

## Proveedor falso

- `apps/api/src/embeddings/fake-embeddings.provider.ts` agrega `FakeEmbeddingsProvider implements EmbeddingsProvider` con `embedQuery(text)` y `embedDocuments(texts)` separados.
- Vectoriza por hash de tokens con SHA-256 en 384 dimensiones, deriva 4 contribuciones por token con signo y magnitud desde el digest, y normaliza L2 al final. Es determinista, sin red y sin estado externo ni mutable compartido entre llamadas.
- Texto vacío, solo espacios o solo puntuación usa un bucket determinista derivado del texto crudo; si una combinación de tokens cancelara la norma, usa el mismo fallback. `embedDocuments([])` devuelve `[]` y cada vector devuelto mide 384, tiene números finitos no nulos y norma L2 1.
- Se exporta desde `apps/api/src/embeddings/index.ts`.

## Factoría y composición

- `apps/api/src/embeddings/create-embeddings-provider.ts` exporta `createEmbeddingsProvider(config, localModelLoader?)` con `switch` exhaustivo sobre `config.embeddings.provider`: `fake` devuelve `new FakeEmbeddingsProvider()` y `local` devuelve `new LocalEmbeddingsProvider(localModelLoader ?? new LazyLocalModelLoader(createTransformersRuntimeFactory()), { timeoutMs: config.embeddings.timeoutMs })`. No hay fallback automático en ninguna dirección.
- Construir el provider no llama `getRuntime()`, no lee la caché y no importa `@huggingface/transformers`; el import dinámico sigue encerrado en la factoría del runtime y la verificación de caché ocurre antes de importar.
- `apps/api/src/embeddings/embeddings.provider.ts` conserva la interfaz `EmbeddingsProvider` intacta y agrega el token de inyección `EMBEDDINGS_PROVIDER`, exportado desde `embeddings/index.ts`.
- `AppModule.register(config, options)` y `createApp(config, options)` aceptan `embeddingsProvider?` y `localModelLoader?`. El módulo provee `EMBEDDINGS_PROVIDER` con `options.embeddingsProvider ?? createEmbeddingsProvider(config, options.localModelLoader)`; no muta `process.env` ni lee secretos. `CreateAppOptions` extiende las opciones del módulo.
- Como aún no existe endpoint de embeddings, el cableado se verifica resolviendo el token `EMBEDDINGS_PROVIDER` en la app Nest real y comprobando que el loader inyectado llega al `LocalEmbeddingsProvider` resuelto.

## Tests y cobertura

- `apps/api/test/unit/fake-embeddings.spec.ts`: 384 dimensiones, números finitos no nulos, L2=1 en consulta y documentos, determinismo entre llamadas e instancias, texto vacío/solo espacios/solo puntuación, texto repetido, `embedDocuments([])`, entradas distintas con vectores distintos, llamadas concurrentes independientes sin estado compartido y sin red (`fetch` espiado).
- `apps/api/test/unit/create-embeddings-provider.spec.ts`: `fake` devuelve `FakeEmbeddingsProvider` sin tocar un loader inyectado; `local` devuelve `LocalEmbeddingsProvider` sin cargar al construir, usa solo el loader inyectado en la primera operación, construye el provider local por defecto sin tocar la caché, mapea `EMBEDDINGS_TIMEOUT_MS` al timeout de inferencia y propaga un loader fallido como `ProviderError` (`model_unavailable`) con mensaje estático, sin vector falso de respaldo.
- `apps/api/test/unit/local-embeddings.spec.ts`: se conserva el test existente que verifica que el adapter local pasa consulta y documentos crudos sin prefijos `query: `/`passage: `; se agrega cobertura de salida 384 con números finitos y de artefactos ausente, corrupto por tamaño y hash inválido a través de `LazyLocalModelLoader` + `LocalEmbeddingsProvider`, con `ProviderError` (`model_unavailable`), mensaje estático y `fetch` sin llamadas. Los tests existentes de singleton, carga perezosa, timeout y verificación de artefactos se reutilizan sin duplicarlos.
- `apps/api/test/unit/local-model-runtime-factory.spec.ts`: se agrega un caso que prueba que caché ausente, tamaño distinto o hash distinto fallan con `ModelArtifactError` antes de invocar `pipeline` o el extractor, sin llamadas de red.
- `apps/api/test/http/local-embeddings-lazy.http.spec.ts`: con `APP_ENV=local`, `LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=local` y base inalcanzable, la app arranca, `GET /api/status` devuelve 200 con las tres flags exactas y `GET /health` devuelve 503 con el sobre genérico `SERVICE_UNAVAILABLE` sin detalles ni fugas; el loader espía tiene cero llamadas. Además prueba que un `embeddingsProvider` inyectado es exactamente el objeto resuelto para el token `EMBEDDINGS_PROVIDER` y que un `localModelLoader` inyectado llega al `LocalEmbeddingsProvider` resuelto (solo se llama al primer `embedQuery`), para que la prueba de pereza no sea vacua y sin tocar la caché real.
- `apps/api/test/db/health.db.spec.ts`: se agrega un caso con base real, `APP_ENV=local`, `LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=local` y loader espía que falla si se invoca; `GET /health` responde 200 `{db:"ok",pgvector:true}` y `GET /api/status` responde 200 con las flags por defecto, con cero llamadas al loader. Los tests previos de salud quedan intactos.

## Reconciliación E5/Granite y contradicciones

- **Reconciliación E5:** el ticket 05 y partes viejas de `spec.md` (historias 16 y 38, decisiones de implementación y notas del spike) mencionan prefijos E5 `query:`/`passage:` y el modelo histórico `Xenova/multilingual-e5-small`. La opción B aprobada, `.scratch/nucleo-rag/architecture.md` y `docs/adr/0003-openrouter-ia-y-secretos.md` fijan `ibm-granite/granite-embedding-97m-multilingual-r2` sin prefijos (pooling CLS, texto crudo). Este ticket no agrega prefijos E5 ni cambia modelo, dimensión 384, umbrales ni contratos; el test de no-prefijos vigente verifica el comportamiento de Granite y pasa. El texto viejo del checkbox del ticket se conserva marcado y se aclara en su evidencia.
- **Contradicción de nombres:** `spec.md` usa `FakeEmbeddingProvider` (singular) en una sección, mientras `architecture.md` fija `FakeEmbeddingsProvider`. Se implementó `FakeEmbeddingsProvider` según arquitectura y se reporta la discrepancia sin editar la spec fuera del alcance de este ticket.
- No se encontraron otras contradicciones nuevas entre ticket, arquitectura y código más allá de las menciones históricas de `spec.md` ya señaladas (modelo E5/prefijos y nombre singular del fake), que quedan para la reconciliación documental de su ticket correspondiente.

## Verificación

- Checks canónicos en verde: `npm test` (API 131 tests en 16 archivos y web 2 tests), `npm run test:db` (17 tests en 2 archivos), `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build`.
- `apps/api/.cache/embeddings` estuvo ausente antes y después de `npm test`; las pruebas herméticas no leyeron ni descargaron el modelo. `npm run build` no descargó el modelo.
- La evidencia de base se corrió sobre una base fresca local/descartable `brief_a_tickets_ticket05_sub` en PostgreSQL 18.7 + pgvector 0.8.1 (`127.0.0.1:55432`, binarios en `/tmp/pgroot`), con `DATABASE_URL`/`DIRECT_URL` exportadas; se aplicaron las 2 migraciones, se verificó `vector(384)` y el datasource, y la base se eliminó al final (consulta de `pg_database` devolvió 0). No se inspeccionaron ni imprimieron `.env*` ni secretos.
- Archivos de código y tests tocados: `apps/api/src/embeddings/fake-embeddings.provider.ts`, `apps/api/src/embeddings/create-embeddings-provider.ts`, `apps/api/src/embeddings/embeddings.provider.ts`, `apps/api/src/embeddings/index.ts`, `apps/api/src/app.module.ts`, `apps/api/src/app.ts`, `apps/api/test/unit/fake-embeddings.spec.ts`, `apps/api/test/unit/create-embeddings-provider.spec.ts`, `apps/api/test/unit/local-embeddings.spec.ts`, `apps/api/test/unit/local-model-runtime-factory.spec.ts`, `apps/api/test/http/local-embeddings-lazy.http.spec.ts` y `apps/api/test/db/health.db.spec.ts`.

Salida real de los checks canónicos y de base: [ticket-05-checks.txt](ticket-05-checks.txt).
