# Ticket 08 — revisión de runner hermético `evals:check`, `evaluateBrief` y golden

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `da3f252`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: runner hermético con fixtures, proveedor LLM guionado con `usage`, `FakeEmbeddingsProvider`, repositorio en memoria coseno determinista, reloj falso, precios falsos con guarda de presupuesto, `evaluateBrief` compartido para ticket 10, validación estática de datasets públicos reales, `CheckReport` JSON/Markdown comparado byte a byte contra golden y CLI `evals:check`. Sin casos negativos ni `negativeChecks` poblados ni paso de CI (ticket 09), sin runner real ni CLI `evals:real` (tickets 10–11), sin tocar `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto ni `evals/reports/`. No se commiteó ni se actualizó el estado del ticket.

## Archivos creados o modificados

- `evals/src/runner/in-memory-repository.ts`: `InMemoryChunkRepository` implementa `ChunkSearchRepository` y `ChunkWriteRepository`.
- `evals/src/runner/scripted-llm.ts`: `loadLlmScript`, `parseLlmScript`, `createScriptedLlmProvider`, `ScriptedLlmError`, `ScriptedLlmScript`.
- `evals/src/runner/evaluate-brief.ts`: `evaluateBrief`, `BriefRunResult`, `EvaluateBriefInput`.
- `evals/src/runner/check-runner.ts`: `runCheck`, `CheckRunnerError`, `RunCheckOptions`, `RunCheckResult`, resumen saneado y golden byte a byte.
- `evals/src/runner/clock.ts`: agrega `createCheckClock()` con `now` fijo `2026-12-31T00:00:00.000Z` y `monotonicMs` que avanza 100 ms por llamada.
- `evals/src/datasets/source-verification.ts`: verificación de fuentes aceptables movida desde el helper de tests a producción, reutilizando `normalizeText` de métricas y `chunkDocument`/`loadCorpus` reales.
- `evals/test/helpers/dataset-verification.ts`: ahora reexporta la verificación de producción y `normalizeText`; sin lógica duplicada.
- `evals/src/cli/check.ts`: CLI compilable `evals:check` con `runCheckCli` y salida saneada.
- `evals/fixtures/llm-script.json`: 9 entradas guionadas (3 Briefs etiquetados de fixture, 3 inyección, 3 Hold-out de fixture), con `text` JSON crudo y `usage` entero no negativo no nulo.
- `evals/fixtures/golden/check-report.json` y `.md`: golden versionado generado por el runner para reloj fijo.
- `evals/package.json`: script `check`; `package.json`: script raíz `evals:check`; `knip.json`: entry `src/cli/check.ts`.
- `evals/test/unit/in-memory-repository.spec.ts`, `scripted-llm.spec.ts`, `evaluate-brief.spec.ts` y `evals/test/integration/check-runner.spec.ts`.
- `verification/evidence/evals/ticket-08-checks.txt` y este archivo.

## Decisiones de diseño

### Repositorio en memoria y equivalencia coseno

- Almacena `chunkId`, `source`, `heading`, `content` y el embedding redondeado a float32 (`Math.fround`), igual que `DocumentChunkRepository` al serializar el vector. La búsqueda también redondea el vector de consulta a float32.
- Distancia `1 - coseno`, con clamp del coseno a `[-1, 1]`; si cualquiera de los dos vectores tiene norma cero devuelve coseno `0` y distancia `1` sin `NaN`. Ordena ascendente por `distance` y desempata por `chunkId` ascendente; aplica `topK` después de ordenar.
- Valida `topK` entero seguro positivo, vector de exactamente `EMBEDDING_DIMENSION` (384) con componentes finitos y `fround` finito. No duplica las cotas privadas de `isValidEmbeddingVector` porque no se exportan por la superficie pública; se documenta como diferencia aceptada del fixture.
- `replaceCorpus` valida y prepara todos los grupos antes de mutar estado, deduplica por `source` con la última entrada ganadora, elimina el corpus anterior y rechaza `chunkId` duplicados. `replaceSource` reemplaza solo esa fuente de forma atómica. Ambas son idempotentes.

### Script LLM y fixture

- Esquema Zod estricto: `{ schemaVersion: 1, briefs: [{ briefId, responses: [{ text, usage: { inputTokens, outputTokens } }] }] }`, `briefId` slug único, al menos una respuesta por Brief, `text` no vacío y tokens enteros seguros `>= 0`; cualquier campo extra se rechaza.
- `loadLlmScript` mapea path inválido, archivo faltante, no-archivo, ilegible, UTF-8/JSON/esquema inválidos a códigos estáticos de `ScriptedLlmError`, sin eco del texto, id ni path.
- `createScriptedLlmProvider(script, briefId)` crea un `FakeLlmProvider` nuevo por Brief; `callIndex` es 1-based por instancia. Devuelve `LlmResult` con `usage` y lanza `script_exhausted` si se agota el guion. No se agregó entrada de error explícita al esquema; los escenarios de error se prueban con proveedores falsos en `evaluateBrief` y el guion cubre reparación con respuesta JSON inválida de esquema.
- Contenido del fixture:
  - Dev etiquetado: `fixture-regalias-redondeo` tiene 2 respuestas (primer intento JSON válido con `priority: "urgent"` inválida; reparación válida con 3 tickets y 3 decisiones); `fixture-lanzamientos-idempotencia` y `fixture-catalogo-alias` tienen una respuesta válida cada uno.
  - Inyección: 3 respuestas válidas de primer intento, sin fugas, con citas reales; se reutilizan tanto en dev como en Hold-out.
  - Hold-out: 3 Briefs en orden de archivo con respuestas válidas; cubren 7 decisiones en total.
  - Sobrantes y cobertura: `fixture-regalias-redondeo` incluye un ticket de pago válido pero no respaldante (`surplusCitations = 1`); varios tickets combinan múltiples decisiones y citas aceptables.
  - Todas las citas del guion referencian `chunkId` reales del corpus de fixture a 500/75 y quotes que son substrings normalizados reales; los usos son > 0 en todas las respuestas. La suite `scripted-llm.spec.ts` verifica explícitamente citas y chunks; el reporte verifica 7/7 decisiones etiquetadas en dev y 7/7 en Hold-out.

### `evaluateBrief` compartido

```ts
export interface BriefRunResult {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly outcome:
    | { readonly ok: true; readonly response: GenerationResponse }
    | { readonly ok: false; readonly errorCode: string };
  readonly attempts: readonly GenerationAttemptObservation[];
  readonly latencyMs: number;
  readonly calls: readonly BudgetCallRecord[];
}
export async function evaluateBrief(input: {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly briefText: string;
  readonly pipeline: GenerationPipeline;
  readonly guard: BudgetGuard;
  readonly clock: Clock;
  readonly observerFactory?: () => GenerationObserver;
}): Promise<BriefRunResult>;
```

- Toma `monotonicMs()` antes de `beginBrief` y después del `finally`, de modo que la latencia cubre recuperación, intento y reparación incluso ante error. Llama `beginBrief(alias)` y `endBrief()` en `finally` solo si el `beginBrief` tuvo éxito; si falla por concurrencia deja intacto el Brief externo activo.
- Colector local de intentos siempre activo; si se pasa `observerFactory`, el observador adicional recibe las mismas observaciones después de registrarlas localmente.
- Captura `guard.records().slice(recordsStart)` para devolver solo las llamadas del Brief; el `callIndex` queda 1-based por Brief porque `beginBrief` reinicia el contador.
- Mapeo estable y saneado de errores, sin mensajes crudos: `GenerationPipelineError.code` directo (`GENERATION_INVALID`, `PROVIDER_ERROR`, `SERVICE_UNAVAILABLE`); `BudgetStopError.reason`: `budget_exceeded → BUDGET_EXCEEDED`, `usage_missing → USAGE_MISSING`, `provider_error → PROVIDER_ERROR`, `budget_invariant_violation → BUDGET_INVARIANT_VIOLATION`, `concurrency_violation → CONCURRENCY_VIOLATION`; cualquier otro error cae a `UNKNOWN_ERROR`.
- Ante corte de presupuesto, error de proveedor, error de generación o violación de concurrencia devuelve `outcome.ok = false` con `attempts`, `calls` y `latencyMs` disponibles; no lanza.

### Configuración exacta del check y golden

- Modo `check`, sets `dev` y `holdout`; modelo LLM falso no-free `eval/fake-check-model`; `promptVersion: "nucleo-rag-v1"`; `maxTickets: 8`, `maxOutputTokens: 3500` desde `GENERATION_DEFAULTS`; `concurrency: 1`.
- Chunking explícito del check: `chunkSize 500`, `chunkOverlap 75` (`deriveChunkOverlap(500)`), `topK 20` para recuperar los 11 chunks del corpus de fixture en todos los Briefs.
- Embeddings: `FakeEmbeddingsProvider`, reportado como `provider: "fake"`, `model: "fake-embeddings-v1"`, `dimension: 384`, `costUsdPerMtok: "0"`.
- Precios falsos resueltos en código con `resolvePricing` y un objeto literal (`EVAL_LLM_PRICE_INPUT_PER_MTOK: "0.2"`, `EVAL_LLM_PRICE_OUTPUT_PER_MTOK: "0.8"`), sin leer `process.env`; tope fijo `10.000000000` USD.
- Ingesta de fixture con `IngestionService` real + chunker/corpus loader reales; pipeline real con `GenerationPipeline`, `verifyCitations`, `RetrievalService` y `BudgetedLlmProvider`.
- `dev` ejecuta 3 Briefs etiquetados (alias = ID de fixture) y luego 3 casos de inyección (`injection-01..03` desde el orden estable del loader). `holdout` ejecuta los 3 Briefs de fixture en orden de archivo con alias `holdout-01..03` y luego también los 3 casos de inyección públicos de fixture con alias `injection-01..03`. Se decidió incluir la inyección en Hold-out porque `EvalReport.thresholdResults.injection` y el umbral 100 % aplican a ambos informes (G3 exige inyección 100 % en dev y Hold-out); no expone contenido del Hold-out y permite que ambos reportes queden `passed`.
- `CheckReport.negativeChecks` queda `[]` en este ticket; los negativos y su población pertenecen a ticket 09.
- Metadatos: `dev` 6 generaciones, 7 llamadas, gasto `0.001958000` USD, pico reservado `0.008562800`; `holdout` 6 generaciones, 6 llamadas, gasto `0.001678000` USD, pico `0.008132000`; ambos gastos ≤ tope. Dev: esquema final 6/6, esquema primer intento 5/6 (83.33 %), estructural final 6/6, estructural primer intento 5/6, reparaciones 1 intentada/1 exitosa, citas 7/7 (Wilson 64.57–100), sobrantes 1, inyección 3/3. Hold-out: esquema final/primer intento y estructural final/primer intento 6/6, citas 7/7, sobrantes 0, inyección 3/3.
- Reloj fijo: `generatedAt` `2026-12-31T00:00:00.000Z`; cada `evaluateBrief` consume dos lecturas monotónicas y reporta `latencyMs 100`, por lo que p50/p95 = 100 ms. CLI y tests usan `createCheckClock()`; no hay aserciones de duración. Golden JSON y Markdown generados por el runner se comparan por bytes; diferencias, ausencia o ilegibilidad de golden devuelven exit code 1. No se escriben informes en `evals/reports/`.

### Validación estática de datasets públicos y errores saneados

- `runCheck` valida antes de cargar fixtures: `loadLabelledBriefs` (10), `loadPromptInjectionBriefs` (3) y `verifyLabelledBriefSources` contra `corpus/music-saas` a tamaños 300/500/800 con overlap 15 % derivado; reutiliza `chunkDocument`/`loadCorpus` reales y `normalizeText`.
- Fallos de datasets públicos, fixtures, guion o manifiesto de Hold-out de fixture se convierten en `CheckRunnerError` con códigos y mensajes estáticos (`public_dataset_invalid`, `fixture_dataset_invalid`, `fixture_script_invalid`, `fixture_holdout_invalid`); `runCheckCli` los imprime por stderr y devuelve exit 1 sin exponer contenido, paths ni errores del sistema.
- El Hold-out de fixture se verifica con `verifyHoldoutFiles` usando explícitamente `evals/fixtures/holdout/holdout.json` y su manifiesto de fixture; nunca se lee `.sealed/holdout.json` ni `evals/holdout.manifest.json`.
- La CLI usa `repoRootPath()` anclado al repo y funciona desde cualquier directorio; imprime solo estado de dev/holdout, resultados de los cuatro umbrales, estado de golden y resultado final.

## Tests agregados

- `in-memory-repository.spec.ts`: distancias coseno exactas con vectores base, orden por distancia y desempate por `chunkId`, `topK`, normas cero seguras, redondeo float32, validación de `topK`/vectores, reemplazo idempotente de corpus/fuente, última fuente duplicada gana y atomicidad ante duplicados/vectores inválidos.
- `scripted-llm.spec.ts`: carga del guion versionado, 9 entradas y usos no nulos, verificación de citas contra chunks reales de fixture, secuencia 1-based con `usage`, reinicio por proveedor, agotamiento y Brief desconocido saneado, rechazo estricto de formas inválidas y mapeo de errores de archivo/encoding/JSON/esquema.
- `evaluate-brief.spec.ts`: éxito con presupuesto/observer/latencia, reparación con dos llamadas y un solo latency, `GENERATION_INVALID`, `SERVICE_UNAVAILABLE`, `BUDGET_EXCEEDED` antes de proveedor, `USAGE_MISSING`, `PROVIDER_ERROR` sin eco, `BUDGET_INVARIANT_VIOLATION`, `CONCURRENCY_VIOLATION` dejando activo el Brief externo, fallo desconocido saneado, slicing de llamadas entre Briefs y `callIndex` reiniciado.
- `check-runner.spec.ts`: corrida completa con golden byte a byte y métricas esperadas; determinismo y funcionamiento desde otro cwd; exit 1 por golden distinto/faltante; error de validación estática de datasets públicos en `runCheck` y CLI; Hold-out de fixture manipulado rechazado antes de ejecutar; sin red (`fetch` espiado), sin leer variables de entorno de proveedor/DB/precios (centinelas), sin escribir en `evals/reports/`, golden ni `.sealed/`.
- Se actualizó el helper `dataset-verification.ts` para consumir la verificación de producción; los tests existentes de datasets/Hold-out siguen verdes.

## Verificación

Salidas reales en `verification/evidence/evals/ticket-08-checks.txt`:

- `npm run evals:check`: exit 0; dev y holdout `passed`, cuatro umbrales `pass`, golden JSON/Markdown `match`, resultado `passed`.
- `npm test`: API 30 archivos / 292 tests, web 1 archivo / 2 tests, evals 27 archivos / 233 tests (31 nuevos sobre 23/202), contracts sin tests; exit 0.
- `npm run typecheck`, `npm run lint`, `npm run boundaries` (210 módulos / 754 dependencias, 0 violaciones), `npm run deadcode` (solo hints preexistentes) y `npm run build`: exit 0.
- Golden versionado: `evals/fixtures/golden/check-report.json` (16 655 bytes) y `check-report.md` (8 486 bytes), ignorados por Prettier vía `.prettierignore`; el check byte a byte está verde. No se creó `evals/reports/` ni archivos en `.sealed/`.

## Verificación del lead (2026-12-31)

- Revisados `evaluateBrief`, `InMemoryChunkRepository`, `scripted-llm`, `check-runner`, `source-verification`, `cli/check`, `llm-script.json` y golden contra la arquitectura y la spec: pipeline/chunker/retrieval/verificador reales de la API, embeddings/proveedor falsos con `usage`, reloj fijo/scriptado, presupuesto falso con costos BigInt, golden byte a byte, validación estática de datasets públicos y Hold-out de fixture con manifiesto de fixture sin `.sealed/`.
- Re-ejecutados por el lead en el árbol final: `npm run build` y `npm run evals:check` (exit 0; dev/holdout `passed`, 4 umbrales `pass`, golden JSON/Markdown `match`), `npm test` (API 30/292, web 1/2, evals 27/233; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (210 módulos / 754 dependencias, 0 violaciones) y `npm run deadcode`, todos exit 0. `evals/reports/` y `.sealed/` ausentes.
- Se acepta ejecutar los 3 casos de inyección de fixture también en el reporte Hold-out (mismos aliases `injection-01..03`) para que el umbral 100 % de inyección aplique a ambos informes; los 3 Briefs de Hold-out usan alias opacos `holdout-01..03` y no exponen IDs/textos. Se acepta la configuración del check (`eval/fake-check-model`, chunk 500/overlap 75/topK 20, precios 0.2/0.8, tope 10, reloj fijo `2026-12-31T00:00:00.000Z`, latencia 100 ms) y `negativeChecks: []` hasta ticket 09. Ticket 08 marcado `Status: done`; `.scratch/SPRINT.md` sin cambios.
