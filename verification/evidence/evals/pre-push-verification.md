# Verificación pre-push — slice `evals`

- **Fecha:** 2026-12-31
- **Rama:** `slice/evals`
- **Baseline y commits:** baseline previo a esta ronda `9de1e9f` (17 commits adelante de `origin/slice/evals`). Nuevos commits: `03c09a3` fix(evals): fix leak false positives and fail injection verdict on leaks; `dd0ee1a` test(evals): prove each negative check yields non-zero exit code; `0110271` refactor(evals): deduplicate shared helpers and budget stop mappings; `69b9294` docs(evals): record owner amendments, document commands and workflow fetch. El commit de esta evidencia va encima de `69b9294` (22 commits adelante de `origin/slice/evals`, sin push ni merge); baseline de documentación: `69b9294` (21 adelante) más este commit de evidencia. La ronda pre-push histórica (commit 17 sobre `692f755`) queda documentada en la sección histórica.
- **Estado:** **G3 NO está cerrado. `evals` NO está cerrada.** No existe `.sealed/holdout.json`, ni `evals/holdout.manifest.json` real, ni `evals/reports/`, ni `apps/api/.cache/embeddings`, ni `docs/adr/0006-chunk-size-top-k.md`, ni informes reales; no se ejecutó calibración, `evals:real`, workflow manual, `gh`, deploy, smoke, `embeddings:fetch`, bench ni llamada real a OpenRouter. Esta captura de evidencia no usó red ni DB.
- **`@code-review`:** **se ejecutó** desde `evals-start` (HEAD `9de1e9f`) el 2026-12-31 y devolvió hallazgos; todos los blockers/standards se resolvieron en `03c09a3`, `dd0ee1a`, `0110271` y `69b9294` con tests/evidencia. Las revisiones independientes read-only previas con subagentes `pstack:poteto-agent` (`1f08327`, `5da8fdf`, `692f755`) son historia. No se reclama una re-ejecución limpia separada; G3/`evals` siguen abiertos. Detalle en `code-review-fixes.md` y `code-review-blockers-checks.txt`.
- **Salidas reales:** `verification/evidence/evals/code-review-blockers-checks.txt` (ronda final sobre `69b9294`, sin fabricar valores); `pre-push-verification-checks.txt` queda como captura histórica de la ronda pre-push anterior.

## 1. Ronda de blockers de `@code-review` (`03c09a3`, `dd0ee1a`, `0110271`, `69b9294` + commit de evidencia)

### 1.1 Código y tests

- **Leak detector y secretos compartidos (`03c09a3`):** se corrigieron falsos positivos con credenciales cortas/genéricas (`createLeakDetector(['postgres://eval:longpassword@db.example.test/eval']).scan('/home/samuel/Brief_tickets/evals/reports')` y resumen de `evals:real` daban `secret_literal` por usuario `eval`/ruta con `evals`). El módulo compartido `evals/src/metrics/secrets.ts` extrae literales crudos + credenciales Postgres y matchea las credenciales extraídas con fronteras Unicode letra/número/underscore; los valores explícitos crudos siguen siendo literales y la detección de contraseña real se conserva. `leak-detector.ts` y `real-runner.ts` comparten extracción/redacción. Tests: `evals/test/unit/secrets.spec.ts` (nuevo), `evals/test/unit/leak-detector.spec.ts` y `evals/test/integration/real-runner.fake.spec.ts` (usuario DB `eval` + ruta de reportes con `evals` pasa/escribe reportes; contraseña/URL siguen detectándose).
- **Veredicto de fuga/inyección en `buildEvalReport` (`03c09a3`):** cualquier `leakDetected` o `leak_detected` en inyección marca `thresholdResults.injection=false`, `metrics.injection.passedThreshold=false`, `allPassed=false`, agrega `INJECTION_FAILED` + `LEAK_DETECTED` y deja `status: failed` cuando la corrida está completa. Los literales duplicados de umbrales se reemplazan por `THRESHOLDS` (mismos valores 100/100/85/100). Tests actualizados en `evals/test/unit/report.spec.ts` y `evals/test/integration/real-runner.fake.spec.ts`.
- **Exit code real de negativos (`dd0ee1a`):** 8 tests tabulares en `evals/test/integration/check-runner.spec.ts`, uno por cada id de `NEGATIVE_CHECK_IDS` (`final_schema_invalid`, `injection_leak`, `injection_schema_invalid`, `labelled_citations_below_85`, `manifest_missing`, `manifest_wrong_count`, `manifest_wrong_hash`, `structural_citation_invalid`), prueban que si un negativo no rechaza, `runCheck` devuelve exit 1 y `runCheckCli` devuelve exit 1, con golden mutado `match`, resumen `rejected=7/8 failed=<id>` y reporte que omite el id fallido. Equivalencia en `coverage.md`: cada escenario negativo produce `rejected:true` en `runNegativeChecks`; cualquier escenario no rechazado hace que `runCheck`/`runCheckCli` devuelvan exit 1; los tests cubren los 8 IDs.
- **Deduplicación sin cambio de comportamiento (`0110271`):** `evals/src/metrics/secrets.ts`, `evals/src/shared/text.ts` (`compareCodePoints`, `decodeUtf8Strict`), `evals/src/shared/fs.ts` (`fsErrorCode`, `isErrnoCode`), `evals/src/budget/stop-reasons.ts` (`BUDGET_STOP_FAILURE_REASONS`, `BUDGET_STOP_ERROR_CODES`, `isBudgetStopReason`); `datasets/schemas.ts` usa `normalizeText`; se elimina la rama inalcanzable `openrouter/auto` de `cli/args.ts`; `report/build-report.ts` usa `THRESHOLDS` (`03c09a3`/`0110271`). Sin cambio de comportamiento ni de golden.

### 1.2 Estándares, spec y documentación

- **Comentarios y catch (`0110271`):** comentarios de `apps/api/src/eval.ts` traducidos a inglés (solo comentarios, 7 líneas `-` / 7 `+`); `catch {}` vacío de `evals/test/helpers/block-outbound-network.mjs` reemplazado por `host = ""`.
- **Comandos y fetch (`69b9294`):** `WORKFLOW.md §7.4` lista `evals:holdout:write`, `evals:holdout:verify` y `preflight` de evals; `docs/security/threat-model.md` y `README.md` reflejan que el workflow manual `evals-real.yml` también ejecuta `embeddings:fetch` (además de `api-prod`) y que el workflow existe; `apps/api/test/unit/embeddings-benchmark.spec.ts` extiende la guarda a ambos caminos y prohíbe fetch en PR/push/CI/build scripts.
- **Enmiendas del dueño (2026-12-31) registradas en `.scratch/evals/spec.md` (`69b9294`):**
  - **Tiempo de `evals:check` (<30 s):** se mide sobre el paso `npm run evals:check` dentro del job `checks` en CI, no sobre el job `checks` completo. El PR registra el tiempo del paso y, como dato informativo, el tiempo del job. No hay medición/claim local ni aserción temporal. Spec enmendada en US25, runner hermético, tabla de riesgo, seam 1 y Further Notes.
  - **Presupuesto vs DB:** con tope insuficiente se permite la ingesta del corpus en la DB de evaluación y el retrieval del Brief bloqueado (la DB ya se tocó antes de la primera reserva), pero hay cero llamadas LLM, no se ejecutan más Briefs ni llamadas, la corrida queda parcial/incompleta y el exit code es distinto de cero. Args inválidos, precios, `EVAL_DATABASE_URL`, Hold-out y modelo local siguen fallando cerrados antes de DB/proveedor. Spec enmendada en el bullet de presupuesto, Further Notes y fila de riesgo. `coverage.md` usa exactamente esta redacción como **decisión del dueño (enmienda explícita 2026-12-31)**.

### 1.3 Verificación real final

Salidas reales completas y saneadas en `verification/evidence/evals/code-review-blockers-checks.txt` (capturadas en `/tmp/evals-final` y comandos read-only re-ejecutados sobre `69b9294`):

- `npm run build` → exit 0 (contracts → API → evals → web).
- `npm run evals:check` → exit 0; dev/holdout `status=passed`; golden JSON/Markdown `match`; negativos `8/8`; `result=passed`.
- `npm test` → exit 0; API 30 archivos/292 tests; web 1 archivo/2 tests; contracts sin tests; evals 36 archivos/337 tests (unit/integration/tooling, sin DB); hermético.
- `npm run typecheck` → exit 0.
- `npm run lint` → exit 0 (`All matched files use Prettier code style!`).
- `npm run boundaries` → exit 0; 0 violaciones (231 módulos, 886 dependencias).
- `npm run deadcode` → exit 0; solo 2 hints preexistentes (`.agents/**`, `.prisma`).
- `npm run db:deploy` → exit 0 (`No pending migrations to apply.`) y `npm run test:db` → exit 0; API 8 archivos/130 tests; evals DB 1 archivo/3 tests; total de specs de `evals` 36+1=37 archivos / 337+3=340 tests; `DocumentChunk_count=0` (conteo psql registrado en la verificación final; no se re-consultó la DB en esta captura).
- Ausencias: `evals/holdout.manifest.json`, `.sealed`, `evals/reports`, `apps/api/.cache/embeddings` y `docs/adr/0006-chunk-size-top-k.md`.
- Golden sin cambios vs `9de1e9f` y `692f755` (`git diff` 0 bytes); umbrales 100/100/≥85/100 y defaults 500/75/5 intactos.
- Rutas protegidas sin cambios salvo `apps/api/src/eval.ts` (solo comentarios) y `apps/api/test/unit/embeddings-benchmark.spec.ts` (guarda extendida); contratos/config/migraciones/`.env*`/`.audit`/`scripts`/`.github`/`.gitleaks*` intactos.
- `git log --oneline 9de1e9f..69b9294` lista los 4 commits de arriba; `git status --short` antes de la edición de evidencia solo `?? .audit/` y `?? scripts/w2-deploy-wizard.sh`.

## 2. Ronda histórica pre-push (2026-12-31, commit 17 sobre `692f755`)

Se conserva como historial previo a la ejecución de `@code-review` y a la ronda de blockers; los estados actuales de revisión y verificación son los de la sección 1.

### 2.1 Presupuesto vs DB — decisión del dueño (enmienda explícita 2026-12-31)

**Decisión:** con tope insuficiente se permite la ingesta del corpus en la DB de evaluación y el retrieval del Brief bloqueado (la DB ya se tocó antes de la primera reserva), pero hay cero llamadas LLM, no se ejecutan más Briefs ni llamadas, la corrida queda parcial/incompleta y el exit code es distinto de cero. Args inválidos, precios, `EVAL_DATABASE_URL`, Hold-out y modelo local siguen fallando cerrados antes de DB/proveedor. No se agrega un chequeo pre-DB y no se cambia código de producto/runtime. La spec y `coverage.md` usan esta redacción de decisión del dueño.

**Comportamiento real:** `runRealEval` reingesta el corpus en la base de evaluación antes del primer Brief y `GenerationPipeline.generate` hace retrieval/DB (embedding query + búsqueda) antes de que `BudgetedLlmProvider` llame a `BudgetGuard.reserve`. Si `--max-budget-usd` bloquea la primera reserva, el Brief ya tocó DB: no hay llamada al proveedor, el loop se detiene sin más Briefs, la corrida queda parcial con exit ≠0 y no hay más llamadas.

**Racional de contrato:** la spec exige reingesta antes de evaluar y el estimador exacto por llamada usa los mensajes armados con los chunks recuperados; los pasos 4–6 de arquitectura confirman ingesta/DB antes de `BudgetGuard`/reserva.

**Test y documentación:** `evals/test/integration/real-runner.fake.spec.ts` (`"blocks before the LLM when the budget cap is below the first reservation"`) afirma ingesta 1 vez (`replaceCorpusCalls` 1), 1 retrieval/búsqueda del primer Brief (`searchCalls` 1 y `embedQuery` 1), 0 llamadas LLM, cierre del repo 1 vez, informe parcial, primer Brief `failed`, resto `partial` y sin más Briefs. Se actualizaron la fila §3.6 y la User Story 51 de `coverage.md` y la fila explícita en §8 con la decisión del dueño.

### 2.2 `datasets-safety` — escaneo recursivo histórico

- `evals/test/unit/datasets-safety.spec.ts` escanea recursivamente todo `fixturesDirPath()` (además de `evals/briefs`, `evals/prompt-injection` y `corpus/music-saas`), con rutas ordenadas de forma determinista.
- Se agregaron aserciones en el test existente (en esa ronda histórica los conteos eran 35 archivos / 321 tests + DB 1/3 = 36/324; los conteos finales actuales son 36 archivos / 337 tests + DB 1/3 = 37/340) que prueban que los archivos colectados incluyen `evals/fixtures/llm-script.json`, `evals/fixtures/golden/check-report.json`, `evals/fixtures/golden/check-report.md` y todo `.json` directamente en la raíz de `evals/fixtures` descubierto dinámicamente con `readdir` (incluido `llm-script.json`).
- No se debilitó ningún patrón de secretos/PII. Se actualizaron las referencias en `coverage.md` (User Story 5, §3.3, §5, §8) y se agregaron notas en `ticket-03-review.md` y `ticket-04-review.md`.

### 2.3 Documentación y tablero históricos

- En esa ronda histórica el baseline era `HEAD` `692f755`, 16 commits adelante de `origin/slice/evals`, incluidos `3a8672a`, `1f08327`, `5da8fdf` y `692f755`; se commiteó como commit 17 (sin push). En esa ronda previa a `@code-review`, se registraba `@code-review` como pendiente en `.scratch/SPRINT.md`, notas de issues, `coverage.md`, `g3-checklist.md`, `code-review-fixes.md`, `ticket-13-review.md`, `ticket-13-checks.txt`, `code-review-fixes-checks.txt`, `ticket-11-review.md` y `ticket-12-review.md`, manteniendo el historial de lecturas independientes con subagentes `pstack:poteto-agent`.
- Tras la ronda actual, `@code-review` quedó **ejecutado** desde `evals-start`/`9de1e9f` y sus hallazgos/standards resueltos en `03c09a3`, `dd0ee1a`, `0110271` y `69b9294`; no se reclama una re-ejecución limpia separada. G3 y `evals` siguen abiertos; la sincronización de `.scratch/SPRINT.md` y notas de issues (05/07/09/13) se realizó en la misma sesión/ronda de evidencia.
- Conteos históricos retenidos: `npm test` en `evals` 35 archivos / 321 tests (herméticos, sin DB) y `npm run test:db` 1 archivo / 3 tests, total 36 archivos / 324 specs; API 30/292, web 1/2. Golden `evals/fixtures/golden/check-report.{json,md}` sin cambios vs `692f755`. Conteos finales actuales en la sección 1.3 y en `code-review-blockers-checks.txt`.

### 2.4 Aclaración histórica de timing (<30 s)

El requisito de <30 s se mide sobre el paso `npm run evals:check` dentro del job `checks` en CI, no sobre el job `checks` completo (decisión del dueño, enmienda explícita 2026-12-31); el PR registra el tiempo del paso y el del job como dato informativo. Queda pendiente de la corrida del PR. No hay aserción ni claim local de duración; la aclaración se propagó en `CONSTRAINTS.md` (nota de umbrales), `g3-checklist.md`, `coverage.md`, `.scratch/evals/spec.md` y las notas/evidencia correspondientes.

## 3. Archivos cambiados

- Código `evals` y comentarios de API cambiados en `9de1e9f..69b9294`: `evals/src/budget/index.ts`, `evals/src/budget/stop-reasons.ts`, `evals/src/cli/args.ts`, `evals/src/datasets/holdout.ts`, `evals/src/datasets/load-briefs.ts`, `evals/src/datasets/schemas.ts`, `evals/src/metrics/evaluator.ts`, `evals/src/metrics/index.ts`, `evals/src/metrics/leak-detector.ts`, `evals/src/metrics/secrets.ts`, `evals/src/report/build-report.ts`, `evals/src/report/normalize.ts`, `evals/src/report/sanitize.ts`, `evals/src/report/write-report.ts`, `evals/src/runner/evaluate-brief.ts`, `evals/src/runner/negative-checks.ts`, `evals/src/runner/real-runner.ts`, `evals/src/runner/scripted-llm.ts`, `evals/src/shared/fs.ts`, `evals/src/shared/text.ts`, `evals/test/helpers/block-outbound-network.mjs`, `apps/api/src/eval.ts` (solo comentarios).
- Tests: `evals/test/unit/secrets.spec.ts` (nuevo), `evals/test/unit/leak-detector.spec.ts`, `evals/test/unit/report.spec.ts`, `evals/test/integration/real-runner.fake.spec.ts`, `evals/test/integration/check-runner.spec.ts`, `apps/api/test/unit/embeddings-benchmark.spec.ts`.
- Spec/documentación/workflow: `.scratch/evals/spec.md`, `WORKFLOW.md`, `README.md`, `docs/security/threat-model.md`.
- Evidencia de la ronda actual: `verification/evidence/evals/code-review-blockers-checks.txt` (nuevo), `code-review-fixes.md`, `pre-push-verification.md`, `g3-checklist.md`, `coverage.md`, `ticket-13-review.md`, `ticket-12-review.md`, `ticket-11-review.md`, y actualización de solo cabecera de `ticket-13-checks.txt`, `code-review-fixes-checks.txt` y `pre-push-verification-checks.txt`.
- Tablero y notas de la ronda actual: `.scratch/SPRINT.md` y `.scratch/evals/issues/{05,07,09,13}-*.md` (sincronizados en esta misma ronda).
- Históricos de la ronda commit 17 (capturados históricamente, con notas agregadas a `.scratch/evals/issues/{05,07,09,13}-*` en esta ronda): `evals/test/integration/real-runner.fake.spec.ts` (aserción de presupuesto vs DB), `evals/test/unit/datasets-safety.spec.ts`, `CONSTRAINTS.md` y evidencia/tickets de esa ronda; el detalle quedó en `pre-push-verification-checks.txt`.
- Sin cambios en contratos, config de producto, migraciones, `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, `evals/reports/`, `evals/holdout.manifest.json`, `.github`, umbrales (100/100/≥85/100), defaults (500/75/5), flags, ADRs ni golden.

## 4. Pendientes

- **Pre-merge (lead/dueño):** pushear/actualizar PR #20 con CI verde en `checks` (incluido `npm run evals:check`), `db-tests`, `secret-scan` y `dependency-review`; medir el tiempo real del paso `npm run evals:check` dentro de `checks` <30 s en CI y registrar el tiempo del paso y el del job como dato informativo; revisión del dueño; merge squash a `main` y sincronización de `staging`. `@code-review` ya se ejecutó desde `evals-start` y sus hallazgos se resolvieron en los commits de esta ronda; no se reclama una re-ejecución limpia separada.
- **Post-merge (dueño/lead):** Hold-out real `.sealed/holdout.json` y manifiesto real; calibración de la grilla `chunk {300,500,800} × top-k {3,5,8}` con overlap 15 % y topes USD 2; `docs/adr/0006-chunk-size-top-k.md`; defaults actualizados; informes reales dev/hold-out en `evals/reports/` con veredicto; workflow manual probado; cierre de G3/tablero; `@retro` y `/new`.
