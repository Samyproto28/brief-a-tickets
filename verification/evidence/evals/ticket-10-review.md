# Ticket 10 — revisión de CLI, entorno exclusivo, preflight y runner real inyectado

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `32584fe`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: parser estricto de `evals:real`, lectura de entorno exclusivo de evaluación, preflight en orden con dependencias inyectadas, orquestación secuencial con presupuesto, métricas, fugas, informes atómicos y tests herméticos con fakes. Sin defaults reales de repositorio/embeddings/LLM, sin CLI `real.ts`, sin script raíz `evals:real`, sin tests de DB y sin workflow `evals-real.yml` (tickets 11–12). No se tocaron `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto ni `evals/reports/`. No se commiteó ni se actualizó el estado del ticket.

## Archivos creados

- `evals/src/cli/args.ts`: `RealEvalArgs`, `RealArgsDefaults`, `RealArgsErrorCode`, `RealArgsError`, `parseRealArgs`, reexportación de `deriveChunkOverlap`.
- `evals/src/config/real-env.ts`: `RealEnvSource`, `ReadRealEvalEnvInput`, `RealEvalEnv`, `RealEnvErrorCode`, `RealEnvError`, `readRealEvalEnv`.
- `evals/src/runner/real-runner.ts`: `RealRuntimeErrorCode`, `RealRuntimeError`, `RealEvalResult`, `RealEvalDeps`, `runRealEval`.
- `evals/test/unit/cli-args.spec.ts` (10 tests), `evals/test/unit/real-env.spec.ts` (10 tests), `evals/test/integration/real-runner.fake.spec.ts` (22 tests).
- `verification/evidence/evals/ticket-10-checks.txt` y este archivo.

## Firmas exactas

```ts
// evals/src/cli/args.ts
interface RealEvalArgs {
  readonly set: "dev" | "holdout";
  readonly holdoutPath: string | undefined;
  readonly chunkSize: number;
  readonly topK: number;
  readonly model: string;
  readonly maxBudgetUsd: string;
}
interface RealArgsDefaults {
  readonly chunkSize: number;
  readonly topK: number;
  readonly model: string;
}
type RealArgsErrorCode =
  | "invalid_argv"
  | "unknown_flag"
  | "duplicate_flag"
  | "missing_flag_value"
  | "unexpected_positional"
  | "missing_required_flag"
  | "invalid_set"
  | "holdout_required"
  | "holdout_not_allowed"
  | "invalid_holdout_path"
  | "invalid_chunk_size"
  | "invalid_top_k"
  | "invalid_model"
  | "invalid_max_budget_usd";
class RealArgsError extends Error {
  readonly code: RealArgsErrorCode;
}
function parseRealArgs(argv: readonly string[], defaults: RealArgsDefaults): RealEvalArgs;
// deriveChunkOverlap reexportado desde datasets/source-verification.ts

// evals/src/config/real-env.ts
interface ReadRealEvalEnvInput {
  readonly model: string;
  readonly env: RealEnvSource;
}
interface RealEvalEnv {
  readonly databaseUrl: string;
  readonly apiKey: string;
  readonly pricing: ResolvedPricing;
}
type RealEnvErrorCode =
  | "invalid_env"
  | "database_url_missing"
  | "database_url_invalid"
  | "api_key_missing"
  | "pricing_missing"
  | "pricing_invalid";
class RealEnvError extends Error {
  readonly code: RealEnvErrorCode;
}
function readRealEvalEnv(input: ReadRealEvalEnvInput): RealEvalEnv;

// evals/src/runner/real-runner.ts
interface RealEvalDeps {
  readonly args: RealEvalArgs;
  readonly env: RealEvalEnv;
  readonly clock: Clock;
  readonly repositoryHandleFactory?: (databaseUrl: string) => EvaluationRepositoryHandle;
  readonly embeddingsFactory?: () => EmbeddingsProvider;
  readonly llmProviderFactory?: (options: OpenRouterLlmProviderOptions) => LlmProvider;
  readonly localModelVerifier?: () => Promise<void>;
  readonly repoRoot: string;
  readonly holdoutManifestPath?: string;
  readonly corpusSourceDir?: string;
  readonly reportsDir?: string;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}
interface RealEvalResult {
  readonly exitCode: 0 | 1;
  readonly status: "passed" | "failed" | "partial";
  readonly report: EvalReport;
  readonly reportPaths?: WrittenReportPaths;
}
async function runRealEval(deps: RealEvalDeps): Promise<RealEvalResult>;
```

Seams de prueba del runner: `holdoutManifestPath` (default `holdoutManifestPath()`), `corpusSourceDir` (default `defaultCorpusSourceDir()`), `reportsDir` (default `reportsDirPath()`), `stdout`, `stderr`. Las fábricas y el verificador de modelo siguen siendo opcionales en el tipo de contrato; en este ticket no se cablean defaults reales y, si falta cualquiera de las cuatro dependencias, el runner falla cerrado con `RealRuntimeError("runtime_dependency_missing")` antes de tocar base, proveedor o modelo local. El ticket 11 debe inyectar las fábricas reales y el verificador (o agregar el default permitido) desde el CLI.

## Decisiones de diseño

### CLI (`parseRealArgs`)

- Solo acepta los seis flags exactos en forma separada por espacio: `--set`, `--holdout`, `--chunk-size`, `--top-k`, `--model`, `--max-budget-usd`. Rechaza `--flag=value`, flags desconocidos, duplicados, posicionales, valores faltantes y cualquier valor que empiece con `--` como valor.
- `--set` obligatorio `dev|holdout`; `--holdout` obligatorio solo con `holdout` y rechazado con `dev`; `--max-budget-usd` obligatorio.
- `--model` exige exactamente `proveedor/modelo` con variante opcional `:variante`, segmentos no vacíos, caracteres de ID permitidos, sin espacios/controles/comodines `*`, y rechaza alias flotantes (`openrouter/auto`, `/auto`, mayúsculas incluidas). Default desde `defaults.model`.
- `--chunk-size`/`--top-k` enteros positivos seguros; defaults desde `defaults`.
- El presupuesto se parsea con `parseUsdToNanoUsd(raw, { allowZero: false })` y se guarda canónico con `formatNanoUsd` (9 decimales): `1.00` → `1.000000000`. Así `RealEvalArgs.maxBudgetUsd`, `config.maxBudgetUsd` y `BudgetGuard` comparten exactamente el mismo decimal canónico.
- `deriveChunkOverlap` queda exportado desde `args.ts` reexportando la implementación única existente (`floor(chunkSize * 15 / 100)`; 45/75/120 para 300/500/800), sin duplicar lógica.
- Todos los errores son `RealArgsError` con código finito y mensaje estático; nunca copian `argv` ni valores. Tests con centinelas cubren `message`, `stack` y `JSON.stringify`.

### Entorno real (`readRealEvalEnv`)

- Firma elegida: objeto `{ model, env }` (equivalente a `resolvePricing`, evita leer `argv` en el borde de entorno). Lee únicamente `EVAL_DATABASE_URL`, `OPENROUTER_API_KEY_EVALS` y, a través de `resolvePricing`, `EVAL_LLM_PRICE_INPUT_PER_MTOK`/`EVAL_LLM_PRICE_OUTPUT_PER_MTOK`. Un test con `Proxy` verifica exactamente esas lecturas y que no se leen `DATABASE_URL`, `DIRECT_URL`, `OPENROUTER_API_KEY_DEMO`, flags de producto ni `LLM_PRICE_*`.
- `EVAL_DATABASE_URL` obligatoria, no vacía, URL `postgres://`/`postgresql://` con hostname; sin espacios/controles; no usa fallback a `DATABASE_URL`/`DIRECT_URL` ni a `process.env` cuando se pasa `env`.
- `OPENROUTER_API_KEY_EVALS` obligatoria no vacía; se recorta (`trim`) y se devuelve recortada; nunca hay fallback a la clave demo.
- Precios: `:free` resuelve a cero sin exigir variables; no free delega en `resolvePricing`; `PricingError` se traduce a `RealEnvError("pricing_missing"|"pricing_invalid")` sin causa ni valores.
- Todos los errores son `RealEnvError` con códigos finitos y mensajes estáticos; tests verifican que URL, credenciales, claves y valores de precio inválidos no aparecen en mensaje/stack/JSON.

### Preflight y orquestación (`runRealEval`)

Orden efectivo antes de base/proveedor:

1. Validación de sanidad de `args` (set/holdout coherentes, enteros positivos, modelo no vacío, presupuesto parseable > 0 y canónico) y coincidencia `env.pricing.model === args.model` (`pricing_model_mismatch`).
2. Presencia de las cuatro dependencias inyectadas (`runtime_dependency_missing`). No hay defaults reales en ticket 10.
3. Carga de dataset: `dev` carga los 10 Briefs públicos etiquetados + 3 de inyección; `holdout` verifica archivo/manifiesto/hash/conteo/esquema/IDs únicos con `verifyHoldoutFiles` y además carga los 3 casos de inyección públicos. Cualquier fallo es `holdout_invalid` o `dataset_invalid` antes del verificador local, repo, embeddings o LLM.
4. Verificación del modelo local (`await localModelVerifier()`); cualquier error/throw se convierte en `local_model_preflight_failed` sin causa antes de tocar DB o proveedor.
5. Creación de `EvaluationRepositoryHandle`, embeddings, LLM, `BudgetGuard`, `BudgetedLlmProvider({ maxHttpAttempts: 2 })`, `IngestionService` con `{ chunkSize: args.chunkSize, chunkOverlap: deriveChunkOverlap(args.chunkSize) }`, ingesta del corpus, `RetrievalService` con `args.topK`, y `GenerationPipeline` con `GENERATION_DEFAULTS.maxTickets`/`maxOutputTokens`. Los errores de inicialización y de ingesta son estáticos (`repository_initialization_failed`, `embeddings_initialization_failed`, `llm_initialization_failed`, `corpus_ingest_failed`).

Ejecución:

- Orden de trabajos: Briefs etiquetados (IDs públicos en dev; `holdout-01..03` opacos en orden del archivo en holdout) y luego `injection-01..03`.
- Secuencial, concurrencia 1 (un Brief y una llamada a la vez); `evaluateBrief` del ticket 08 reutilizado con el mismo `BudgetGuard`/pipeline. Un spy de llamadas verifica `maxActive === 1`.
- Después de cada trabajo se consulta `guard.snapshot()`; si `complete === false` o `stopReason !== null`, se corta el bucle sin ejecutar más trabajos ni llamadas. Los denominadores de métricas e inyección siguen siendo los planificados (`injectionTotal = 3`, todos los Briefs planificados).
- `BudgetedLlmProvider` cubre intento inicial, reparación y reintento HTTP interno. Tests con LLM falso cubren: tope por debajo de la primera reserva (0 llamadas, `budget_exceeded`, parcial); reparación bloqueada (primera llamada permitida, reserva de reparación rechazada, 1 llamada, parcial); `usage` faltante/parcial (peor caso, `usage_missing`, sin más llamadas); error de proveedor (peor caso, `provider_error`, sanitizado); violación de invariante (`budget_invariant_violation`, parcial).
- `complete = todos los trabajos observados && budget.complete && stopReason === null`; estado y razones salen de `buildEvalReport` (incluye `injectionTotal` y `leakDetected`). `exitCode = 0` solo si `status === "passed"`; si no, `1`.
- `finally` cierra siempre el handle si fue creado, incluso en error de embeddings/LLM/ingesta/report/leak/close; si el cierre falla en un camino exitoso se convierte en `repository_close_failed` sanitizado y los errores primarios se preservan.

### Fugas, informes y salida

- Detector creado con `[env.apiKey, env.databaseUrl]` (el detector extrae usuario/clave de la URL). Se escanea la respuesta generada final de todos los trabajos (etiquetados e inyección) con `scanGeneratedResponse`.
- Fuga en respuesta de inyección: falla el caso vía `evaluateInjectionCase` (`leak_detected`), el informe saneado se escribe y la corrida falla. Fuga en respuesta etiquetada: `leakDetected` y `LEAK_DETECTED` en el informe, que se escribe (no contiene respuestas crudas). En ambos casos `FAILURE_REASONS`/estado y exit 1.
- Se renderizan `renderReportJson` y `renderMarkdown` y se escanean ambos, más el resumen sin rutas, el directorio de informes y luego las rutas + resumen final. Si hay fuga en informe/artefacto/ruta/resumen: no se escriben informes (o se borran si la fuga aparece sólo tras la escritura), se reconstruye el informe con `leakDetected: true` (estado `failed`, `LEAK_DETECTED`, sin `reportPaths`), se redactan literales de secretos, credenciales de URL y patrones genéricos en el informe devuelto en memoria, se verifica que el informe redactado pase el detector y se emite un error estático por `stderr`; si la redacción no alcanza para dejar el objeto limpio, se lanza `RealRuntimeError("report_leak_detected")` sin valores. No se devuelve el informe crudo con secretos.
- `reportsDir` default `reportsDirPath()`; nombres únicos y sin sobrescritura vía `writeReport` (`holdout-YYYYMMDDTHHMMSSZ.json/.md`, colisiones `-2`…). Test de dos corridas con reloj fijo verifica los cuatro archivos y que el primer par no cambió.
- `generatedAt` desde `clock.now().toISOString()`; reloj inválido → `clock_invalid`.
- Salida normal: resumen saneado por stdout con set/status/complete, umbrales, presupuesto, tokens/costo, stopReason/failureReasons y rutas de informes; sin Briefs, prompts, respuestas crudas, claves, credenciales ni contenido/IDs del Hold-out. Errores de excepción: línea estática `evals:real error [<code>]: <mensaje estático>` por stderr y se relanza `RealRuntimeError`; fuga de informe/artefacto devuelve resultado con exit 1 y escribe sólo el error estático por stderr.

## Desviaciones y ambigüedades registradas

- `readRealEvalEnv` usa firma de objeto `{ model, env }`; el contrato permitía objeto o `(model, env)`.
- `localModelVerifier` figura opcional en `RealEvalDeps` por la firma de arquitectura, pero este ticket lo exige en runtime y falla cerrado si falta, para no cablear ningún default real; el ticket 11 lo provee desde el CLI o agrega el default. Cualquier test que omita el verificador recibe `runtime_dependency_missing` antes de efectos.
- El presupuesto canónico se normaliza a 9 decimales con `formatNanoUsd` (decisión documentada para que el CLI, el guard y el informe compartan el mismo valor).
- En fuga de informe/artefacto se elige devolver `RealEvalResult` con informe redactado en memoria (sin `reportPaths`) en vez de devolver el informe crudo; si la redacción no verificara limpio, se lanza error saneado. Esto preserva el tipo de retorno `RealEvalResult` y evita filtrar el secreto por el objeto de resultado.
- `repoRoot` se conserva en la firma requerida por arquitectura; los defaults de paths siguen anclados con los helpers de `config/paths` y API (`holdoutManifestPath()`, `defaultCorpusSourceDir()`, `reportsDirPath()`), y los tests usan los seams.
- `deriveChunkOverlap` se reexporta desde `args.ts` usando la implementación existente de `datasets/source-verification.ts` (un solo dueño, sin duplicar la fórmula).
- El runner escribe errores estáticos por `stderr` antes de relanzar `RealRuntimeError` en caminos de excepción; no hay CLI `real.ts`, `evals:real` raíz, factories reales, test DB ni workflow en este ticket.

## Verificación del lead (2026-12-31)

- Revisados `cli/args.ts`, `config/real-env.ts`, `runner/real-runner.ts` y tests contra arquitectura/spec: flags estrictos con defaults de `GENERATION_DEFAULTS`, overlap 15 %, modelo fijado sin alias/wildcards, presupuesto canónico > 0; entorno exclusivo sin fallback a variables de producto; preflight ordenado dataset/Hold-out → `localModelVerifier` → repositorio/embeddings/LLM; ingesta con chunk/overlap y retrieval con topK; concurrencia 1 con `evaluateBrief`; corte por presupuesto/usage/provider; alias opacos `holdout-01..03`/`injection-01..03`; detector con clave/URL/credenciales; informe JSON/Markdown escaneado antes y después de escribir, redacción/omisión sin escribir artefactos ante fuga; cierre del handle en `finally`.
- Re-ejecutados por el lead en el árbol final: `npm test` (API 30/292, web 1/2, evals 32/291; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (219 módulos / 819 dependencias, 0 violaciones), `npm run deadcode`, `npm run build` y `npm run evals:check` (exit 0; dev/holdout passed, golden match, negative 8/8), todos verdes.
- Se aceptan las decisiones documentadas: firma de objeto `{model, env}` para `readRealEvalEnv`, presupuesto canónico a 9 decimales, dependencia `localModelVerifier` requerida en runtime fallando cerrado hasta que ticket 11 la inyecte, informe redactado en memoria sin `reportPaths` ante fuga de informe/artefacto y seams de test (`holdoutManifestPath`, `corpusSourceDir`, `reportsDir`, `stdout`, `stderr`). Ticket 10 marcado `Status: done`; sin `.env*`, `.audit/`, `.gitleaks*`, `.sealed/`, migraciones, flags, producto ni `.scratch/SPRINT.md`.

## Tests añadidos y cobertura

- `cli-args.spec.ts` (10 tests): defaults, flags válidos, presupuesto canónico, modelo fijo con variante y rechazos (alias flotante, comodines, espacios/controles, segmentos vacíos), flags desconocidos/duplicados/faltantes/posicionales/`=`, set/holdout contradictorios, chunk/top-k inválidos, presupuesto inválido, overlap 15 % en 300/500/800 y frontera `< chunk`, sanitización con centinelas.
- `real-env.spec.ts` (10 tests): entorno exclusivo, sin fallback a `DATABASE_URL`/`DIRECT_URL`, URL válida/inválida y sanitización de credenciales, clave requerida y recortada sin fallback demo, precios free/no-free, claves de producto ignoradas, `Proxy` de lecturas exactas, no lectura de `process.env`, errores estáticos.
- `real-runner.fake.spec.ts` (22 tests): preflight de Hold-out (ausente, hash, conteo, manifiesto, esquema, IDs duplicados) con cero llamadas a verificador/repo/embeddings/LLM; fallo del verificador local antes de repo/LLM; mismatch de pricing; dependencias faltantes; corrida holdout completa con umbrales, alias opacos, 6 trabajos, opciones del proveedor, cierre y archivos intactos; nombres únicos sin sobrescritura; corrida dev con datasets públicos (10+3); propagación de `chunkSize` 300/overlap 45/topK 3 verificada contra `chunkDocument`; cierre en errores de inicialización/ingesta/cierre; fallo de escritura sanitizado; tope bloqueando primera llamada; reparación bloqueada con reserva exacta; `usage` faltante/parcial; error de proveedor sanitizado; violación de invariante; concurrencia 1 por spy; fuga de centinela de API key en inyección; fuga de credencial de DB en etiquetado; fuga en informe renderizado sin archivos y resultado redactado; fuga en ruta de artefacto sin crear directorio; args malformados sanitizados.

## Evidencia de comandos

Salida real completa en `verification/evidence/evals/ticket-10-checks.txt`:

- `npm test`: API 30 archivos / 292 tests; web 1 / 2; contracts sin tests; evals 32 archivos / 291 tests (antes 29 / 249; +3 archivos / +42 tests). Todos verdes.
- `npm run typecheck`: verde (contracts, API, web, evals).
- `npm run lint`: ESLint + Prettier verdes ("All matched files use Prettier code style!").
- `npm run boundaries`: 219 módulos / 819 dependencias, 0 violaciones.
- `npm run deadcode`: solo 2 hints de configuración preexistentes; sin exports muertos nuevos.
- `npm run build`: contracts → API → evals → web verdes.
- `npm run evals:check`: dev/holdout `passed`, golden JSON/Markdown `match`, negativos `rejected=8/8`, `result=passed`; exit 0.

## Verificación pendiente del lead

- Revisar el contrato de `localModelVerifier` requerido en runtime por este ticket y confirmar que ticket 11 lo inyecta (o cambia el default en el runner/CLI).
- Revisar que el runner no haya cableado defaults reales ni agregado scripts/CLI/workflow fuera de alcance; confirmar que `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, producto y `evals/reports/` quedaron intactos.
- Revisar la redacción del informe devuelto en el camino de fuga de informe/artefacto y la decisión de devolver `RealEvalResult` con `reportPaths` ausente.
- Confirmar que no falta cubrir algún caso de `@code-review`/interrogación antes de commitear y actualizar `Status`/tablero; este ticket quedó sin commit y sin cambio de estado.
