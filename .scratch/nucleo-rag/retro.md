# Retrospectiva de cierre — slice `nucleo-rag` (gate G2) — 30-dic-2026

Formato: **A — Start / Stop / Continue (Empezar / Parar / Continuar)**.

**Estado del gate:** G2 **evidencia completa, pendiente de aprobación del dueño**. `nucleo-rag` **no** se marca Hecha; la aprobación final es del dueño.

## Desempeño de la slice

- **Objetivo:** entregar la API de ingesta pgvector, recuperación por similitud coseno y generación estructurada con citas verificadas, y dejar G2 con evidencia real completa. El objetivo técnico se alcanzó; la aprobación del gate queda pendiente del dueño.
- **Comprometido / completado:** 1 slice, **14 de 14 tickets** `Status: done`. Cierre técnico con PRs [#10](https://github.com/Samyproto28/brief-a-tickets/pull/10) a [#16](https://github.com/Samyproto28/brief-a-tickets/pull/16) mergeados con squash y PR [#17](https://github.com/Samyproto28/brief-a-tickets/pull/17) de evidencia documental. Los PRs y los runs de `main`/`staging` quedaron con `checks`, `db-tests`, `secret-scan` y `dependency-review` verdes en PRs (`dependency-review` se omite en push por diseño).
- **Tests actuales:** API **26 archivos / 265 tests** + web **1 archivo / 2 tests** (`npm test`) y DB **7 archivos / 129 tests** (`npm run test:db`) sobre PostgreSQL 18.7 + pgvector 0.8.1 descartable. Crecimiento desde el cierre local del ticket 14 (API 222, DB 55): **+43 tests de API y +74 tests de DB**.
- **Interrogate:** 6 rondas de `@pstack-interrogate` (4 adversarios + lead); **22 hallazgos probados cerrados** (F1–F11, N1–N5, R3-1–R3-3, R4-1/R4-2, R5-1) y **ronda 6 con 0 hallazgos nuevos/abiertos**.
- **Evidencia de gate:** [g2-checklist.md](../../verification/evidence/nucleo-rag/g2-checklist.md), [interrogate.md](../../verification/evidence/nucleo-rag/interrogate.md), informes de fixes `interrogate*-fixes.md`/`*-checks.txt`, [api-smoke.json](../../verification/evidence/nucleo-rag/api-smoke.json) y salidas de producción [prod-health.json](../../verification/evidence/nucleo-rag/prod-health.json), [prod-status.json](../../verification/evidence/nucleo-rag/prod-status.json) y [prod-admin-ingest.txt](../../verification/evidence/nucleo-rag/prod-admin-ingest.txt).
- **Bloqueadores resueltos:**
  - Benchmark del modelo local: opciones A/A2/A3/A4 fallidas por RSS pico (447.73, 422.06, 408.41, 404.04 y 402.96 MB); opción B con `ibm-granite/granite-embedding-97m-multilingual-r2` aprobada y verde: RSS 391.27 MB <= 400 MB y carga + primer embedding 17.898,88 ms <= 30.000 ms.
  - Recuperación HNSW tras reingesta, concurrencia/atomicidad de ingesta, límites de bind variables y lotes, parsing estricto de bodies/headers del admin y validación de vectores float32 contra pgvector.
  - Evidencia obsoleta en checklist/tablero (`PR #10 draft`, tests 222/55, estados "pendientes"/"NO alcanzado") corregida con hechos verificados con `gh` en el PR #17.
  - Verificación real de staging y producción con flags apagadas en `api-prod`, `api-staging` con `fake`/`fake`, y confirmación del dueño de que `api-prod` no tiene claves de proveedor y las cuatro flags siguen en `false`.

## Temas clave

1. **La secuencia canónica de alto riesgo funcionó y mantuvo producción apagada.** Merge con flags apagadas → interrogate post-merge → fixes con repro/tests → habilitar staging con proveedores falsos → smoke y verificación de producción. No se ejecutaron llamadas reales a OpenRouter ni se cargaron claves en producción; la aprobación del dueño sigue siendo el último paso.
2. **El interrogate encontró defectos reales, pero seis rondas reflejan parches por caso en dos bordes.** 8 de los 22 hallazgos estuvieron en el parsing HTTP del admin (F6, F7, F8, N3, N4, R3-2, R4-2, R5-1: charset, `Content-Type` obs-text, framing, `Content-Encoding`, orden de guardas y límites) y 4 en la validación numérica de vectores contra pgvector (F11, N1, R3-1, R4-1: ceros, overflow/underflow float32, norma², redondeo decimal y FMA). Cada ronda cerró el caso reportado, pero las variantes adyacentes de la misma clase aparecieron en la ronda siguiente. La lección es cerrar la **clase de equivalencia completa** con una matriz de cierre y centralizar la validación en un único módulo/borde antes de re-interrogar.
3. **La evidencia en archivos y los informes preservados funcionaron; la actualización del gate llegó tarde.** Los smoke/prod se guardaron saneados (sin secretos ni URLs de DB reales), los informes de ronda se preservaron `interrogate-round1.md`–`interrogate-round5.md` + `interrogate.md`, y las salidas reales de tests/checks quedaron enlazadas. En cambio, la checklist y la nota de gate del interrogate mantuvieron estados viejos mientras la evidencia avanzaba; el PR #17 tuvo que corregirlos. La lección es actualizar checklist y tablero en la **misma sesión** en que se captura la evidencia final.
4. **La fricción de entorno fue acotada y conocida.** `.audit/` y `scripts/w2-deploy-wizard.sh` siguieron sin trackear durante toda la slice (carry-over de `fundaciones`); los tests de DB exigieron PostgreSQL/pgvector local descartable y limpieza de base; no se tocaron `.env*`, `.gitleaks*` ni secretos; la calidad del modelo y OpenRouter real quedan para `evals`/G3.

## Continuar / Parar / Empezar

- **Continuar:** chats nuevos por etapa; secuencia canónica de alto riesgo con flags apagadas; CI hermética con `checks`, `db-tests`, `secret-scan` y `dependency-review`; evidencia real enlazada y saneada; informes de fixes con repro, test de regresión, control agregado y salidas de checks; tablero como fuente de verdad; no marcar gates ni slices sin aprobación del dueño.
- **Parar:** parchear solo el caso reportado cuando el borde tiene variantes adyacentes (parsing/headers o vectores/números); dejar la checklist y el tablero con estados obsoletos cuando la evidencia ya existe; tocar informes locales para hacer pasar Prettier (usar exclusión exacta) o incluir URLs de DB/secretos en evidencia; pedir o ejecutar deploy con flags encendidas antes del gate.
- **Empezar:** aplicar la regla de cierre de clase de equivalencia en fixes de `@pstack-interrogate` (matriz de cierre + validación centralizada); actualizar checklist y tablero en la misma sesión que la evidencia final; definir la convención para `scripts/w2-deploy-wizard.sh`/`.audit/` antes de `lanzamiento`; considerar un chequeo automático de evidencia saneada (sin URLs de DB, tokens ni `.env*`) para las próximas slices.

## Candidatos de cambio de entorno por severidad

| Orden | Candidato | Estado | Detalle |
| --- | --- | --- | --- |
| 1 | **A — Cierre de clase de equivalencia en fixes de `@pstack-interrogate` y actualización de gate en la misma sesión** | **Aplicado en este cierre** | Regla agregada a `AGENTS.md`: en fixes de interrogate sobre parsing/headers/charset/framing/encoding o vectores/números, cerrar la clase de equivalencia con matriz/repro y centralizar la validación antes de re-interrogar; actualizar checklist y tablero en la misma sesión que la evidencia final. Ataca las 6 rondas y la evidencia obsoleta del PR #17. |
| 2 | **B — Convención para `scripts/w2-deploy-wizard.sh` y `.audit/`** | Pendiente (carry-over de `fundaciones`) | Siguen sin trackear y aparecen en cada `git status`. Definir ubicación ignorada o exclusión local documentada antes de `lanzamiento`/W3; no se tocaron en este cierre. |
| 3 | **C — Chequeo automático de evidencia saneada** | Pendiente, prioridad media | Hoy la ausencia de secretos/URLs de DB en evidencia nueva se verifica con `grep` manual. Un script/CI de solo lectura para `verification/evidence/` reduciría el riesgo de fuga en las próximas slices. |
| 4 | **D — Promover matrices de cierre a regresiones permanentes en `endurecimiento-demo`** | Pendiente, prioridad media | Los repros de HTTP/vectores quedaron en worktrees locales; conviene que los bordes críticos queden como tests de regresión versionados en la slice de endurecimiento sin ampliar el alcance de `nucleo-rag`. |

## Ya resueltos (sin acción pendiente de código)

- Benchmark del modelo local con opción B aprobada por el dueño y `passed=true`; contratos, dimensión 384, migración/esquema/índice y umbrales 400 MB / 30.000 ms sin cambios.
- HNSW tras churn, ingesta concurrente atómica, lotes de inserts y prune parametrizado con `text[]`.
- Parsing estricto de bodies/headers del admin y validación de vectores float32/pgvector en los módulos/bordes correspondientes, con tests de regresión.
- Smoke de staging (`api-smoke.json`: 4 documentos/108 chunks idempotentes, 5 tickets/5 citas reales/5 fuentes, admin ingest 404) y verificación de producción (`prod-health.json` 200, `prod-status.json` flags `false`, `prod-admin-ingest.txt` 404).
- Checklist G2 y tablero actualizados con hechos verificados; informes de interrogate versionados y `.prettierignore` con exclusiones exactas.

## Acciones prioritarias

| Prioridad | Acción | Responsable | Fecha | Métrica de éxito |
| --- | --- | --- | --- | --- |
| 1 | Aplicar en `AGENTS.md` la regla de cierre de clase de equivalencia para fixes de interrogate (parsing/headers o vectores/números) y la actualización de checklist/tablero en la misma sesión de evidencia | Agente | 30-dic-2026 | Regla presente en `AGENTS.md`; el próximo fix de interrogate de un borde incluye matriz de cierre y validación centralizada en la misma ronda, y la checklist no conserva estados obsoletos. |
| 2 | Definir la convención para `scripts/w2-deploy-wizard.sh` y `.audit/` antes de `lanzamiento`/W3 | Agente / dueño | Antes de `lanzamiento` | `git status --short` queda limpio o solo con rutas ignoradas documentadas; el ruido de archivos locales no se repite en cada cierre. |
| 3 | Evaluar un chequeo de solo lectura de evidencia saneada (sin URLs de DB, tokens ni `.env*`) para `verification/evidence/` | Agente | Antes de `endurecimiento-demo` | Un comando o job falla si una evidencia nueva contiene secreto o URL de DB; las evidencias actuales pasan sin excepciones. |

## Carry-over de la retro anterior (`fundaciones`)

- Guardrail de `.env*` y limpieza en `AGENTS.md` — **Done**: presente y respetado en `nucleo-rag`; no se tocaron `.env*`, `git clean` destructivo ni secretos.
- Dependabot solo minor/patch — **Done**: `.github/dependabot.yml` con grupos minor/patch e `ignore` de majors; PR #7 mergeado.
- Guía de W2/smoke con Deployment Protection de Vercel y log JSON de Render opcional — **Parcial**: el smoke de `nucleo-rag` no dependió de logs de Render ni de SSO, pero no hay un cambio documental explícito en `WORKFLOW.md` que cierre la guía; sigue como pendiente menor para W3/lanzamiento.
- Convención para `scripts/w2-deploy-wizard.sh` — **No iniciado**: sigue sin trackear; se retoma en la acción prioritaria 2.
- Convención de JSON crudo de evidencia excluido de Prettier — **En uso**: cada informe `interrogate*.md` se excluyó por ruta exacta en `.prettierignore` sin modificarlo; se mantiene el patrón.
- `@pstack-arena` vs `@pstack-interrogate` — **Done en la práctica**: se usó `@pstack-interrogate` para el diff de `nucleo-rag`; no hubo confusión en las rondas.

## Nota de gate

Esta retrospectiva no cambia el estado del gate: **G2 sigue pendiente de aprobación del dueño** y `nucleo-rag` no se marca Hecha. El único ítem abierto de [g2-checklist.md](../../verification/evidence/nucleo-rag/g2-checklist.md) es la revisión/aprobación del dueño; tras ella, cerrar con `/new` y continuar con `evals`/G3.
