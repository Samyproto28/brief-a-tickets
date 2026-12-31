# Ticket 05 — revisión de métricas, intentos, citas etiquetadas y umbrales

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `ae030f4`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: normalización NFKC/minúsculas/espacios, matching por tokens, texto buscable de ticket sin prioridad, fuentes aceptables, aciertos etiquetados, deduplicación y citas sobrantes, Wilson 95 %, nearest-rank, umbrales exactos y evaluador puro de intentos, latencia, tokens y costo. Sin reportes, fugas, inyección, runner, CLI, DB ni red; sin tocar `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto ni tickets futuros.

## Archivos creados

- `evals/src/metrics/normalize.ts`: `normalizeText`, `tokenize`, `matchesTerm`.
- `evals/src/metrics/decisions.ts`: `ticketSearchableText`, `verifyResponseCitations`, `evaluateDecisions` y tipos de resultado.
- `evals/src/metrics/statistics.ts`: `wilsonInterval95`, `percentileNearestRank`, `roundPercentage`, `percentageOf`.
- `evals/src/metrics/thresholds.ts`: `THRESHOLDS` congelado, `passes100`, `passesAtLeast85`.
- `evals/src/metrics/evaluator.ts`: `evaluateMetrics` y tipos de plan/observación/métricas.
- `evals/src/metrics/index.ts`: reexporta la superficie de métricas.
- `evals/test/helpers/metrics-fixtures.ts`: builders sintéticos de tickets, fuentes, respuestas, decisiones, intentos y llamadas.
- `evals/test/unit/normalize.spec.ts`: NFKC/anchura completa/compatibilidad, acentos preservados en minúscula, tokens Unicode, puntuación, frases multiword, no substring parcial, términos vacíos y espacios.
- `evals/test/unit/decisions.spec.ts`: mismo ticket para término y cita aceptable, campos buscables y exclusión de prioridad/citas, deduplicación de decisiones, heading-only/canonical-only/ambos, múltiples fuentes aceptables, verificación estructural real (12 code points, chunk no recuperado, no substring, whitespace normalizado), aciertos duplicados, sobrantes, duplicados exactos, dedup por ticket, fallo/malformado.
- `evals/test/unit/statistics.spec.ts`: Wilson con `z` fijo, 0/0, 0/10, 10/10, valores conocidos, rechazos; nearest-rank n=0, n=1..4, duplicados, desordenado sin mutar, p0/p100, rechazos; porcentajes a 2 decimales.
- `evals/test/unit/thresholds.spec.ts`: inmutabilidad y fronteras exactas 84.9/85/99.9/100, 0/0 y vecinos.
- `evals/test/unit/evaluator.spec.ts`: reparación exitosa/fallida, eventos, generación fallida, recalculo estructural independiente del observer, corrida parcial con denominadores planificados, sin ejecución (latencia nula), agregación, peor caso con tokens nulos, reparaciones, sobrantes por alias, frontera 85 %, orden determinista, sin mutación con entrada deep-frozen y validaciones de alias.
- `verification/evidence/evals/ticket-05-checks.txt`: salidas reales de los checks canónicos.
- `verification/evidence/evals/ticket-05-review.md`: este documento.

No se modificó ningún archivo existente ni se actualizó el estado del ticket, `.scratch/SPRINT.md` ni el commit.

## Diseño y formas

### Normalización y matching (`normalize.ts`)

- `normalizeText(value)`: `NFKC` → `toLowerCase()` → `\s+` a un espacio → `trim()`.
- `tokenize(normalized)`: tokens Unicode `[\p{L}\p{N}]+` con flag `gu`. Normaliza internamente de forma idempotente para que el contrato funcione aunque se pase texto crudo.
- `matchesTerm(searchableText, term)`: tokeniza ambos y busca la secuencia completa de tokens del término como subsecuencia contigua; no hay substring libre. Un término vacío o solo de puntuación no matchea.
- `ticketSearchableText(ticket)`: concatena con espacios `title`, `description`, `acceptanceCriteria`, `edgeCases` y `suggestedSchema`, y devuelve `normalizeText` de esa cadena. Excluye explícitamente `priority` y `citations`.

### Decisiones etiquetadas (`decisions.ts`)

- `verifyResponseCitations(response)` llama al verificador real `verifyCitations` de `@brief-a-tickets/api/eval` con `response.tickets` y chunks `{ chunkId, content }` armados desde `response.sources`. Si la respuesta está malformada y el verificador lanza, devuelve `{ ok: false, issues: [] }`; el evaluador interpreta `issues` vacío con `ok:false` como todas las citas inválidas.
- `evaluateDecisions({ decisions }, response)` acepta cualquier Brief etiquetado (`LabelledBrief` o `{ decisions }`). Si `response` es `null`/`undefined` falla todas las decisiones (`hits:0`, `total=decisions.length`, todas `hit:false`, sobrantes 0). Cualquier excepción de una respuesta/cita malformada devuelve también el resultado de fallo, sin lanzar.
- Estructura de cita válida: se calcula con `verifyCitations` sobre la respuesta final; se marcan inválidos los pares `(ticketIndex, citationIndex)` con issue. Una cita estructuralmente inválida no cuenta para aciertos ni para sobrantes.
- Coincidencia de fuente aceptable: `normalizeText(chunk.source) === normalizeText(acceptable.source)`; si la etiqueta declara `heading`, exige `normalizeText(chunk.heading) === normalizeText(acceptable.heading)`; si declara `canonicalFragment`, exige que el fragmento normalizado no vacío sea substring de `normalizeText(chunk.content)`; con ambos declarados exige ambos. El chunk se resuelve por `citation.chunkId` a `response.sources`.
- Acierto de decisión: existe un ticket cuyo `ticketSearchableText` cumple algún `matchTerm` y **ese mismo ticket** tiene al menos una cita estructuralmente válida cuyo chunk coincide con alguna `acceptableSource`. La decisión cuenta una vez como máximo; el resultado guarda `matchedTicketIndex` (o `null`).
- Citas sobrantes: se recorren los tickets en orden y sus citas válidas; se deduplica por ticket con la clave `(ticketIndex, chunkId, normalizeWhitespace(quote))`, conservando el primer `citationIndex`. Una cita deduplicada es respaldante si su ticket cumple algún `matchTerm` de una decisión y su chunk coincide con una `acceptableSource` de esa **misma** decisión. Si no, es sobrante y se reporta `{ ticketIndex, citationIndex, chunkId, normalizedQuote }`. Duplicados exactos no suman; múltiples citas aceptables para una decisión son respaldantes; citas inválidas no son sobrantes.

### Estadística (`statistics.ts`)

- `wilsonInterval95(hits, total)`: `z = 1.959963984540054` fijo, fórmula estándar de Wilson centrada, clamp `[0,1]`. `total === 0 && hits === 0` devuelve `{ low: 0, high: 1 }`. Para evitar ruido de coma flotante, `hits === 0` fija `low = 0` y `hits === total` fija `high = 1`. Valida enteros seguros no negativos y rechaza `hits > total` con `RangeError` (se eligió rechazar en vez de recortar para no ocultar conteos inválidos).
- `percentileNearestRank(values, percentile)`: valida `percentile` finito en `[0,100]` y valores finitos; `n === 0` devuelve `null`; ordena una copia ascendente; `rank = ceil(percentile * n / 100)` 1-indexado, acotado a `[1,n]` (por eso `p=0` devuelve el mínimo en vez de un índice 0 inválido) y devuelve `sorted[rank-1]`. No muta la entrada.
- `roundPercentage(value)` redondea a 2 decimales; `percentageOf(hits,total)` devuelve porcentaje 0..100 redondeado a 2 decimales (`total=0` → `0`). Los veredictos no usan estos floats: usan los enteros exactos de `thresholds.ts`.

### Umbrales (`thresholds.ts`)

- `THRESHOLDS` es un objeto `Object.freeze` con `schemaFinalPercent:100`, `structuralFinalPercent:100`, `labelledCitationsMinPercent:85`, `injectionPassPercent:100`.
- `passes100(passed,total) = total > 0 && passed === total`.
- `passesAtLeast85(hits,total) = total > 0 && hits * 100 >= total * 85`. Sin multiplicaciones flotantes.

### Evaluador puro (`evaluator.ts`)

Firmas y formas para tickets 07/08/10:

```ts
export interface PlannedLabelledGeneration {
  readonly kind: "labelled";
  readonly alias: string;
  readonly decisions: readonly ExpectedDecision[];
}
export interface PlannedInjectionGeneration {
  readonly kind: "injection";
  readonly alias: string;
}
export type PlannedGeneration = PlannedLabelledGeneration | PlannedInjectionGeneration;

export type ObservedOutcome =
  | { readonly ok: true; readonly response: GenerationResponse }
  | { readonly ok: false; readonly errorCode: string };

export interface ObservedBriefRun {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly outcome: ObservedOutcome;
  readonly attempts: readonly GenerationAttemptObservation[];
  readonly latencyMs: number;
  readonly calls: readonly BudgetCallRecord[];
}

export interface EvaluationInput {
  readonly planned: readonly PlannedGeneration[];
  readonly runs?: readonly ObservedBriefRun[];
}

export function evaluateMetrics(input: EvaluationInput): EvaluationMetrics;
```

`EvaluationMetrics`:

- `plannedGenerations`, `executedGenerations`: total planificado y cantidad de runs observados.
- `attempts`:
  - `schemaFinal`, `schemaFirstAttempt`, `structuralFinal`, `structuralFirstAttempt`: `{ passed, total, percent }` con denominador `plannedGenerations`.
  - `repairs`: `{ attempted, succeeded, failed }`.
  - `events`: `AttemptEventRow[]` con `{ alias, attempt, trigger, schemaValid, citationsStructurallyValid, accepted, failureCodes }`, ordenados por orden planificado y, dentro de cada Brief, por `attempt` ascendente estable.
- `citations`:
  - `labelled`: `{ hits, total, percent, wilson95: { lowPercent, highPercent }, passed }`; `total` es la suma de decisiones de todos los Briefs etiquetados planificados; `passed` usa `passesAtLeast85`; `wilson95` usa porcentajes redondeados a 2 decimales.
  - `surplus`: `{ total, byAlias: Record<string, number> }`; `byAlias` incluye **todas** las claves de Briefs etiquetados planificados (con 0 si no tuvieron sobrantes), ordenadas por code points, y excluye Briefs de inyección.
- `latency`: `{ p50Ms, p95Ms }` nearest-rank sobre los `latencyMs` de todos los runs observados (incluidos fallidos ejecutados); sin runs ejecutados devuelve `{ p50Ms: null, p95Ms: null }`.
- `tokensAndCost`: `{ inputTokens, outputTokens, totalTokens, totalCostUsd: NanoUsd, callCount }`. Suma `actualInputTokens ?? 0` y `actualOutputTokens ?? 0` de todos los `BudgetCallRecord` (incluidas reparaciones); un registro de peor caso con tokens `null` suma 0 tokens pero su `costUsd` completo; `totalCostUsd` es BigInt suma exacta de `costUsd`. Los tokens son los reales disponibles, nunca estimados ni `maxOutputTokens`.
- `thresholdResults`: `{ schemaFinal, structuralFinal, labelledCitations }` con `passes100`/`passesAtLeast85`; la inyección y `allPassed` los agrega el ticket 07.
- `briefs`: filas en orden planificado con `{ alias, kind, status: "ok"|"failed"|"partial", schemaFinal, schemaFirstAttempt, structuralFinal, structuralFirstAttempt, repairs, labelledHits, labelledTotal, surplusCitations, latencyMs: number|null, inputTokens, outputTokens, totalTokens, costUsd: NanoUsd, callCount }`.

Reglas de cálculo:

- `schemaFinal`: `true` solo si hay run observado con `outcome.ok === true`; run fallido o no ejecutado es `false`.
- `schemaFirstAttempt` / `structuralFirstAttempt`: toman la observación de `attempt === 1` (`schemaValid` / `citationsStructurallyValid`); sin intento 1 son `false`.
- `structuralFinal`: run ok y `verifyResponseCitations(response).ok`; se recalcula con el verificador real aunque el observer haya dicho otra cosa. Run fallido o no ejecutado es `false`.
- Reparaciones: cada observación con `trigger === "repair"` cuenta como intentada; `accepted === true` es exitosa y el resto fallidas; `failed = attempted - succeeded`. Una falla de proveedor/presupuesto antes de obtener candidato no emite observación, por lo que no crea evento de reparación, pero la generación final falla igual.
- Decisiones: los Briefs etiquetados evalúan `evaluateDecisions` contra la respuesta solo si el run es ok; run fallido o no ejecutado aporta 0 aciertos y todas sus decisiones al denominador. Los Briefs de inyección no aportan decisiones ni claves en `surplus.byAlias`.
- `status` por fila: run ok → `ok`, run fallido → `failed`, sin run (corte parcial) → `partial`; `latencyMs` es `null` para no ejecutados.
- Validación de borde: alias planificados duplicados, runs con alias no planificado, kind distinto o alias observado duplicado lanzan `RangeError` estático. No se mutan entradas (acepta objetos deep-frozen) y el resultado es independiente del orden del array `runs`.

## Verificación del lead (2026-12-31)

- Revisados `normalize.ts`, `decisions.ts`, `statistics.ts`, `thresholds.ts`, `evaluator.ts` y tests contra la arquitectura y la spec: normalización NFKC/minúsculas/espacios, matching por tokens en límites, exclusión de prioridad/citas del texto buscable, fuentes aceptables (documento+encabezado/fragmento/ambos), aciertos deduplicados por decisión, sobrantes deduplicados por ticket `(chunkId, quote normalizada)`, Wilson con z fijo, nearest-rank, umbrales enteros exactos, denominadores planificados sin achicar, tokens/costo desde `BudgetCallRecord[]` BigInt.
- Re-ejecutados por el lead en el árbol final: `npm test` (API 30/292, web 1/2, evals 19/156; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (186 módulos / 645 dependencias, 0 violaciones), `npm run deadcode` y `npm run build`, todos exit 0.
- Se aceptan las decisiones documentadas: Wilson rechaza conteos inválidos, `p=0` acotado al mínimo, reparaciones contadas por eventos `trigger: "repair"`, `byAlias` solo etiquetados con ceros, costos BigInt (`estimatedCostUsdPerGeneration` queda para ticket 07), `evaluateMetrics` con `planned`/`runs` discriminados y determinismo ante input deep-frozen/desordenado. Ticket 05 marcado `Status: done`; `.scratch/SPRINT.md` sin cambios.

## Decisiones, desviaciones y puntos para el lead

- **Sin cambios a archivos existentes:** solo archivos nuevos en `evals/src/metrics`, `evals/test` y evidencia. No se tocaron configuración, dependencias, knip, dependency-cruiser, umbrales, `.env*`, `.audit/`, `.gitleaks*`, `.sealed/` ni código de producto.
- **Superficie mínima para knip:** `index.ts` reexporta solo lo consumido por tests y tickets siguientes; `chunkMatchesAcceptableSource` quedó interno a `decisions.ts` y `verifyResponseCitations` se exporta desde `decisions.ts` para `evaluator.ts` sin reexportarse desde el índice. Los tipos que el reporte/runner necesiten siguen disponibles vía `DecisionEvaluationResult`/`EvaluationMetrics` y sus campos.
- **Respuesta malformada:** `verifyResponseCitations` captura excepciones y devuelve `{ ok:false, issues: [] }`; el evaluador trata ese caso como todas las citas inválidas y devuelve todas las decisiones fallidas y sobrantes 0, sin lanzar.
- **`canonicalFragment` vacío:** aunque el esquema Zod lo impide (≥12 code points normalizados), el matcher devuelve no coincidencia si el fragmento normalizado queda vacío para no aceptar por vacuidad.
- **Wilson inválido:** se rechaza `hits > total`, negativos, no enteros y no finitos con `RangeError`; `hits === 0` fija `low=0` y `hits === total` fija `high=1` para eliminar ruido de coma flotante en los extremos.
- **Nearest-rank p=0:** el ranking se acota a `[1,n]`, así que `p=0` devuelve el mínimo; `p=100` devuelve el máximo. `values` desordenado no se muta.
- **Reparaciones basadas en eventos del observer:** intentadas = observaciones `trigger:"repair"`; no se infieren reparaciones bloqueadas sin candidato. Documentado en reglas y cubierto con reparación exitosa y fallida.
- **Sobrantes solo de Briefs etiquetados:** los Briefs de inyección no tienen decisiones esperadas y no se incluyen en `byAlias` ni en el total de sobrantes; `byAlias` lista todas las claves etiquetadas planificadas ordenadas con ceros.
- **Costo por generación:** el evaluador expone `totalCostUsd` BigInt, `plannedGenerations` y `executedGenerations`; no fija `estimatedCostUsdPerGeneration` porque el denominador (planificadas vs ejecutadas) y el redondeo son decisión de presentación del ticket 07/ADR-0006. El ticket 07 puede calcularlo con `formatNanoUsd`/`ceilDiv`.
- **Formato de montos en filas:** `briefs[].costUsd` y `tokensAndCost.totalCostUsd` son `NanoUsd` (BigInt) para no perder exactitud; el ticket 07 los formatea a string con `formatNanoUsd`. El `percent` y `wilson95.*Percent` ya están redondeados a 2 decimales.
- **Mapeo para 08/10:** `ObservedBriefRun` coincide estructuralmente con el `BriefRunResult` de arquitectura; los trabajos no ejecutados por corte parcial simplemente no están en `runs` (o el runner los omite) y el evaluador mantiene el denominador planificado. Para un fallo definitivo, el runner arma `outcome: { ok:false, errorCode }` con sus `attempts`, `latencyMs` y `calls`. Para 07: `repairs` se mapea a `repairsAttempted/Succeeded`, y se agregan `injection`/`leak` y `allPassed`.

## Tests y verificaciones

Salida real completa en `verification/evidence/evals/ticket-05-checks.txt`:

- `npm test`: exit 0; API 30 archivos / 292 tests, web 1 archivo / 2 tests, contracts sin tests, evals 19 archivos / 156 tests (5 archivos y 54 tests nuevos sobre la base 14/102).
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0 (ESLint y Prettier).
- `npm run boundaries`: exit 0, 186 módulos / 645 dependencias, 0 violaciones.
- `npm run deadcode`: exit 0; solo los 2 hints preexistentes (`.agents/**`, `.prisma`), sin exports sin uso.
- `npm run build`: exit 0 (contracts → api → evals → web).
- `git diff --stat` vacío: solo archivos nuevos sin commitear; `.audit/` y `scripts/w2-deploy-wizard.sh` siguen como untracked preexistentes.

## Verificación pendiente del lead

- Revisar el diff de los 6 módulos de `evals/src/metrics`, los 5 specs, el helper y la evidencia contra arquitectura/spec (en especial matching, fuentes aceptables, dedup de sobrantes, denominadores planificados y umbrales exactos).
- Re-ejecutar los checks canónicos sobre el árbol final y aprobar las decisiones documentadas (Wilson rechaza inválidos, `p=0` mínimo, reparaciones por eventos, `byAlias` solo etiquetados ordenado con ceros, costo en BigInt y costo por generación diferido a ticket 07).
- Confirmar que no se tocó `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto ni que se commiteó o marcó el ticket como `done`.
