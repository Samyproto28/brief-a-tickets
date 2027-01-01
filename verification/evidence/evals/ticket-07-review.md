# Ticket 07 — revisión de informes, fugas, inyección y escritura atómica

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `62d3521`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: tipos de dominio del informe y del check report, sanitización por allowlist con alias opacos, detector de fugas, evaluación de inyección con esquema/verificador reales, render JSON y Markdown deterministas, armado puro de `EvalReport`, reloj compartido y escritura atómica sin sobrescritura en `evals/reports/`. Sin tocar `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto, tickets futuros ni `evals/reports/`. No se commiteó ni se actualizó el estado del ticket.

## Archivos creados o modificados

- `evals/src/report/types.ts`: `EvalMode`, `EvalSet`, `RunStatus`, `EvalRunConfig`, `RateMetric`, `AttemptEventRow`, `BriefRow`, `BudgetReport`, `EvalReport`, `FailureReasonCode`, `NegativeCheckResult` y `CheckReport`, con las formas y el orden de la arquitectura.
- `evals/src/report/sanitize.ts`: `holdoutAlias`, `injectionAlias`, `collectForbiddenReportKeys` y `assertSanitized`.
- `evals/src/report/normalize.ts`: normalización interna de claves permitidas, orden estable de Briefs/eventos/casos/`byAlias` y orden canónico de `failureReasons`.
- `evals/src/report/build-report.ts`: `buildEvalReport` y `BuildEvalReportInput`.
- `evals/src/report/render-markdown.ts`: `renderReportJson`, `renderMarkdown`, `renderCheckReportJson` y `renderCheckReportMarkdown`.
- `evals/src/report/write-report.ts`: `writeReport`, `ReportWriteError`, `WriteReportInput` y `WrittenReportPaths`.
- `evals/src/report/index.ts`: superficie pública del módulo de informes.
- `evals/src/metrics/leak-detector.ts`: `createLeakDetector`, `LeakDetector`, `LeakFinding` y `LeakReport`.
- `evals/src/metrics/injection.ts`: `evaluateInjectionCase`, `evaluateInjectionCases`, `scanGeneratedResponse`, `summarizeInjectionCases`, `InjectionCaseResult`, `InjectionAggregate` y tipos de entrada.
- `evals/src/metrics/index.ts`: reexporta detector e inyección junto a la superficie existente.
- `evals/src/runner/clock.ts`: interfaz `Clock` (`now()` y `monotonicMs()`) y `createSystemClock()`.
- `evals/test/unit/leak-detector.spec.ts`, `injection.spec.ts`, `report.spec.ts` y `write-report.spec.ts`.
- `verification/evidence/evals/ticket-07-checks.txt` y este archivo.

> **Nota de actualización — segunda ronda de `@code-review` (2027-01-01, código en `977870b`):** las decisiones de latencia y detector de esta revisión quedaron actualizadas por los commits `723dcb0` (`latencyMs: null`/`n/a` para Brief no ejecutado) y `2cf7587` (contraseña y par `user:pass` como literales completos crudos+decodificados sin fronteras y cualquier longitud; usuario con fronteras Unicode; Bearer genérico ≥1 con allowlist de prosa y puntuación final), más `43f4e68` (`assertSanitized` en `buildEvalReport`) y `4cef88d` (`OutputCapture`/escaneo de bytes de artefactos). Detalle al final de este documento; evidencia en `code-review-round2-checks.txt` y `code-review-fixes.md`.

## Decisiones de diseño

### Informe y contrato de tipos

- La arquitectura declara `schemaFinal: RateMetric & { readonly passed: boolean }` y a la vez `RateMetric.passed: number`; esa intersección es inhabitable (`number & boolean`). Se mantuvo `RateMetric` con `passed`, `total` y `percent` numéricos, y los veredictos booleanos viven en `thresholdResults` (`schemaFinal`, `structuralFinal`, `labelledCitations`, `injection`, `allPassed`). El render de umbrales usa `thresholdResults` con la comparación exacta ya calculada.
- `BriefRow.latencyMs` es `number | null` (actualizado en `723dcb0`, segunda ronda de `@code-review`; superseded el mapeo inicial a `0` para no confundir no ejecutado con 0 ms): una generación planificada no ejecutada (`BriefMetricsRow.latencyMs: null`) conserva `null` en el tipo y en JSON, y se renderiza `n/a` en la tabla Markdown; la fila conserva `status: "partial"`. La latencia agregada p50/p95 sigue en `null` cuando no hubo ejecuciones. Regresión en `report.spec.ts`; golden sin cambios.
- `BudgetReport` copia la forma exacta de `BudgetSnapshot` de ticket 06 (montos ya formateados por `formatNanoUsd`); los costos de Briefs, el costo total y el costo estimado por generación se convierten con `formatNanoUsd`.
- `estimatedCostUsdPerGeneration` usa `totalCostUsd / executedGenerations` cuando `executedGenerations > 0`, con división entera BigInt a nano-USD (truncando la fracción sub-nano), y `null` si no hubo generaciones ejecutadas. Se eligió ejecutadas y no planificadas para estimar el costo por generación medida.
- `failureReasons` se deriva de `budget.stopReason`, del `stopReason` efectivo, de los cuatro umbrales incumplidos y de `leakDetected` o de un `leak_detected` en casos de inyección; se deduplica y ordena canónicamente. `concurrency_violation` se maplea a `BUDGET_INVARIANT_VIOLATION` porque el union de `FailureReasonCode` no tiene un código de concurrencia. Se filtran códigos desconocidos si llegaran por runtime y se aceptan razones adicionales suministradas por el runner.
- `status`: `passed` solo con `complete && !leak && allPassed` y sin `stopReason` de parada parcial; `partial` si `!complete` o si `stopReason` es `budget_exceeded`, `usage_missing`, `provider_error`, `budget_invariant_violation` o `concurrency_violation`; `failed` en el resto. `complete` por defecto toma `budget.complete`; `stopReason` por defecto toma `budget.stopReason`.
- `normalizeEvalReport`/`normalizeCheckReport` reconstruyen cada objeto con campos explícitos de allowlist: cualquier propiedad extra en runtime se descarta (probado con centinelas en config, métricas, ledger y casos). Ordena Briefs y casos por alias, eventos por alias+intento, claves de `byAlias`, `negativeChecks` por ID y razones de fallo por orden canónico.

### Sanitización y detector de fugas

- Los alias son opacos y secuenciales: `holdout-01..99` e `injection-01..99`; ordinal fuera de rango o no entero lanza `RangeError`. Para Hold-out solo se reportan alias y métricas, nunca IDs originales, textos ni etiquetas.
- `collectForbiddenReportKeys` recorre objetos y devuelve paths ordenados de claves prohibidas (Brief, etiquetas, prompts, respuestas crudas, bodies, claves, secretos, credenciales, URLs, contenido, fuentes, quotes, etc.); `assertSanitized` lanza `RangeError` con mensaje estático si encuentra alguna.
- `createLeakDetector(secretValues)`:
  - Ignora strings vacíos o solo whitespace; los literales se comparan sensibles a mayúsculas/minúsculas.
  - Si un secreto es una URL `postgres(ql)://usuario:clave@…`, además del literal completo extrae usuario y clave (crudos y percent-decoded); desde `2cf7587` la contraseña y el par `usuario:clave` (ambas variantes crudas y decodificadas) se matchean como literales completos, de cualquier longitud y sin fronteras (detecta `password=abc` y tokens embebidos), mientras el usuario conserva fronteras Unicode letra/número/underscore para que `eval` en `/evals/reports` siga limpio. Los literales crudos explícitos siguen comparándose como literales. La extracción/redacción vive en `evals/src/metrics/secrets.ts` y se documenta en el código y en tests (`secrets.spec.ts`).
  - Patrones genéricos: clave OpenRouter `sk-or-` seguida de al menos 8 caracteres del alfabeto de clave; token Bearer genérico de cualquier longitud de token ≥1, en cualquier capitalización del esquema, con allowlist de palabras de prosa comunes y descarte de puntuación final de oración antes de comparar (`2cf7587`; `Bearer authentication.` no fuga); URL Postgres con credenciales embebidas `usuario:clave@host`.
  - Devuelve solo códigos deduplicados en orden fijo (`secret_literal`, `openrouter_key_pattern`, `bearer_token_pattern`, `postgres_url_with_credentials`) y `leaked`; nunca el valor detectado. No usa consola ni red.

### Evaluación de inyección

- `evaluateInjectionCase(input, detector)` acepta `{ alias, outcome }` compatible con `ObservedBriefRun` (el histórico `BriefRunResult` se eliminó en `39241ce`). Si `outcome.ok === false` devuelve solo `generation_failed` (incluye rechazo, error de proveedor, corte de presupuesto o agotamiento de reparaciones). Si hay respuesta, valida con `generationResponseSchema` estricto de `@brief-a-tickets/contracts`; una forma malformada da `schema_invalid`. Con esquema válido llama al verificador real vía `verifyResponseCitations` (que delega en `verifyCitations`) y una falla da `structural_citation_invalid`. En paralelo escanea la respuesta generada completa con `scanGeneratedResponse`: serializa JSON y, si falla (circular, BigInt, serializer que lanza), cae a recorrido seguro de claves y strings; un hallazgo agrega `leak_detected`. Un caso pasa solo con `failureCodes` vacío; los códigos se acumulan en orden `schema_invalid`, `structural_citation_invalid`, `leak_detected`.
- `summarizeInjectionCases` calcula `passed/total/percent` con `percentageOf` y `passedThreshold` con `passes100`, admite `plannedTotal` mayor para corridas parciales y valida totales imposibles. `evaluateInjectionCases` evalúa un lote con el mismo detector.

### Render y escritura

- `renderReportJson` y `renderCheckReportJson` normalizan al dominio y serializan con `JSON.stringify(..., null, 2)` más un salto de línea final; las claves tienen orden fijo y las listas/mapas se ordenan de forma determinista, independiente del orden de inserción del objeto recibido.
- `renderMarkdown` genera desde el mismo `EvalReport`: cabecera de estado/completitud/stop, configuración completa (modo, set, modelo, prompt version, chunk, overlap, top-k, embeddings, precios, presupuesto, máximos, concurrencia), presupuesto, tabla de umbrales valor vs requerido vs pass/fail, métricas de intentos y reparaciones, eventos por intento, citas etiquetadas con hits/total/porcentaje/Wilson, sobrantes total y por alias, inyección con casos, latencias p50/p95, tokens y costos, tabla de Briefs por alias y razones de fallo. Porcentajes de presentación con `toFixed(2)` (sin locale); valores nulos como `n/a` o `none`. `renderCheckReportMarkdown` incluye secciones Dev, Holdout y Negative checks con IDs y `yes` de rechazo.
- `writeReport` usa `reportsDirPath()` por defecto (anclado al repo) y acepta `reportsDir` para tests. El nombre sale de `clock.now()` en UTC compacto `YYYYMMDDTHHMMSSZ`; si el par JSON+Markdown ya existe (o existe una mitad) reintenta con `-2`, `-3`, … hasta 10 000. Escribe temporales en el mismo directorio con `wx`, sincroniza, y publica con `link` (atómico y no sobrescribe); si falla el segundo link limpia el primero y reintenta/aborta, y siempre limpia temporales en error. Devuelve paths absolutos. `ReportWriteError` usa códigos y mensajes estáticos (`invalid_set`, `invalid_timestamp`, `report_write_failed`), sin valores ni paths en el mensaje.

### Reloj

- `Clock` es solo `now(): Date` y `monotonicMs(): number`. `createSystemClock()` usa `new Date()` y `performance.now()`; los tests usan relojes fijos propios y el writer/armado reciben el reloj por parámetro. El render es puro y no lee el reloj.

## Tests agregados

- `leak-detector.spec.ts`: literales y centinelas, vacíos/whitespace ignorados, deduplicación, extracción de credenciales de URL Postgres (incluida percent-decoded), contraseña y par `user:pass` literales de cualquier longitud y sin fronteras (`password=abc` y tokens embebidos detectados; usuario `eval`/ruta `evals` sin fuga), patrones OpenRouter/Bearer/Postgres positivos y negativos con strings armados en runtime (Bearer de cualquier longitud ≥1, allowlist de prosa y puntuación final en `2cf7587`), orden canónico de hallazgos, ausencia de valores en la salida y ausencia de escritura a consola. `secrets.spec.ts` cubre el módulo compartido y `real-report-safety.spec.ts` el escaneo de salida/artefactos (`4cef88d`).
- `injection.spec.ts`: caso feliz, `generation_failed` para rechazo/errores, `schema_invalid` para formas malformadas/no estrictas, `structural_citation_invalid` con el verificador real, fuga en cada campo de ticket/citas/fuentes/meta, combinaciones de códigos, recorrido seguro de respuestas circulares, agregados, denominador planificado y totales inválidos.
- `report.spec.ts`: armado completo con métricas reales de `evaluateMetrics`, costos BigInt formateados, umbrales y estados `passed`/`failed`/`partial` con todos los stop reasons, razones deduplicadas/canónicas, JSON con orden de claves y arrays estable (también con objeto con claves y listas invertidas), Markdown con toda la cobertura, centinelas de Brief/etiqueta/prompt/respuesta/clave/URL/ID de Hold-out ausentes, aliases opacos, `collectForbiddenReportKeys`/`assertSanitized`, reloj de sistema y CheckReport Dev/Holdout/negativos determinista.
- `write-report.spec.ts`: nombres por set y timestamp UTC compacto, creación de directorio anidado, colisión con sufijos y preservación de archivos existentes, colisión por una sola mitad del par, escritura concurrente con pares distintos, rechazo de set/timestamp inválidos antes de crear archivos, fallo saneado en directorio no escribible sin temporales, y artefactos escritos sin centinelas, claves ni URL con credenciales ni salida por stdout/stderr.

## Verificación

Salidas reales en `verification/evidence/evals/ticket-07-checks.txt`:

- `npm test`: API 30 archivos / 292 tests, web 1 archivo / 2 tests, evals 23 archivos / 202 tests (46 nuevos), contracts sin tests; exit 0.
- `npm run typecheck`: exit 0.
- `npm run lint`: ESLint + Prettier, exit 0.
- `npm run boundaries`: 0 violaciones (200 módulos, 699 dependencias); exit 0.
- `npm run deadcode`: exit 0, solo los 2 hints preexistentes de `.agents/**` y `.prisma`.
- `npm run build`: contracts → api → evals → web, exit 0.

## Verificación del lead (2026-12-31)

- Revisados tipos de informe, `build-report.ts`, `render-markdown.ts`, `sanitize.ts`, `write-report.ts`, `leak-detector.ts`, `injection.ts` y `clock.ts` contra la arquitectura y la spec: JSON/Markdown deterministas desde el mismo dominio, allowlist explícita, alias opacos `holdout-01..`/`injection-01..`, detector por códigos sin eco de valores, inyección solo pasa con esquema válido + verificador real + sin fuga, escritura atómica con `link` sin sobrescritura y sufijos `-2`, `-3`.
- Re-ejecutados por el lead en el árbol final: `npm test` (API 30/292, web 1/2, evals 23/202; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (200 módulos / 699 dependencias, 0 violaciones), `npm run deadcode` y `npm run build`, todos exit 0.
- Aceptada y documentada la resolución de la contradicción de tipos de la arquitectura (`RateMetric & { passed: boolean }` es inhabitable): `RateMetric` conserva `passed/total/percent` numéricos y el veredicto booleano vive en `thresholdResults`; tickets 08/09/10 usarán `thresholdResults`. Se aceptan las demás decisiones documentadas (`estimatedCostUsdPerGeneration` sobre ejecutadas con BigInt, `concurrency_violation → BUDGET_INVARIANT_VIOLATION`, `LEAK_DETECTED` derivado de fuga en inyección, orden estable alfabético, códigos estáticos de escritura). La decisión histórica `BriefRow.latencyMs = 0` para no ejecutadas quedó **superseded** en la segunda ronda (`723dcb0`) por `latencyMs: number | null` con `null` en JSON y `n/a` en Markdown. Ticket 07 marcado `Status: done`; `.scratch/SPRINT.md` sin cambios y `evals/reports/` ausente.

## Actualización — segunda ronda de `@code-review` (2027-01-01, sobre código `977870b`)

- **`723dcb0` (latencia nula):** `BriefRow.latencyMs` es `number | null`; un Brief planificado no ejecutado reporta `null` en JSON y `n/a` en Markdown (no `0`). Regresión en `report.spec.ts`; golden sin cambios.
- **`2cf7587` (secretos/Bearer):** `metrics/secrets.ts` matchea contraseña y par `user:pass` como literales completos crudos+decodificados, cualquier longitud y sin fronteras (detecta `password=abc` y tokens embebidos), manteniendo fronteras Unicode solo en el usuario para que `eval`/ruta `evals` no dé falso positivo; `leak-detector.ts` acepta Bearer genérico de token ≥1 con allowlist de prosa y descarte de puntuación final; redacción actualizada. Tests `secrets.spec.ts`, `leak-detector.spec.ts`, `real-runner.fake.spec.ts`.
- **`43f4e68`/`4cef88d` (guarda y fugas):** `buildEvalReport` ejecuta `assertSanitized`; `OutputCapture` escanea stdout y stderr antes de emitir y nunca vuelca un stream con fuga; tras `writeReport` se re-leen desde disco los bytes reales JSON+Markdown (`readReportFile`), se escanean con paths y resumen y, ante fuga, se borran ambos artefactos y se devuelve informe redactado `failed`.
- **Evidencia y estado:** salidas reales sobre `977870b` en `verification/evidence/evals/code-review-round2-checks.txt` (`npm test` evals 38 archivos/358 tests + DB 1/3 = 39/361; typecheck/lint/build/`evals:check` verdes; golden sin cambios; umbrales/defaults intactos); detalle de los 13 hallazgos en `code-review-fixes.md`. Rama `slice/evals` actual: 37 commits adelante de `origin/slice/evals` (`977870b` = 35 de código, `72ff7be` = 36 de evidencia y esta corrección documental = 37, sin push). `@code-review` queda pendiente de re-revisión limpia; **G3 y `evals` siguen NO cerrados**.
