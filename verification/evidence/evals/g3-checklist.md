# Checklist G3 — separación de evidencia local, pre-merge y post-merge

- **Fecha:** 2026-12-31
- **Slice:** `evals`
- **Rama:** `slice/evals` (base `evals-start`; cierre local commiteado en `3a8672a` con tickets 01–13 `Status: done`; fixes de `@code-review` commiteados en `1f08327`; re-revisión sin hallazgos serios y 2 menores corregidos en ronda de seguimiento; rama local 14 commits adelante de `origin/slice/evals`, sin push)
- **Estado:** **G3 NO está cerrado. `evals` NO está cerrada.** Este documento solo separa lo verificado en local de lo que queda para antes y después del merge. No declara umbrales cubiertos ni verdes y no promete un veredicto real que todavía no existe.
- **Evidencia local:** `verification/evidence/evals/ticket-13-checks.txt`, `ticket-13-review.md`, `code-review-fixes.md`, `code-review-fixes-checks.txt`, `coverage.md` y `ticket-01..12-{checks,review}.*`.
- **Cobertura:** `coverage.md` (72/72 User Stories, 9/9 subsecciones de Implementation Decisions, 4/4 seams, 10/10 riesgos, 13/13 invariantes).
- **Hecho NO ejecutado en este build:** no se ejecutó calibración, `evals:real`, workflow manual, `gh`, deploy, smoke, `embeddings:fetch`, bench ni llamada real a OpenRouter; no se creó `.sealed/`; no hay `evals/holdout.manifest.json` real; no hay informes reales en `evals/reports/`; no existe `docs/adr/0006-chunk-size-top-k.md`; no se cambiaron defaults de `CHUNK_SIZE`/`CHUNK_OVERLAP`/`TOP_K` (siguen 500/75/5); no se tocó `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, umbrales, flags, migraciones, producto, contratos ni ADRs. El tablero `.scratch/SPRINT.md` se actualizó en esta ronda de fixes para reflejar el estado local y los pendientes; G3 sigue abierto.
- **Sin claim local de duración:** no se afirma ni se mide localmente que `evals:check` tarde menos de 30 s; no hay aserción temporal. El tiempo del job/paso `checks` se evidencia con la corrida real del PR en CI y queda pendiente en la sección (b).

## (a) Verificado en local (evidencia real capturada)

### Comandos canónicos y resultados

Salidas reales completas y saneadas del cierre local en `verification/evidence/evals/ticket-13-checks.txt` (capturado pre-commit sobre base `5f463c7`; luego commiteado en `3a8672a`) y de la ronda de fixes de `@code-review` en `verification/evidence/evals/code-review-fixes-checks.txt` (capturado sobre `3a8672a` y commiteado en `1f08327`). Entorno: Node v24.24.0, npm 11.21.3; `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` para `npm ci`; PostgreSQL 18.7 + pgvector 0.8.1 local en `127.0.0.1:55432`, base `brief_a_tickets_evals`; `DATABASE_URL`, `DIRECT_URL` y `EVAL_DATABASE_URL` exportadas en el shell al PostgreSQL local de test; sin proveedores reales, sin red externa, sin modelo local ONNX.

- [x] `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci` → exit 0; 624 paquetes, 0 vulnerabilidades; lockfile sin cambios en el cierre local (el bloque del workspace `evals` en `package-lock.json` se creó en el ticket 02 y el ticket 11 agregó una línea `@prisma/client` devDependency).
- [x] `npm run typecheck` → exit 0 (contracts, API, web, evals).
- [x] `npm run lint` → exit 0 (ESLint + Prettier, "All matched files use Prettier code style!").
- [x] `npm run boundaries` → exit 0; 0 violaciones (224 módulos, 853 dependencias en el cierre local; 226 módulos, 869 dependencias en la ronda de fixes de review).
- [x] `npm run deadcode` → exit 0; sin exports muertos; solo 2 hints preexistentes de configuración (`.agents/**`, `.prisma`).
- [x] `npm test` → exit 0; cierre local: API 30 archivos / 292 tests, web 1 archivo / 2 tests, evals 34 archivos / 301 tests (unit/integration/tooling, sin DB); hermético, sin red, DB, claves ni ONNX. La ronda de fixes de review re-ejecuta `npm test` con evals 35 archivos / 321 tests; `npm run test:db` suma el archivo DB 1 / 3 tests (total specs: 35 archivos / 304 en el cierre local y 36 archivos / 324 tras los fixes; ver `code-review-fixes-checks.txt`).
- [x] `npm run build` → exit 0 (contracts → API → evals → web).
- [x] `npm run evals:check` → exit 0; dev y holdout `status=passed` con los 4 umbrales `pass`; golden JSON/Markdown `match`; negativos `rejected=8/8`; `result=passed` (fixtures herméticos; no es veredicto real). Re-ejecutado tras los fixes de review con golden sin cambios.
- [x] `npm run test -w @brief-a-tickets/evals -- test/tooling/evals-real-workflow.spec.ts` → exit 0; 1 archivo / 4 tests (trigger único `workflow_dispatch`, inputs exactos, environment `evals`, secretos/vars exactos, concurrencia 1, timeout 20, 9 pasos con preflight antes de `embeddings:fetch`/`db:deploy`/`evals:real`, env/args del preflight y upload).
- [x] `npm run db:deploy && npm run test:db` (env local PostgreSQL 18.7/pgvector 0.8.1, base `brief_a_tickets_evals`) → exit 0; `No pending migrations to apply.`; API 8 archivos / 130 tests; evals DB 1 archivo / 3 tests. Conteo final de `DocumentChunk` = `0` (verificado con consulta SQL en `ticket-13-checks.txt` y re-verificado en `code-review-fixes-checks.txt`).

### Ausencia, integridad y saneamiento

- [x] `evals/holdout.manifest.json` ausente.
- [x] `.sealed/` ausente (no existe `.sealed/holdout.json` ni contenido del Hold-out real).
- [x] `evals/reports/` ausente; no hay informes reales ni simulados en el repo.
- [x] `apps/api/.cache/embeddings` ausente.
- [x] `git status` durante el cierre local mostraba solo lo esperado: untracked preexistentes `.audit/` y `scripts/w2-deploy-wizard.sh` (no tocados) más los archivos del ticket 13; luego el cierre se commiteó en `3a8672a`. La ronda de fixes de `@code-review` se commiteó en `1f08327` sobre `3a8672a` y la ronda de seguimiento actual mantiene intactos `.audit/` y `scripts/w2-deploy-wizard.sh`; detalle en `code-review-fixes-checks.txt`.
- [x] `git diff` de `CONSTRAINTS.md` verifica que los valores numéricos de los umbrales siguen siendo 100/100/≥85/100 y que solo cambiaron encabezado, intro, notas, `Checked by`, estado, fecha y nota de revisión (detalle en `ticket-13-checks.txt`).
- [x] Fixtures, golden y evidencia sin secretos ni credenciales reales: escaneo local con patrones de claves/tokens/URLs con credenciales sobre `evals/briefs`, `evals/prompt-injection`, `evals/fixtures` y `verification/evidence/evals` sin hallazgos (gitleaks no está instalado en local; `secret-scan` de CI queda para el PR).
- [x] Ticket 13 revisado contra la spec, arquitectura y checklist: los entregables existen y los enlaces de evidencia resuelven (`coverage.md`, `g3-checklist.md`, `ticket-13-checks.txt`, `ticket-13-review.md`, tickets `01..12-checks/review`).
- [x] `CONSTRAINTS.md` activa los cuatro `Checked by` sin declarar umbrales cubiertos/verdes ni prometer veredicto; explicitan que veredictos reales dev/hold-out, calibración/ADR-0006, defaults y G3 quedan pendientes post-merge; `evals:check` activo en `checks`; `evals:real` manual con tope.
- [x] Revisión de alcance: sin cambios de producto fuera de la superficie eval/observer de tickets 01–12; la ronda de fixes de `@code-review` solo cambia `evals/`, `.github/workflows/evals-real.yml`, `knip.json`, evidencia/documentación y `.scratch/SPRINT.md`, sin tocar `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, umbrales, flags, migraciones, producto, contratos ni ADRs. El cierre local está commiteado en `3a8672a` y la ronda de fixes de review está commiteada en `1f08327`; la rama local queda 14 commits adelante de `origin/slice/evals`, sin push.
- [x] Fixes de `@code-review` aplicados sobre `3a8672a` (detalle en `code-review-fixes.md`): workflow preflight antes de DB/modelo/proveedor (CLI `evals:preflight` + `preflightRealEval` + paso en `evals-real.yml`), eventos de reparación sintetizados cuando la reparación se bloquea/falla antes de candidato, detección de Bearer tokens alfabéticos de ≥8 chars con guarda de prosa, `PROVIDER_ERROR` derivado de fallos de retrieval/proveedor en `failureReasons`, trim del brief igual al contrato de generación, resumen stdout enriquecido y saneado de `evals:real` y cableado real de `deps.repoRoot` para rutas por defecto. Tests nuevos/actualizados en evaluator, datasets, leak-detector, evaluate-brief, real-runner fake, real-cli, preflight-cli y workflow estático; golden sin cambios.

### Evidencia por ticket (referencia)

- Tickets 01–12: `ticket-01-checks.txt`/`ticket-01-review.md` … `ticket-12-checks.txt`/`ticket-12-review.md` (12/12 pares presentes).
- Ticket 13: `ticket-13-checks.txt`, `ticket-13-review.md`, `coverage.md` (este checklist se enlaza desde `ticket-13-review.md` y `coverage.md`).

## (b) Pendiente ANTES del merge (no ejecutado en este build)

Estos ítems los completa el lead/dueño sobre el PR; nada de esto se declara hecho por el ticket 13.

- [x] **`@code-review` limpio** con fixed point `evals-start` (un solo ref; spec `.scratch/evals/spec.md`), reporte de Standards y Spec sin hallazgos serios. Se ejecutó `@code-review` y sus hallazgos (1 serio, 5 menores/nit y documentación/evidencia) fueron corregidos con tests de regresión y commiteados en `1f08327` (detalle en `code-review-fixes.md` y `code-review-fixes-checks.txt`); la re-revisión en `1f08327` no reportó hallazgos serios y 2 menores se corrigieron en la ronda de seguimiento.
- [ ] **PR #20 draft actualizado y pusheado** con los cambios de `slice/evals` (tickets 01–13, cierre local `3a8672a` y fixes de review `1f08327`, más la ronda de seguimiento de 2 menores), cuerpo/estado actualizados y CI verde en los checks requeridos: `checks` (con el paso `npm run evals:check` después de `npm run build`), `db-tests`, `secret-scan` y `dependency-review` (solo PR). **El cierre local (`3a8672a`) y los fixes de review (`1f08327`) están commiteados en local y la rama está 14 commits adelante de `origin/slice/evals`, sin push; el PR #20 sigue pendiente de actualización/push y CI.**
- [ ] **Tiempo real del job/paso `checks` <30 s** medido en la corrida del PR en CI (evidencia: link del run/PR con el paso y su tiempo). Es el único evidencia válida para el requisito de <30 s; **no se usa duración local ni aserción temporal**.
- [ ] **Revisión del dueño** del PR, de `CONSTRAINTS.md` actualizado y de la evidencia; aprobación registrada.
- [ ] **Merge squash a `main`** con CI verde y sincronización de `staging` según WORKFLOW §9.5/§10.3 (el merge no lo hace este build). Solo después del merge se ejecuta la calibración/evals reales de la sección (c).

## (c) Pendiente DESPUÉS del merge (con dueño explícito)

Nada de esta sección se ejecutó; los artefactos correspondientes no existen todavía. Dueño: **dueño/lead** salvo que se indique otro.

- [ ] **Hold-out real**: el dueño crea `.sealed/holdout.json` (exactamente 3 Briefs etiquetados con el mismo esquema que los públicos; `.sealed/` ignorado por git) y el lead genera `evals/holdout.manifest.json` real con `npm run evals:holdout:write -- --holdout .sealed/holdout.json` y verifica con `evals:holdout:verify`. No se commitea contenido del Hold-out ni hash placeholder. Hoy ambos ausentes.
- [ ] **Calibración real**: grilla `chunk {300, 500, 800} × top-k {3, 5, 8}` (9 combinaciones) con solapamiento del 15 % sobre `--set dev`, tope por corrida USD 2.00 (`--max-budget-usd 2.00`) y tope total de calibración USD 2.00; detenerse si se alcanza el tope y registrar la tabla de resultados (esquema final/primer intento, estructural, citas etiquetadas con IC, sobrantes, inyección, latencia p50/p95, tokens, costo, combinaciones que pasan umbrales).
- [ ] **`docs/adr/0006-chunk-size-top-k.md`**: tabla de resultados, elección de chunk/top-k con justificación corrección/costo, `LLM_MODEL` fijado de dev y producción (nunca alias flotante), modelo local de embeddings `ibm-granite/granite-embedding-97m-multilingual-r2` de 384 dimensiones y costo cero, costo estimado por generación; si el modelo free no pasa, registrar el otro modelo fijado probado.
- [ ] **Defaults actualizados** de `CHUNK_SIZE`, `CHUNK_OVERLAP` (15 % del chunk elegido) y `TOP_K` en código (`GENERATION_DEFAULTS`/`env.ts`) y `.env.example`; sin cambiar UI ni comportamiento funcional; umbrales 100/100/≥85/100 intactos.
- [ ] **Informes reales dev y Hold-out** en `evals/reports/` (JSON + Markdown saneados): `--set dev --max-budget-usd 1.00` (10 Briefs + 3 inyección) y `--set holdout --holdout .sealed/holdout.json --max-budget-usd 1.00` (3 Briefs etiquetados sin revelar contenido, alias opacos); aplicar y reportar veredicto real de los cuatro umbrales y costo total ≤ tope. Si el Hold-out no está o no pasa, no inventar datos ni resultados.
- [ ] **Workflow manual probado**: ejecutar `.github/workflows/evals-real.yml` en `dev` (p. ej. `gh workflow run evals-real.yml -f set=dev -f max_budget_usd=1.00`) y guardar evidencia de `gh`, tiempo y artefacto; `set=holdout` en Actions falla cerrado por ausencia de `.sealed/holdout.json` y la corrida real de Hold-out se hace localmente. Sin ejecución real en este build.
- [ ] **Cierre G3 y tablero**: el dueño recorre la checklist G3 de `WORKFLOW.md §10.3`/§12.1 con la evidencia real, aprueba/rechaza y actualiza `.scratch/SPRINT.md` (estado, evidencia, próxima acción) en la misma sesión; **G3 no está cerrado** por este ticket.
- [ ] **`@retro` y `/new`** al cerrar la slice; **planificación de la slice siguiente** (`flujo-demo` según `WORKFLOW.md`) recién con G3 verde.
- [ ] **Evidencia de gate** enlazada desde `.scratch/SPRINT.md`: `evals/reports/`, `docs/adr/0006-chunk-size-top-k.md`, check `checks` del PR con tiempo, diff de defaults y `verification/evidence/evals/` (sin secretos ni contenido del Hold-out).
