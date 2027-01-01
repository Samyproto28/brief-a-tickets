# Ticket 11 — revisión de integración real, test DB y defaults de `evals:real`

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `4e4cd1f`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: cableado por defecto de `evals:real` con la superficie pública `@brief-a-tickets/api/eval`, scripts `real`/`test:db`/`evals:real`, configuración `vitest.db.config.ts`, test de integración de CLI con fakes y test PostgreSQL/pgvector con proveedores falsos. Ticket 12 (`.github/workflows/evals-real.yml` y su test estático) queda fuera y no se creó. No se corrió `evals:real` real, ni fetch/bench del modelo, ni proveedores/DB reales, ni se escribieron informes en `evals/reports/`. No se tocaron `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto, contratos ni tickets.

## Archivos creados/modificados

- `evals/src/cli/real.ts`: `runRealCli`, `RealCliOptions`, `RealCliResult`, `main` e `isMainModule` con patrón de `check.ts`/`holdout-manifest.ts`.
- `evals/test/integration/real-cli.spec.ts` (6 tests): cableado de defaults y overrides con fakes, defaults de `GENERATION_DEFAULTS`, orden de preflight, errores de entorno exclusivos, preflight de modelo local faltante/corrupto, sanitización de errores y scripts/config estática.
- `evals/test/db/real-runner.db.spec.ts` (3 tests): integración PostgreSQL/pgvector con `createEvaluationRepository` real, embeddings falsos con registro y LLM falso con registro; reingesta con dos chunk sizes, reemplazo/re-embedding, topK, cierre ante error y preflight local faltante/corrupto.
- `evals/vitest.db.config.ts`: `environment: node`, `setupFiles: ["./test/helpers/block-outbound-network.mjs"]`, `include: ["test/db/**/*.spec.ts"]`, `fileParallelism: false`, `testTimeout`/`hookTimeout` 30 s.
- `evals/package.json`: scripts `real: "node dist/cli/real.js"` y `test:db` (Prisma generate con schema de API + Vitest con `vitest.db.config.ts`); devDependency `@prisma/client` para consultas directas de verificación en el test DB.
- `evals/tsconfig.json`: incluye `vitest.db.config.ts` en el typecheck.
- `package.json` raíz: script `evals:real: "npm run real -w @brief-a-tickets/evals --"`; `test:db` suma el `test:db` de `evals` y construye `apps/api` antes para que el entry público `@brief-a-tickets/api/eval` (`dist/eval.js`) exista en un checkout limpio de CI (`db-tests` no corre `npm run build`).
- `knip.json`: `src/cli/real.ts` como entry del workspace `evals`.
- `package-lock.json`: el bloque del workspace `evals` se creó en el ticket 02; el ticket 11 agrega una sola línea, la declaración `@prisma/client` en `devDependencies` de `evals` (misma versión `^6.19.3` ya resuelta por `apps/api`; no se agregó ningún módulo nuevo al árbol).
- `verification/evidence/evals/ticket-11-checks.txt`: salidas reales de todos los checks.

## Cableado del CLI (`runRealCli`)

Orden: `parseRealArgs(argv, GENERATION_DEFAULTS)` → `readRealEvalEnv({ model: args.model, env })` → `runRealEval` con:

- `repositoryHandleFactory: (databaseUrl) => createEvaluationRepository(databaseUrl)`; recibe solo `env.databaseUrl` derivado de `EVAL_DATABASE_URL`, nunca `DATABASE_URL` ni `DIRECT_URL`.
- `localModelVerifier: async () => { await verifyLocalModelCache(); }`, sin descarga; el runner lo ejecuta después de cargar dataset y antes de crear repositorio, embeddings o LLM.
- `embeddingsFactory: () => new LocalEmbeddingsProvider(new LazyLocalModelLoader(createTransformersRuntimeFactory()), { timeoutMs: GENERATION_DEFAULTS.embeddingsTimeoutMs })`.
- `llmProviderFactory: (options) => new OpenRouterLlmProvider(options)`; el runner ya lo envuelve en `BudgetedLlmProvider({ maxHttpAttempts: 2 })` y le pasa `apiKey`, `model`, `timeoutMs: GENERATION_DEFAULTS.llmTimeoutMs`, `maxOutputTokens: GENERATION_DEFAULTS.maxOutputTokens`.
- `clock: createSystemClock()`, `repoRoot: repoRootPath()`.
- Overrides opcionales para tests: `argv`, `env`, `clock`, `stdout`, `stderr`, las cuatro factories/verifier y `repoRoot`/`reportsDir`/`corpusSourceDir`/`holdoutManifestPath`.
- `main` fija `process.exitCode` al `exitCode` devuelto; solo `passed` devuelve 0. Errores de args/env usan línea estática `evals:real error [<code>]: <mensaje estático>`; los `RealRuntimeError` ya escriben su línea estática dentro de `runRealEval` y el CLI no la duplica. Los errores inesperados usan `unexpected_failure`; nunca se imprimen claves, URLs, bodies ni prompts. El CLI no lee `.env` automáticamente: solo `process.env` o el `env` inyectado.

## Scripts y configuración DB

- `evals/package.json`:
  - `real`: `node dist/cli/real.js`.
  - `test:db`: `node ../scripts/prisma.mjs generate --schema ../apps/api/prisma/schema.prisma && node --env-file-if-exists=../.env ../node_modules/vitest/vitest.mjs run --config vitest.db.config.ts` (análogo a API; rutas relativas correctas desde `evals/`).
- `package.json` raíz:
  - `evals:real`: `npm run real -w @brief-a-tickets/evals --`; verificación de forwarding con `--set dev --max-budget-usd 1.00` y entorno sin variables de evaluación: el CLI imprime `[database_url_missing]` y sale 1 antes de tocar dependencias, lo que prueba que los argumentos llegan al CLI sin ejecutar una corrida real.
  - `test:db`: `npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api && npm run test:db -w @brief-a-tickets/api && npm run test:db -w @brief-a-tickets/evals`. Este ticket es el único que suma `evals` a `test:db`.
- `vitest.db.config.ts` usa el preload de bloqueo de red con loopback permitido para PostgreSQL local; los tests DB no usan red externa.

## Test de integración de CLI (hermético)

`evals/test/integration/real-cli.spec.ts` (6 tests, todos en `npm test`):

1. Defaults con flags opcionales omitidos: con `--set holdout --holdout <fixture> --max-budget-usd 1.00`, el reporte y las llamadas usan `GENERATION_DEFAULTS` (`chunkSize=500`, overlap derivado `75`, `topK=5`, modelo default), repositorio recibe solo `EVAL_DATABASE_URL` aunque `DATABASE_URL`/`DIRECT_URL`/`OPENROUTER_API_KEY_DEMO` tengan valores señuelo, LLM recibe `apiKey`/modelo/`llmTimeoutMs`/`maxOutputTokens` esperados y el orden es `verifier → repo → embeddings → llm`.
2. Éxito con holdout de fixture, corpus de fixture y reloj fijo (`--chunk-size 300 --top-k 20 --model test/fixture-model:free`): exit 0, umbrales verdes, informes JSON+Markdown solo en el directorio temporal; no se crean archivos en `evals/reports/` ni se toca `.sealed/`.
3. Errores exclusivos de entorno/args antes de cualquier dependencia: `database_url_missing` (con `DATABASE_URL`/`DIRECT_URL` presentes), `database_url_invalid`, `api_key_missing`, `pricing_missing` y `unknown_flag`; spies de repo/embeddings/LLM/verifier en 0, stdout vacío, stderr solo código estático, sin filtrar valores señuelo.
4. Artefacto local ausente o corrupto: `verifyLocalModelCache` real sobre directorio temporal inexistente y sobre `1_Pooling/config.json` con tamaño correcto y hash inválido; `local_model_preflight_failed`, cero llamadas a repo/embeddings/LLM, cero `fetch`, sin informes escritos; `evals/reports` y `.sealed` intactos.
5. Fallo de runtime inyectado: error del repositorio se convierte en `[repository_initialization_failed]` una sola vez, sin sentinelas ni secretos.
6. Estático: scripts `real`, `test:db`, `evals:real`, `test:db` raíz con API+evals y entry `src/cli/real.ts` en `knip.json`.

El preload de red hermético de `evals/vitest.config.ts` sigue activo; no hay red, DB ni modelo local en estos tests.

## Test DB PostgreSQL/pgvector

`evals/test/db/real-runner.db.spec.ts` (3 tests, configuración `vitest.db.config.ts`):

- URL de test: `process.env.EVAL_DATABASE_URL ?? process.env.DATABASE_URL` (solo harness; el runner recibe `EVAL_DATABASE_URL` en su env). Si faltan ambas lanza error claro. Se limpia `DocumentChunk` antes/después de cada test y en `afterAll`; se cierran el handle de limpieza y el cliente de consulta; `fileParallelism: false`. No se toca otra tabla.
- **Fixture y corpus:** se copian los 3 documentos de `evals/fixtures/corpus/` a un directorio temporal y se agrega `fixture-largo.md` sintético. Motivo: las secciones de los 3 documentos de fixture tienen todas <300 caracteres, por lo que `chunkDocument` a 300/45 y 500/75 produce exactamente los mismos 11 chunks; sin el documento largo no se podría probar reemplazo/re-embedding por cambio de chunk. Con el documento largo, el corpus temporal tiene 4 documentos: **300/45 → 22 chunks** (`fixture-largo.md` 11, `flujos.md` 3, `reglas.md` 4, `schema.prisma` 4) y **500/75 → 18 chunks** (`fixture-largo.md` 7, los otros 3/4/4). Se usa el holdout de fixture y su manifiesto de fixture; no se usa `.sealed/`.
- **Test 1 (reingesta 300 vs 500, reemplazo, re-embedding, topK):**
  - Corre `runRealEval` con `chunkSize=300`, `topK=3`, `overlap=45`; luego con `chunkSize=500`, `topK=7`, `overlap=75`, ambos sobre el mismo corpus temporal.
  - Verifica contra la DB real: filas de `DocumentChunk` exactamente iguales al conjunto esperado de `loadCorpus` + `chunkDocument` real (conteo 22 y luego 18; `chunkId`, `source`, `heading`, `content`, `contentHash`); `vector_dims(embedding) = 384` en todas las filas; IDs exclusivos de 300 ausentes tras 500; sin duplicados.
  - Verifica embeddings: el wrapper de `FakeEmbeddingsProvider` registra los lotes de `embedDocuments` y la lista concatenada es exactamente el contenido de los chunks esperados de cada corrida (re-embedding real en ambas ingestas); para un chunk de `fixture-largo.md`, la distancia coseno en pgvector contra el vector de `FakeEmbeddingsProvider` del contenido nuevo es `< 1e-5` (también en 300).
  - Verifica retrieval/topK con el LLM falso que registra requests: 6 requests por corrida (3 holdout + 3 inyección); en la corrida 300 **todos** los requests traen `retrieval.chunks.length === 3`; en la 500 **todos** traen `retrieval.chunks.length === 7` (el corpus tiene 18 chunks, así que alcanza para 7).
  - Verifica reportes en directorios temporales: config con `chunkSize` 300/500, `chunkOverlap` 45/75, `topK` 3/7; `complete=true`, `stopReason=null`; `reportPaths` escritos solo en el directorio temporal; sin fugas de URL/clave; `evals/reports`, `.sealed` y caché local por defecto intactos. El harness recibe solo `EVAL_DATABASE_URL`; `trackingRepo.receivedUrls` contiene la URL de evaluación; cierre del handle 1 y 2 veces.
- **Test 2 (cierre ante error):** con embeddings falsos que fallan en `embedDocuments`, el runner abre el handle real, falla con `corpus_ingest_failed` saneado (sin sentinela), cierra el handle exactamente 1 vez, no llama al LLM (`requests` 0), no escribe reportes y deja `DocumentChunk` vacío.
- **Test 3 (preflight local faltante/corrupto):** siembra una fila real en `DocumentChunk` y verifica que con `verifyLocalModelCache` real sobre caché temporal faltante o con `1_Pooling/config.json` corrupto (313 bytes, hash inválido) el runner falla con `local_model_preflight_failed` antes de llamar a repo/embeddings/LLM, con `fetch` en 0, sin reportes y con la fila sembrada intacta; `evals/reports`, `.sealed` y la caché local por defecto siguen intactos.
- Al terminar, la base local queda con `DocumentChunk` count `0` (verificado con consulta Prisma posterior; la limpieza se ejecuta en `afterEach`/`afterAll`).

## Decisiones y desviaciones

- **Corpus temporal extendido en el test DB:** el corpus de fixture tiene todas sus secciones <300 caracteres, así que 300/45 y 500/75 dan el mismo conjunto de chunks. Para cumplir la verificación real de reemplazo/re-embedding se copian los documentos de fixture a un directorio temporal y se agrega un documento sintético largo; el holdout y su manifiesto siguen siendo los de fixture. Los 3 documentos originales conservan sus 3/4/4 chunks esperados; el documento extra ocupa 11 vs 7 chunks.
- **`@prisma/client` como devDependency de `evals`:** el test DB necesita consultar `DocumentChunk` directamente para verificar `contentHash`, dimensión del vector y ausencia de IDs viejos (los puertos `ChunkRepository` no exponen `contentHash` ni el vector). Se declara la misma versión ya resuelta en el workspace (`^6.19.3`) para satisfacer `knip` y `dependency-cruiser` (sin imports profundos ni dependencia nueva en el árbol); el bloque del workspace `evals` en `package-lock.json` se creó en el ticket 02 y el cambio del ticket 11 en ese archivo es una sola línea (`@prisma/client` devDependency). Alternativa evaluada: importar Prisma por `createRequire` desde `apps/api` o acceder a campos privados del repositorio; se descartó por frágil y por eludir los controles de dependencias.
- **`test:db` raíz construye `apps/api` antes de los tests DB:** en `db-tests` de CI no hay paso `npm run build` previo; el test DB de `evals` importa `@brief-a-tickets/api/eval`, cuyo export apunta a `dist/eval.js`. Sin construir API, un checkout limpio de CI fallaría al resolver el módulo. El costo es una compilación de API adicional en `test:db`.
- **`evals/package.json` `test:db`:** corre Prisma generate con `--schema ../apps/api/prisma/schema.prisma` desde `evals/` y usa `--env-file-if-exists=../.env` igual que API para desarrollo local; no modifica `.env*`. En los checks locales se exportaron `DATABASE_URL`, `DIRECT_URL` y `EVAL_DATABASE_URL` en el shell; el proceso de test recibe esas variables y la base quedó vacía.
- **Errores del CLI:** `runRealEval` ya escribe la línea estática de `RealRuntimeError` en el `stderr` inyectado y relanza; `runRealCli` evita duplicarla y solo agrega `unexpected_failure` para errores no tipados. Esto conserva una sola línea saneada por fallo y el exit code 1.
- **`evals:real` forwarding:** se ejecutó solo el camino seguro con el entorno de evaluación ausente (`database_url_missing`) después del build; no se corrió ninguna corrida real ni se usó `.env`. El comando raíz reenvía los args y el CLI los parsea antes de fallar cerrado en la lectura de entorno.

## Verificación real (resumen; salidas completas en `ticket-11-checks.txt`)

- `npm run db:deploy && npm run test:db` (env local PostgreSQL 18.7/pgvector 0.8.1 en `127.0.0.1:55432`, base `brief_a_tickets_evals`): `No pending migrations to apply.`; API 8 archivos/130 tests; evals DB 1 archivo/3 tests; exit 0.
- `npm test`: contracts OK; API 30 archivos/292 tests, web 1 archivo/2 tests, evals **33 archivos/297 tests** (baseline evals 32/291 + 6 nuevos de CLI); exit 0.
- `npm run typecheck`: exit 0.
- `npm run lint`: ESLint + Prettier OK; exit 0.
- `npm run boundaries`: sin violaciones (223 módulos, 849 dependencias); exit 0.
- `npm run deadcode`: sin hallazgos; solo 2 hints preexistentes de configuración (`.agents/**`, `.prisma`); exit 0.
- `npm run build`: contracts → api → evals → web OK; exit 0.
- `npm run evals:check`: dev/holdout `passed`, golden `match`, negativos `8/8`; exit 0.
- `npm run evals:real -- --set dev --max-budget-usd 1.00` con entorno de evaluación sin variables: llega a `node dist/cli/real.js --set dev --max-budget-usd 1.00`, falla cerrado en `EVAL_DATABASE_URL` (`[database_url_missing]`), exit 1; sin dependencias ni red.

## Verificación del lead (2026-12-31)

- Revisados `cli/real.ts`, `vitest.db.config.ts`, test DB, test CLI y cambios de scripts/lockfile: defaults reales cableados desde la superficie pública de la API (`createEvaluationRepository`, `verifyLocalModelCache`, `LocalEmbeddingsProvider` + `LazyLocalModelLoader` + `createTransformersRuntimeFactory`, `OpenRouterLlmProvider`), `EVAL_DATABASE_URL` exclusivo, preflight de modelo local antes de DB/proveedor, ingesta con chunk/overlap efectivos, retrieval con `topK`, y cierre del handle en `finally`.
- Re-ejecutados por el lead en el árbol final: `npm test` (API 30/292, web 1/2, evals 33/297; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (223 módulos / 849 dependencias, 0 violaciones), `npm run deadcode`, `npm run build` y `npm run evals:check` (exit 0; dev/holdout passed, golden match, negative 8/8), todos verdes.
- Re-ejecutados `npm run db:deploy` y `npm run test:db` contra PostgreSQL 18.7 + pgvector 0.8.1 local (base `brief_a_tickets_evals`): `db:deploy` exit 0 (`No pending migrations to apply.`), `test:db` exit 0 con API 8 archivos / 130 tests y evals DB 1 archivo / 3 tests; `DocumentChunk` count final `0`; `apps/api/.cache/embeddings`, `evals/reports/` y `.sealed/` ausentes.
- Se acepta la declaración `@prisma/client` como devDependency de `evals` (misma versión `^6.19.3` ya presentes en el lockfile; usado solo por el test DB para verificar `contentHash`, dimensión y reemplazo; el bloque del workspace `evals` en `package-lock.json` se creó en el ticket 02 y el ticket 11 agrega solo la línea de `@prisma/client`) y el build de API añadido a `test:db` raíz para checkouts limpios de CI. Ticket 11 marcado `Status: done`; sin `.env*`, `.audit/`, `.gitleaks*`, `.sealed/`, umbrales/flags/migraciones/producto ni ticket 12. **Actualización ronda de fixes de revisión independiente previa (antes de `@code-review`; 2026-12-31):** se corrige la redacción del lockfile (el bloque del workspace `evals` es del ticket 02; el ticket 11 solo agrega una línea) y el resumen de `evals:real` ahora incluye métricas solicitadas; fixes commiteados en `1f08327`, seguimiento en `5da8fdf` y verificación final del lead en `692f755`; detalle en `verification/evidence/evals/code-review-fixes.md` y `pre-push-verification.md`.

**Nota de ronda `@code-review` (2026-12-31):** `@code-review` se ejecutó luego desde `evals-start` (`9de1e9f`) el 31-dic-2026 y devolvió hallazgos; todos los blockers/standards se resolvieron en `03c09a3`, `dd0ee1a`, `0110271` y `69b9294` más el commit de evidencia encima de `69b9294` (22 commits adelante de `origin/slice/evals`, sin push ni merge). Evidencia final en `verification/evidence/evals/code-review-blockers-checks.txt` (evals 36/337 + DB 1/3 = 37/340; golden sin cambios); no se reclama re-ejecución limpia separada; G3 y `evals` siguen abiertos.
