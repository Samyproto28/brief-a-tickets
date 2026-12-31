# Verificación pre-push — slice `evals`

- **Fecha:** 2026-12-31
- **Rama:** `slice/evals`
- **Baseline:** `HEAD` `692f755`, 16 commits adelante de `origin/slice/evals`, incluidos el cierre local `3a8672a`, los fixes de la revisión independiente `1f08327`, el seguimiento de 2 menores y guarda de puntuación Bearer `5da8fdf` y la verificación final del lead `692f755`. Esta ronda pre-push se commitea encima como commit 17 (17 commits adelante de `origin/slice/evals`, sin push ni merge).
- **Estado:** **G3 NO está cerrado. `evals` NO está cerrada.** No existe `.sealed/holdout.json`, ni `evals/holdout.manifest.json` real, ni `evals/reports/`, ni `docs/adr/0006-chunk-size-top-k.md`, ni informes reales; no se ejecutó calibración, `evals:real`, workflow manual, `gh`, deploy, smoke, `embeddings:fetch`, bench ni llamada real a OpenRouter.
- **`@code-review`:** **no se ejecutó** (la skill se movió a `ai-shipping` y no está instalada). Se hicieron lecturas independientes read-only con subagentes `pstack:poteto-agent` desde `evals-start`: 1 hallazgo serio, 5 menores/nit y documentación/evidencia, corregidos en `1f08327`; re-revisión sin hallazgos serios y 2 menores corregidos en `5da8fdf` (guarda de prosa/puntuación Bearer + sync documental). Evidencia en `code-review-fixes.md` y `code-review-fixes-checks.txt`. Queda pendiente ejecutar `@code-review` antes del merge.
- **Salidas reales:** `verification/evidence/evals/pre-push-verification-checks.txt` (capturadas después de estos cambios, sin fabricar valores).

## 1. Presupuesto vs DB — desviación aceptada

**Decisión:** documentar como desviación aceptada; no se agrega un chequeo pre-DB y no se cambia código de producto/runtime.

**Comportamiento real:** `runRealEval` reingesta el corpus en la base de evaluación antes del primer Brief y `GenerationPipeline.generate` hace retrieval/DB (embedding query + búsqueda) antes de que `BudgetedLlmProvider` llame a `BudgetGuard.reserve`. Si `--max-budget-usd` bloquea la primera reserva, el Brief ya tocó DB: no hay llamada al proveedor, el loop se detiene sin más Briefs, la corrida queda parcial con exit ≠0 y no hay más llamadas. Args inválidos, presupuesto/precios inválidos, `EVAL_DATABASE_URL` inválida/ausente, Hold-out ausente/inválido y modelo local ausente siguen fallando cerrado antes de DB/proveedor.

**Racional de contrato:** la spec exige reingesta antes de evaluar y el estimador exacto por llamada usa los mensajes armados con los chunks recuperados; los pasos 4–6 de arquitectura confirman ingesta/DB antes de `BudgetGuard`/reserva.

**Test y documentación:** se amplió `evals/test/integration/real-runner.fake.spec.ts` (`"blocks before the LLM when the budget cap is below the first reservation"`) para afirmar ingesta 1 vez (`replaceCorpusCalls` 1), 1 retrieval/búsqueda del primer Brief (`searchCalls` 1 y `embedQuery` 1), 0 llamadas LLM, cierre del repo 1 vez, informe parcial, primer Brief `failed`, resto `partial` y sin más Briefs. Se actualizaron la fila §3.6 y la User Story 51 de `coverage.md` y se agregó la fila explícita de desviación aceptada en §8.

## 2. `datasets-safety` — escaneo recursivo de todo `evals/fixtures`

- `evals/test/unit/datasets-safety.spec.ts` ahora escanea recursivamente todo `fixturesDirPath()` (además de `evals/briefs`, `evals/prompt-injection` y `corpus/music-saas`), con rutas ordenadas de forma determinista.
- Se agregaron aserciones en el test existente (sin tests nuevos, conteos intactos: evals `npm test` 35 archivos / 321 tests + DB 1/3 = 36/324) que prueban que los archivos colectados incluyen `evals/fixtures/llm-script.json`, `evals/fixtures/golden/check-report.json`, `evals/fixtures/golden/check-report.md` y todo `.json` directamente en la raíz de `evals/fixtures` descubierto dinámicamente con `readdir` (incluido `llm-script.json`).
- No se debilitó ningún patrón de secretos/PII. Se actualizaron las referencias en `coverage.md` (User Story 5, §3.3, §5, §8) y se agregaron notas en `ticket-03-review.md` y `ticket-04-review.md`.

## 3. Documentación y tablero sincronizados al estado real

- Baseline real: `HEAD` `692f755`, 16 commits adelante de `origin/slice/evals`, incluidos `3a8672a`, `1f08327`, `5da8fdf` (seguimiento Bearer + docs) y `692f755` (evidencia final del lead). Esta ronda pre-push se commitea encima como commit 17 (17 commits, sin push).
- `@code-review` se registra como **no ejecutado** en `.scratch/SPRINT.md`, `.scratch/evals/issues/{05,13}-*.md`, `coverage.md`, `g3-checklist.md` (checkbox (b) desmarcado y pendiente antes del merge), `code-review-fixes.md` (retitulado "Hallazgos de revisión independiente — slice `evals` (`@code-review` no ejecutado)"), `ticket-13-review.md`, `ticket-13-checks.txt` (solo cabecera), `code-review-fixes-checks.txt` (solo cabecera), `ticket-11-review.md` y `ticket-12-review.md`; se mantiene el historial de las lecturas independientes con subagentes `pstack:poteto-agent`.
- Se eliminaron los estados obsoletos "14 commits", "HEAD `1f08327`", "ronda de seguimiento sin commit" y "lead debe commitear": el seguimiento quedó en `5da8fdf` y la verificación final del lead en `692f755` (sección final de `ticket-13-checks.txt`), con esta ronda pre-push como commit 17.
- Conteos de tests retenidos: `npm test` en `evals` 35 archivos / 321 tests (herméticos, sin DB) y `npm run test:db` 1 archivo / 3 tests, total 36 archivos / 324 specs; API 30/292, web 1/2. Golden `evals/fixtures/golden/check-report.{json,md}` sin cambios vs `692f755`.
- G3 y `evals` siguen abiertos; todos los pendientes pre-merge y post-merge se conservan.

## 4. Aclaración de timing (<30 s)

El requisito de <30 s se mide sobre el **paso `npm run evals:check` dentro del job `checks` en CI**, no sobre el job `checks` completo; queda pendiente de la corrida del PR. Se actualizó el mismo texto en `CONSTRAINTS.md` (nota de umbrales), `g3-checklist.md` ("Sin claim local de duración" y checkbox (b)), `coverage.md`, `.scratch/SPRINT.md`, `.scratch/evals/issues/{09,13}-*.md`, `code-review-fixes.md`, `ticket-13-review.md`, `ticket-09-review.md`, `ticket-13-checks.txt` (cabecera) y `code-review-fixes-checks.txt` (cabecera). No hay aserción ni claim local de duración.

## 5. Archivos cambiados

- Tests: `evals/test/integration/real-runner.fake.spec.ts`, `evals/test/unit/datasets-safety.spec.ts`.
- Evidencia/documentación: `CONSTRAINTS.md`, `verification/evidence/evals/{coverage.md, g3-checklist.md, code-review-fixes.md, code-review-fixes-checks.txt, ticket-03-review.md, ticket-04-review.md, ticket-09-review.md, ticket-11-review.md, ticket-12-review.md, ticket-13-checks.txt, ticket-13-review.md, pre-push-verification.md, pre-push-verification-checks.txt}`.
- Tablero/notas: `.scratch/SPRINT.md`, `.scratch/evals/issues/05-metricas-intentos-citas-umbrales.md`, `.scratch/evals/issues/09-negativos-check-ci.md`, `.scratch/evals/issues/13-documentacion-cobertura-cierre-local.md`.
- Sin cambios de código de producto/runtime, contratos, umbrales (100/100/≥85/100), defaults (500/75/5), flags, migraciones, ADRs ni golden; `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, `evals/reports/`, `evals/holdout.manifest.json`, `.scratch/evals/spec.md` y `.scratch/evals/architecture.md` intactos.

## 6. Pendientes

- **Pre-merge (lead/dueño):** esta ronda pre-push ya está commiteada como commit 17 encima de `692f755`; queda pendiente ejecutar `@code-review` limpio desde `evals-start`; pushear/actualizar PR #20 con CI verde en `checks` (incluido `npm run evals:check`), `db-tests`, `secret-scan` y `dependency-review`; medir el tiempo real del paso `npm run evals:check` dentro de `checks` <30 s en CI; revisión del dueño; merge squash a `main` y sincronización de `staging`.
- **Post-merge (dueño/lead):** Hold-out real `.sealed/holdout.json` y manifiesto real; calibración de la grilla `chunk {300,500,800} × top-k {3,5,8}` con overlap 15 % y topes USD 2; `docs/adr/0006-chunk-size-top-k.md`; defaults actualizados; informes reales dev/hold-out en `evals/reports/` con veredicto; workflow manual probado; cierre de G3/tablero; `@retro` y `/new`.
