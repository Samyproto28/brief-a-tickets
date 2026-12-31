# Ticket 13 — documentación, cobertura spec→tickets, checklist G3 y cierre local

- **Fecha:** 2026-12-31 (actualizado en la ronda de fixes de `@code-review`)
- **Rama:** `slice/evals`
- **Base HEAD:** `5f463c7` al capturar el cierre local del ticket 13; el cierre local se commiteó en `3a8672a` (tickets 01–13 `Status: done`). Los fixes de `@code-review` se commitearon en `1f08327` sobre `3a8672a`; la re-revisión no reportó hallazgos serios y 2 menores se corrigen en esta ronda de seguimiento. `HEAD` actual `1f08327`, rama `slice/evals` 14 commits adelante de `origin/slice/evals`, sin push.
- **Estado del árbol:** cierre local commiteado en `3a8672a` y fixes de `@code-review` commiteados en `1f08327`; evidencia en `verification/evidence/evals/code-review-fixes.md` y `code-review-fixes-checks.txt`. G3 y `evals` siguen NO cerrados.
- **Alcance del cierre local:** documentación y evidencia del cierre: `CONSTRAINTS.md`, `verification/evidence/evals/coverage.md`, `verification/evidence/evals/g3-checklist.md`, `verification/evidence/evals/ticket-13-checks.txt` y este `ticket-13-review.md`. La ronda de fixes de `@code-review` actualiza además código de `evals`, tests, `.github/workflows/evals-real.yml`, `knip.json` y documentación/evidencia (incluido `.scratch/SPRINT.md`). No se tocaron `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales numéricos, flags, migraciones, código de producto, contratos ni ADRs. No se pusheó ni se mergeó; los fixes de review están commiteados en `1f08327` y esta ronda de seguimiento corrige 2 menores.
- **No ejecutado:** calibración, `evals:real`, workflow manual, `gh`, deploy, smoke, `embeddings:fetch`, bench ni llamada real a OpenRouter; no se creó `.sealed/holdout.json`, ni `evals/holdout.manifest.json` real, ni informes reales en `evals/reports/`, ni `docs/adr/0006-chunk-size-top-k.md`. **G3 y `evals` no están cerrados.**

## 1. Cambios realizados

### `CONSTRAINTS.md` (solo activación documental de umbrales)

- Encabezado de sección: `## Umbrales de producto pre-registrados (pendientes hasta evals)` → `## Umbrales de producto pre-registrados (activados por la slice evals)`.
- Intro: declara que la slice `evals` (tickets 01–13, rama `slice/evals`) implementa `evals/`, `evals:check`/`evals:real` y el workflow manual; activa los `Checked by` con valores 100/100/≥85/100 sin cambios; `evals:check` corre en el job `checks` de CI con fixtures herméticos; `evals:real` es manual con tope `--max-budget-usd`; no existe `.sealed/holdout.json` ni informe real en `evals/reports/`; veredicto real de dev/hold-out, calibración con ADR-0006, defaults actualizados y cierre de G3 quedan pendientes post-merge; los umbrales no se declaran cubiertos ni verdes.
- Tabla: se quitó `(pendiente)` de la columna `Checked by`; los comandos reales quedan activos (`npm run evals:check`; `npm run evals:real -- --set dev --max-budget-usd 1.00`; `npm run evals:real -- --set holdout --holdout .sealed/holdout.json --max-budget-usd 1.00`; verificador de citas en runtime/tests de `nucleo-rag`). La columna de estado pasa a `**PENDIENTE DE VEREDICTO REAL:** ...` en las cuatro filas, sin afirmar cumplimiento ni prometer veredicto.
- Notas: `evals:check` hermético activo en `checks` tras `build`, sin aserción de duración y con tiempo del job `checks` pendiente del PR; `evals:real` manual con tope; hold-out real fuera del repo y manifiesto real solo cuando el dueño aporte el archivo; reglas de cambio de umbral intactas; se explicita que calibración (grilla 9 combinaciones con topes USD 2 por corrida y total USD 2), ADR-0006, defaults, informes reales y G3 quedan pendientes post-merge.
- Cabecera: `Última actualización: 31-dic-2026`; nota de revisión del dueño: se conserva G1, se registra la actualización documental de `evals` (31-dic-2026) pendiente de revisión del dueño en el PR de `slice/evals`.
- **Valores intactos:** 100 % esquema final; 100 % estructural (con mínimo 12 caracteres); ≥85 % citas etiquetadas; 100 % inyección. Ninguna otra fila, regla de juicio, piso, excepción ni texto de producto cambió; no se debilitó ninguna regla. Diff y verificación de valores en `ticket-13-checks.txt`.

### `verification/evidence/evals/coverage.md`

- Matriz 1:1 de la spec `.scratch/evals/spec.md` y contratos de `.scratch/evals/architecture.md`:
  - Problem Statement (5 obligaciones) y Solution (7 bullets) mapeados a tickets, implementación, tests y evidencia.
  - **72/72 User Stories** en tabla explícita por número (1–72) con ticket(s)/dueño, implementación, tests y evidencia; ninguna sin dueño; obligaciones post-merge marcadas `Post-merge dueño/lead` (calibración 65, ADR-0006 66, defaults 67, modelo producción 68, cierre G3 71 y artefactos reales de 9/11/13/57–59/61).
  - 9/9 subsecciones de Implementation Decisions: alcance/umbrales/límites; reutilización y límites de workspace; datasets/etiquetas/Hold-out; runner hermético; runner real CLI/base; presupuesto exacto/precios; métricas/reglas determinísticas; inyección/sanitización; workflow/ADR-0006/calibración.
  - Testing Decisions: 4/4 seams y 6/6 áreas de módulos, más prior art.
  - Riesgo → control: 10/10 filas de la spec con control, tests, evidencia y estado real/pendiente.
  - Out of Scope: 8/8 exclusiones de la spec y 13/13 invariantes de arquitectura con estado y evidencia.
  - Obligaciones post-merge con dueño explícito; se repite que no existen `.sealed/holdout.json`, `evals/holdout.manifest.json` real, `evals/reports/` ni informes reales.
  - Desviaciones de arquitectura documentadas: resolución de `RateMetric & { passed: boolean }` vía `thresholdResults`; Hold-out de fixture del check incluye los 3 casos de inyección para aplicar el umbral de inyección a ambos informes; nombres reales de tests separados por módulo (al cierre local: `npm test` en `evals` 34 archivos/301 tests —unit/integration/tooling, sin DB— y `npm run test:db` 1 archivo/3 tests DB, total 35 archivos/304 specs; tras fixes de review: `npm test` 35 archivos/321 tests + DB 1/3 = 36/324 specs) frente a la lista ilustrativa; `localModelVerifier` requerido en runtime e inyectado por CLI; `@prisma/client` devDependency para el test DB (misma versión, root `test:db` construye API; bloque del workspace `evals` en `package-lock.json` creado en ticket 02 y esta ronda agrega una línea); `declaration: true` en API para `dist/eval.d.ts`; seams de test opcionales y firma `{model, env}` de `readRealEvalEnv`; `writeReport` con `link` atómico y sufijos; `set=holdout` en Actions falla cerrado en el paso de preflight antes de fetch/DB/modelo/proveedor por ausencia de `.sealed`.
- Conteos de cobertura: 72/72 user stories, 10/10 riesgos, 9/9 subsecciones, 4/4 seams, 6/6 áreas, 8/8 out-of-scope, 13/13 invariantes.

### `verification/evidence/evals/g3-checklist.md`

- Secciones separadas: (a) local verificado con comandos, resultados, archivos, tests y ausencias/integridad; (b) pendiente ANTES del merge (`@code-review` limpio con fixed point `evals-start`, PR #20 draft actualizado/pusheado con CI verde y `evals:check` en `checks`, tiempo real del job <30 s, revisión del dueño, merge squash); (c) pendiente DESPUÉS del merge (Hold-out real y manifiesto, calibración 9 combinaciones con topes USD 2, ADR-0006, defaults, informes reales dev/hold-out con veredicto, workflow manual/`gh`/tiempo, evidencia de gate, cierre G3/tablero, `@retro`, `/new`, próxima slice).
- Declara explícitamente G3 y `evals` NO cerrados; sin calibración/`evals:real`/deploy/smoke/fetch/bench/OpenRouter; sin claim local de duración <30 s. Enlazada desde este resumen de evidencia y desde `coverage.md`.

## 2. Resumen de evidencia y verificación real

Salidas reales completas del cierre local en `verification/evidence/evals/ticket-13-checks.txt`, capturadas sobre el árbol con estos cambios documentales (`CONSTRAINTS.md` y los tres markdown nuevos) sobre base `5f463c7` (pre-commit; el cierre local se commiteó luego en `3a8672a`). La ronda de fixes de `@code-review` se verificó sobre `3a8672a` con salidas reales en `verification/evidence/evals/code-review-fixes-checks.txt` y se commiteó en `1f08327`; la corrida final del lead se captura en la sección final agregada de `ticket-13-checks.txt`.

- `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci` → exit 0; 624 paquetes, 0 vulnerabilidades; lockfile sin cambios.
- `npm run typecheck` → exit 0.
- `npm run lint` → exit 0 (ESLint + Prettier; markdown nuevos formateados).
- `npm run boundaries` → exit 0; 0 violaciones (224 módulos, 853 dependencias).
- `npm run deadcode` → exit 0; sin exports muertos; 2 hints preexistentes (`.agents/**`, `.prisma`).
- `npm test` → exit 0; API 30 archivos / 292 tests, web 1 archivo / 2 tests, evals 34 archivos / 301 tests (cierre local; tras fixes de review `npm test` en `evals` es 35 archivos / 321 tests; `npm run test:db` suma 1 archivo / 3 tests DB).
- `npm run build` → exit 0 (contracts → API → evals → web).
- `npm run evals:check` → exit 0; dev/holdout `status=passed`, 4 umbrales `pass`, golden JSON/Markdown `match`, negativos `rejected=8/8`, `result=passed` (fixtures herméticos; no es veredicto real).
- `npm run test -w @brief-a-tickets/evals -- test/tooling/evals-real-workflow.spec.ts` → exit 0; 1 archivo / 4 tests (actualizado en la ronda de review para 9 pasos con preflight).
- `npm run db:deploy && npm run test:db` con `DATABASE_URL`/`DIRECT_URL`/`EVAL_DATABASE_URL` exportadas al PostgreSQL local de test (base `brief_a_tickets_evals` en `127.0.0.1:55432`, credenciales locales de test no transcritas; PostgreSQL 18.7 + pgvector 0.8.1): exit 0; `No pending migrations to apply.`; API 8 archivos / 130 tests; evals DB 1 archivo / 3 tests; conteo final `DocumentChunk` = `0`.

### Ausencias e integridad verificadas

- `evals/holdout.manifest.json` ausente.
- `.sealed/` ausente (sin `.sealed/holdout.json`).
- `evals/reports/` ausente; sin informes reales.
- `apps/api/.cache/embeddings` ausente.
- `git status` en el cierre local: solo untracked preexistentes `.audit/` y `scripts/w2-deploy-wizard.sh` (intactos) más los archivos del ticket 13 (`CONSTRAINTS.md` y los cuatro archivos nuevos de `verification/evidence/evals/`); luego el cierre se commiteó en `3a8672a`. Los cambios de `evals/`, workflow, `knip.json`, `.scratch/SPRINT.md` y evidencia se commitearon en `1f08327`; la ronda de seguimiento mantiene intactos `.audit/` y `scripts/w2-deploy-wizard.sh`.
- Diff de `CONSTRAINTS.md`: solo cambios de encabezado, intro, notas, `Checked by`, estado, fecha y nota de revisión; valores 100/100/≥85/100 sin cambios; sin otras filas/reglas tocadas.
- Escaneo local de secretos/patrones en `evals/briefs`, `evals/prompt-injection`, `evals/fixtures` y `verification/evidence/evals` sin hallazgos (gitleaks no está instalado en local; `secret-scan` de CI queda para el PR).
- Checklist del ticket 13 verificada: entregables creados y enlazados, estados/links de tickets 01–12 presentes.

## 3. Pendientes pre-merge y post-merge

- **Antes del merge (lead/dueño):** pushear `slice/evals` (cierre local `3a8672a`, fixes `1f08327` y ronda de seguimiento) y actualizar PR #20 con CI verde (`checks` con `evals:check` debajo de `build`, `db-tests`, `secret-scan`, `dependency-review`) y tiempo real del job/paso `checks` <30 s; revisión del dueño de `CONSTRAINTS.md` y evidencia; merge squash a `main` y sincronización de `staging` según WORKFLOW. La re-revisión de `@code-review` no reportó hallazgos serios (los fixes de la primera pasada están en `code-review-fixes.md`, commiteados en `1f08327`; 2 menores se corrigen en esta ronda de seguimiento).
- **Después del merge (dueño/lead):** `.sealed/holdout.json` y generación/verificación de `evals/holdout.manifest.json` real; calibración de la grilla `chunk {300,500,800} × top-k {3,5,8}` con overlap 15 % sobre dev, tope USD 2 por corrida y tope total de calibración USD 2; `docs/adr/0006-chunk-size-top-k.md`; defaults `CHUNK_SIZE`/`CHUNK_OVERLAP`/`TOP_K` en código y `.env.example`; informes reales dev y hold-out en `evals/reports/` con veredicto de umbrales; workflow manual probado y evidencia `gh`/tiempo/artefacto; cierre de G3, actualización de `.scratch/SPRINT.md`, `@retro`, `/new` y planificación de `flujo-demo`.
- **G3 y `evals` NO cerrados.** No hay informe real, calibración, ADR-0006 ni defaults actualizados; este ticket no declara umbrales cubiertos ni verdes.

## 4. Decisiones, ambigüedades y qué debe verificar el lead

- Estado de los umbrales en `CONSTRAINTS.md`: se eligió `PENDIENTE DE VEREDICTO REAL` en las cuatro filas para distinguir comandos activos de veredicto inexistente; los valores numéricos no cambiaron. Si el lead prefiere otro texto de estado, es un ajuste documental sin cambio de valores.
- No se afirma revisión del dueño en `CONSTRAINTS.md` más allá de dejarla pendiente en el PR; si el dueño ya aprobó en el PR, actualizar la nota.
- `coverage.md` cita los nombres reales de tests y la evidencia local; cualquier cambio posterior en tests o archivos debe reflejarse en la matriz.
- Ticket 13 marcado `Status: done` por el lead tras verificar el diff, `CONSTRAINTS.md` y la evidencia local; el cierre local no actualizó `.scratch/SPRINT.md` ni cerró G3 ni hizo merge. La ronda de fixes de `@code-review` actualiza `.scratch/SPRINT.md` con el estado local y los pendientes; G3 sigue abierto y no hubo merge.
- El lead debe verificar además en CI/PR: pushear la rama y actualizar PR #20, leer tiempo real de `checks` en CI, obtener revisión del dueño y recién entonces mergear y coordinar la calibración/evals reales post-merge. La re-revisión de `@code-review` no reportó hallazgos serios (2 menores corregidos en esta ronda de seguimiento); los fixes de la primera pasada están commiteados en `1f08327`.

## 5. Verificación del lead (cierre local y ronda de review)

- En el cierre local (commiteado en `3a8672a`), el lead revisó `CONSTRAINTS.md`, `coverage.md` (72/72 User Stories, 9/9 subsecciones, 4/4 seams, 10/10 riesgos, 13/13 invariantes), `g3-checklist.md` y `ticket-13-checks.txt`: los valores de umbral siguen exactamente 100/100/≥85/100 y no se declara ningún veredicto real ni cierre de G3/`evals`; el checklist separa local, pre-merge y post-merge correctamente. Las salidas originales de los checks del cierre local están en `ticket-13-checks.txt`.
- En la ronda de fixes de `@code-review` sobre `3a8672a`, commiteada en `1f08327`, las salidas locales reales están en `verification/evidence/evals/code-review-fixes-checks.txt` (typecheck, lint, boundaries, deadcode, build, tests, `evals:check` con golden sin cambios, workflow estático, preflight CLI y `db:deploy && test:db` con PostgreSQL/pgvector local, `DocumentChunk` final 0). **La corrida final de verificación del lead se captura en la sección final agregada de `verification/evidence/evals/ticket-13-checks.txt`** (incluidos checks canónicos y `npm run db:deploy && npm run test:db` sobre el árbol integrado).
- **Pendiente explícito:** push de la rama y actualización de PR #20 con CI verde y tiempo real del job `checks` <30 s, revisión del dueño, merge squash; post-merge: Hold-out real/manifiesto, calibración 9 combinaciones con topes, ADR-0006, defaults, informes reales dev/hold-out con veredicto, workflow manual, cierre G3/tablero, `@retro`, `/new`. No se ejecutó `evals:real`, calibración, deploy, smoke, fetch/bench ni llamada real a OpenRouter.
