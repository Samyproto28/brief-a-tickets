# Checklist de gate G2 — `nucleo-rag`

Fecha de verificación: 2026-12-30
Rama de evidencia: `docs/nucleo-rag-g2-evidence`
Base en `main`: `8a55e0a5e355af6f2abdcab89b43366244fea0b2`

**Estado del gate: G2 evidencia completa, pendiente de aprobación del dueño.** La aprobación final es del dueño; este archivo no declara G2 aprobado ni marca `nucleo-rag` como Hecha. Solo se marcan los ítems con evidencia real enlazada; la aprobación del dueño queda abierta.

## PRs mergeados y CI

PRs de `nucleo-rag` mergeados a `main` (squash) de #10 a #16; todos con `checks`, `db-tests`, `secret-scan`, `dependency-review`, `Vercel` y `Vercel Preview Comments` en `SUCCESS`:

| PR                                                            | Título                                                  | Merge en `main`                            | Checks del PR                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------- |
| [#10](https://github.com/Samyproto28/brief-a-tickets/pull/10) | docs(nucleo-rag): spec, architecture and tickets        | `6aad105df7415ee44c7a3a44322d3e61a40aa1aa` | `checks`, `db-tests`, `secret-scan`, `dependency-review` verdes |
| [#11](https://github.com/Samyproto28/brief-a-tickets/pull/11) | fix(api): address nucleo-rag code review follow-ups     | `84386a57ff06b4a851ee93d45f2e4fb71fd73157` | `checks`, `db-tests`, `secret-scan`, `dependency-review` verdes |
| [#12](https://github.com/Samyproto28/brief-a-tickets/pull/12) | fix(api): resolve nucleo-rag interrogate findings       | `d3eda99e6dc3ffdc9e85349966ca436321cf902c` | `checks`, `db-tests`, `secret-scan`, `dependency-review` verdes |
| [#13](https://github.com/Samyproto28/brief-a-tickets/pull/13) | fix(api): close nucleo-rag round-2 interrogate findings | `35ac82af56285d8aade77bf831a12a7b55b09820` | `checks`, `db-tests`, `secret-scan`, `dependency-review` verdes |
| [#14](https://github.com/Samyproto28/brief-a-tickets/pull/14) | fix(api): close nucleo-rag round-3 interrogate findings | `98c9dffafecc540f66f1b1f0edffa9073bfe0ba5` | `checks`, `db-tests`, `secret-scan`, `dependency-review` verdes |
| [#15](https://github.com/Samyproto28/brief-a-tickets/pull/15) | fix(api): close nucleo-rag round-4 interrogate findings | `d3f465add8d1b1dfb830b2ce8acc68dd2e63aac0` | `checks`, `db-tests`, `secret-scan`, `dependency-review` verdes |
| [#16](https://github.com/Samyproto28/brief-a-tickets/pull/16) | fix(api): close nucleo-rag round-5 interrogate finding  | `8a55e0a5e355af6f2abdcab89b43366244fea0b2` | `checks`, `db-tests`, `secret-scan`, `dependency-review` verdes |

Runs de CI en `main` posteriores a cada merge, verificados con `gh run view`:

| Run de `main`                                                                          | SHA       | `checks`                                                                                            | `db-tests`                                                                                          | `secret-scan`                                                                                       | `dependency-review` |
| -------------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------- |
| [52643809092](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52643809092) | `6aad105` | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52643809092/job/162911893470) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52643809092/job/162911893486) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52643809092/job/162911893424) | skipped (solo PR)   |
| [52650096218](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52650096218) | `84386a5` | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52650096218/job/162932981674) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52650096218/job/162932981596) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52650096218/job/162932981201) | skipped (solo PR)   |
| [52661116763](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52661116763) | `d3eda99` | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52661116763/job/162969423468) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52661116763/job/162969423830) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52661116763/job/162969423951) | skipped (solo PR)   |
| [52672958443](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52672958443) | `35ac82a` | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52672958443/job/163008386380) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52672958443/job/163008386783) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52672958443/job/163008386658) | skipped (solo PR)   |
| [52685659803](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52685659803) | `98c9dff` | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52685659803/job/163050028394) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52685659803/job/163050028826) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52685659803/job/163050028845) | skipped (solo PR)   |
| [52797553613](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52797553613) | `d3f465a` | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52797553613/job/163426447936) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52797553613/job/163426448419) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52797553613/job/163426448431) | skipped (solo PR)   |
| [52806679993](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52806679993) | `8a55e0a` | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52806679993/job/163457608183) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52806679993/job/163457608350) | [success](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52806679993/job/163457608059) | skipped (solo PR)   |

`dependency-review` corre solo en `pull_request` según `.github/workflows/ci.yml`; por eso figura `skipped` en los pushes a `main` y quedó en `SUCCESS` en cada uno de los PRs #10–#16. Los runs de `main` tienen `checks`, `db-tests` y `secret-scan` en `success`. `staging` quedó sincronizada con `main` en `8a55e0a` al cerrar el PR #16.

## Tests actuales

| Comando           | Resultado real                                                                                                                            | Evidencia                                                                                                                                                                                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`        | exit 0; API 26 archivos / 265 tests; web 1 archivo / 2 tests; contracts sin tests; hermético sin DB, red, claves reales ni modelo local   | [interrogate.md](interrogate.md) (baseline del lead en `8a55e0a`), [interrogate-r5-fixes-checks.txt](interrogate-r5-fixes-checks.txt) y job `checks` del run de `main` [52806679993](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52806679993/job/163457608183)   |
| `npm run test:db` | exit 0; 7 archivos / 129 tests con proveedores falsos sobre PostgreSQL 18.7 + pgvector 0.8.1 descartable (base eliminada, conteo final 0) | [interrogate.md](interrogate.md) (baseline del lead en `8a55e0a`), [interrogate-r5-fixes-checks.txt](interrogate-r5-fixes-checks.txt) y job `db-tests` del run de `main` [52806679993](https://github.com/Samyproto28/brief-a-tickets/actions/runs/52806679993/job/163457608350) |

Evidencia de cierre de hallazgos con tests de regresión y checks reales: [interrogate-fixes.md](interrogate-fixes.md) y [interrogate-fixes-checks.txt](interrogate-fixes-checks.txt) (F1–F11), [interrogate-r2-fixes.md](interrogate-r2-fixes.md) y [interrogate-r2-fixes-checks.txt](interrogate-r2-fixes-checks.txt) (N1–N5), [interrogate-r3-fixes.md](interrogate-r3-fixes.md) y [interrogate-r3-fixes-checks.txt](interrogate-r3-fixes-checks.txt) (R3-1–R3-3), [interrogate-r4-fixes.md](interrogate-r4-fixes.md) y [interrogate-r4-fixes-checks.txt](interrogate-r4-fixes-checks.txt) (R4-1/R4-2) e [interrogate-r5-fixes.md](interrogate-r5-fixes.md) y [interrogate-r5-fixes-checks.txt](interrogate-r5-fixes-checks.txt) (R5-1). La evidencia histórica por ticket (01–14) sigue en la carpeta de la slice.

## `@pstack-interrogate` ronda 6

- [x] **Ronda 6 cerrada sin hallazgos nuevos/abiertos.** Informe en [interrogate.md](interrogate.md), ejecutado sobre `git diff nucleo-rag-start..HEAD` (`6a2a7c9..8a55e0a`) en `main` = `8a55e0a5e355af6f2abdcab89b43366244fea0b2`: 4 adversarios independientes más el lead; 0 hallazgos conservados. R5-1 quedó cerrado y R4-1/R4-2, R3-1/R3-2/R3-3, N1–N5 y F1–F11 siguen cerrados sin regresiones; cada cierre tiene control agregado y tests/regresiones enlazados arriba. Los informes anteriores se preservaron como [interrogate-round1.md](interrogate-round1.md), [interrogate-round2.md](interrogate-round2.md), [interrogate-round3.md](interrogate-round3.md), [interrogate-round4.md](interrogate-round4.md) e [interrogate-round5.md](interrogate-round5.md). La nota de gate de `interrogate.md` se escribió antes del smoke y de la verificación de producción, que se registran abajo.

## Smoke de API en staging

- [x] **Smoke de staging verde y guardado en [api-smoke.json](api-smoke.json)** (`checkedAt=2026-12-30T20:35:27.640Z`):
  - `GET /health` → 200 `{db:"ok",pgvector:true}` (`attempts=1`, `elapsedMs=542`).
  - `GET /api/status` → 200 `generationEnabled=true`, `demoKeyEnabled=true`, `byokEnabled=false`.
  - Ingesta `npm run ingest -w apps/api -- --source corpus/music-saas` dos veces contra staging: ambas corridas exit 0 con `documents=4`, `chunks=108`, `DocumentChunk=108` y `distinctChunkIds=108`; `countAfterRun1=108`, `countAfterRun2=108`, `countsEqual=true`, `idempotency.valid=true`; fuentes 27/22/31/28 chunks.
  - `POST /api/generations` con el brief de liquidación de regalías → 200, `schemaValid=true`, 5 tickets, 5 citas, 5 fuentes; `allCitationChunkIdsInSources=true`, `allCitationQuotesExactSourceSubstrings=true`, `allSourcesMatchStagingDocumentChunkRows=true`; `meta.promptVersion="nucleo-rag-v1"`, `model="google/gemma-4-26b-a4b-it:free"`, `retrievedChunkCount=5`, `repairAttempts=0`.
  - `POST /api/admin/ingest` → 404 `{"error":{"code":"NOT_FOUND","message":"Not found"}}` (`adminIngest.valid=true`).
  - El dueño confirma que `api-staging` usa `LLM_PROVIDER=fake` y `EMBEDDINGS_PROVIDER=fake` (`fake`/`fake`), con `GENERATION_ENABLED=true`, `DEMO_KEY_ENABLED=true`, `BYOK_ENABLED=false` y `ADMIN_INGEST_ENABLED=false`; sin claves reales.

## Verificación de producción

- [x] **Producción verificada con flags apagadas y sin claves de proveedor cargadas.** Salidas reales saneadas:
  - [prod-health.json](prod-health.json): `GET /health` → 200 `{db:"ok",pgvector:true}` (`checkedAt=2026-12-30T20:35:58.628Z`, `elapsedMs=14689`).
  - [prod-status.json](prod-status.json): `GET /api/status` → 200 `generationEnabled=false`, `demoKeyEnabled=false`, `byokEnabled=false` (`valid=true`).
  - [prod-admin-ingest.txt](prod-admin-ingest.txt): `POST /api/admin/ingest` → 404 `{"error":{"code":"NOT_FOUND","message":"Not found"}}` (`timestamp_utc=2026-12-30T20:35:59.831Z`).
  - El dueño confirma que `api-prod` no tiene claves de proveedor cargadas y que las cuatro flags (`GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED` y `ADMIN_INGEST_ENABLED`) siguen en `false`; que `api-staging` usa `fake`/`fake`; y que tests/staging no usan claves reales.

## Checklist G2

- [x] **PR mergeado con `checks` (typecheck, lint, boundaries, deadcode, test, build), `db-tests`, `secret-scan` y `dependency-review` verdes.** PRs #10–#16 mergeados a `main` con los cuatro checks en `SUCCESS`; runs de `main` con `checks`, `db-tests` y `secret-scan` en `success` y `dependency-review` `skipped` solo por estar limitado a `pull_request` (ver tablas de arriba). `main` y `staging` en `8a55e0a`.
- [x] **Tests de contrato (fake y HTTP simulado con 429/500/timeout/parcial), verificador de citas, chunker, inyección de prompt, endpoint admin y recuperación SQL verdes con salidas en la evidencia.** API 26 archivos / 265 tests + web 1 archivo / 2 tests (`npm test`) y 7 archivos / 129 tests (`npm run test:db`), con enlaces en "Tests actuales".
- [x] **`@pstack-interrogate` post-merge sin hallazgos probados abiertos, informe en `verification/evidence/nucleo-rag/interrogate.md` y control agregado por cada hallazgo.** Ronda 6 con cero hallazgos; F1–F11, N1–N5, R3-1–R3-3, R4-1/R4-2 y R5-1 cerrados con controles y tests de regresión enlazados.
- [x] **Smoke de API en staging guardado en `verification/evidence/nucleo-rag/api-smoke.json`: ingesta idempotente, generación válida con citas reales y fuentes resueltas por servidor, y `POST /api/admin/ingest` → 404.** Resultados y enlace arriba.
- [x] **`GET /api/status` en producción devuelve `generationEnabled=false` y `POST /api/admin/ingest` en producción responde 404; sin claves reales usadas en tests ni en staging.** Resultados, archivos y confirmación del dueño arriba (`api-prod` sin claves de proveedor y cuatro flags en `false`; `api-staging` `fake`/`fake`).
- [x] **Tablero actualizado.** `.scratch/SPRINT.md` registra "G2 evidencia completa, pendiente de aprobación del dueño" sin marcar `nucleo-rag` como Hecha.
- [x] **Retrospectiva de cierre registrada.** `.scratch/nucleo-rag/retro.md` con desempeño, temas clave, acciones priorizadas y cambio de entorno aplicado en `AGENTS.md` (cierre de clase de equivalencia en fixes de interrogate y actualización de checklist/tablero en la misma sesión de evidencia).
- [ ] **Pendiente — aprobación del dueño de G2 y cierre.** El dueño revisa esta checklist y la evidencia enlazada y decide; hasta su aprobación G2 no se declara aprobado ni `nucleo-rag` Hecha. Tras la aprobación, cerrar con `/new` y continuar con `evals`/G3 según `WORKFLOW.md §9.5`.
