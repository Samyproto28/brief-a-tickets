# Ticket 06 — revisión de presupuesto, precios y reserva de reintentos

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `933d127`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: dinero exacto en nano-USD BigInt, resolución de precios `EVAL_LLM_PRICE_*`, guarda de presupuesto con reserva de dos intentos HTTP, reconciliación/peor caso/corte/violación/concurrencia, ledger `BudgetCallRecord`, snapshot tipo `BudgetReport`, decorador `BudgetedLlmProvider`, y tests herméticos con proveedor falso y adapter `OpenRouterLlmProvider` con fetch falso 429→200. Sin tocar `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto ni tickets futuros.

## Archivos creados

- `evals/src/budget/money.ts`: `NanoUsd`, parseo decimal estricto, formato canónico de 9 decimales, `ceilDiv` y `costForTokens`.
- `evals/src/budget/pricing.ts`: `PricingError`, `PricingErrorCode`, `ResolvedPricing` y `resolvePricing`.
- `evals/src/budget/budget-guard.ts`: `BudgetStopReason`, `BudgetCallRecord`, `BudgetSnapshot`, `BudgetStopError` y `BudgetGuard`.
- `evals/src/budget/budgeted-llm.provider.ts`: `BudgetedLlmProvider implements LlmProvider`.
- `evals/src/budget/index.ts`: reexporta la superficie del módulo para tickets siguientes y tests.
- `evals/test/unit/money.spec.ts`: aritmética exacta, formatos, fronteras de 1 nano-USD y rechazos.
- `evals/test/unit/pricing.spec.ts`: `:free`, precios `EVAL_*`, rechazos y aislamiento de `LLM_PRICE_*`/`process.env`.
- `evals/test/unit/budget-guard.spec.ts`: frontera de tope, estimación, ledger, `usage` ausente/parcial/inválido, fallo, violación, reparación bloqueada, concurrencia, snapshot y validaciones.
- `evals/test/unit/budgeted-llm.spec.ts`: decorador con proveedor falso, errores, concurrencia, reparación y adapter OpenRouter con fetch falso 429→200.
- `verification/evidence/evals/ticket-06-checks.txt`: salidas reales de los checks canónicos.
- `verification/evidence/evals/ticket-06-review.md`: este documento.

No se modificó ningún archivo existente ni se actualizó el estado del ticket, `.scratch/SPRINT.md` ni el commit.

## Diseño y formas

### Dinero (`money.ts`)

- `NanoUsd = bigint`; ninguna operación de dinero usa `number` ni floats.
- `parseUsdToNanoUsd(value, { allowZero })` acepta solo `^\d+(?:\.\d{1,9})?$` sobre strings: rechaza vacío, espacios (incluidos tabs/newlines), signos, exponentes, más de 9 decimales, punto sin dígitos, separadores, no dígitos, `NaN`/`Infinity`, valores no-string y negativos. Construye `BigInt(parte entera) * 10^9 + BigInt(fracción.padEnd(9, "0"))`. Con `allowZero: false` rechaza todo valor numéricamente cero con un `RangeError` de mensaje estático (`0`, `0.0`, `0.000000000`). Los errores no interpolan el valor de entrada.
- `formatNanoUsd` devuelve exactamente 9 decimales, incluido cero (`0.000000000`) y valores grandes sin perder precisión por `BigInt` (`999999999999999999999.999999999`); rechaza negativos y no-bigint con `RangeError` estático.
- `ceilDiv(numerator, denominator)` exige denominador BigInt positivo y redondea hacia +∞ con división/resto (incluye numeradores negativos por completitud, aunque los costos son no negativos).
- `costForTokens(tokens, priceNanoUsdPerMtok)` valida entero seguro `>= 0` y precio BigInt `>= 0`; calcula `ceilDiv(BigInt(tokens) * price, 1_000_000n)`, un redondeo por componente.

### Precios (`pricing.ts`)

- `resolvePricing({ model, env })` solo lee las claves exactas `EVAL_LLM_PRICE_INPUT_PER_MTOK` y `EVAL_LLM_PRICE_OUTPUT_PER_MTOK` del objeto `env` recibido. No lee `process.env`, `LLM_PRICE_*`, flags ni claves.
- Un modelo cuyo ID termina exactamente en `:free` resuelve `isFree: true` y ambos precios `0n` sin leer ni parsear `env`; valores inválidos en `env` no afectan un `:free`.
- Un modelo no free exige ambas variables presentes (`undefined` → `price_missing`) y parseables con `allowZero: true` (vacío, espacios, signos, exponente, >9 decimales, etc. → `price_invalid`). Cero es un precio no negativo válido según la spec.
- `PricingError` tiene `name: "PricingError"`, `code` finito (`price_missing` | `price_invalid`), mensajes estáticos (`Evaluation LLM price is missing` / `Evaluation LLM price is invalid`), sin `cause` ni valores de entorno/modelo.
- **Formato canónico para informe (`inputUsdPerMtok` / `outputUsdPerMtok`):** `"0"` para cero/free; para el resto se parte de `formatNanoUsd` y se recortan ceros fraccionarios finales y el punto (`"1.500000000"` → `"1.5"`, `"1.000000000"` → `"1"`, `"0.000000001"` → `"0.000000001"`, `"0.300000000"` → `"0.3"`). Es una representación decimal exacta sin pérdida, legible y determinista para los golden de ticket 07/10. Se descartó `"0.000000000"` para precios porque el informe no necesita 9 cifras cuando el valor es cero o entero.

### Guarda de presupuesto (`budget-guard.ts`)

- `BudgetGuard` guarda `maxBudget` (parseado con `allowZero: false`; tope inválido/cero lanza `RangeError` estático), `pricing`, ledger inmutable de `BudgetCallRecord`, `spent`, `outstanding`, `peakReserved`, alias de Brief activo, contador de llamadas del Brief, reserva activa (`reservation` + índice del registro), `stopReason`, `complete` y `worstCaseCharged`.
- El constructor valida además `pricing.model === options.model`; un desajuste lanza `RangeError("Budget guard model does not match pricing model")` para que no se use un tarifario de otro modelo.
- Estimación de entrada: `sum(Buffer.byteLength(message.content, "utf8")) + 32 * messages.length` (bytes UTF-8 reales, no longitud de caracteres); si el total no es entero seguro, falla cerrado con `RangeError`.
- Reserva: `costForTokens(inputEstimado, precioIn) + costForTokens(maxOutputTokens, precioOut)` por intento, multiplicado por `maxHttpAttempts` (`2` por defecto). `reserve` acepta el parámetro opcional `1 | 2` para que `BudgetedLlmProvider` con `maxHttpAttempts: 1` reserve un solo intento; con el valor por defecto la firma y el comportamiento son los de la arquitectura.
- Antes de aceptar: si la guarda ya está detenida lanza `BudgetStopError(stopReason)`; si hay una reserva en vuelo marca `concurrency_violation` y lanza; si no hay Brief activo lanza `Error` estático; si `spent + outstanding + reserva > maxBudget` marca `budget_exceeded`, deja `complete: false`, no crea registro ni altera `outstanding`/`peakReserved` y lanza `BudgetStopError("budget_exceeded")`. Cualquier intento posterior, secuencial o no, lanza el `stopReason` registrado sin crear registros.
- Una reserva aceptada crea inmediatamente el registro de llamada con `actualInputTokens: null`, `actualOutputTokens: null`, `costUsd: 0n`, `usageComplete: false`, `worstCaseCharged: false`; suma la reserva a `outstanding`, actualiza `peakReserved` con el máximo de `outstanding` observado (con concurrencia 1 equivale a la mayor reserva aceptada) y deja la reserva activa.
- `callIndex` es 1-based por Brief y se reinicia en `beginBrief`; `briefAlias` es el alias del Brief activo. El ejecutor debe envolver cada Brief con `beginBrief(alias)`/`endBrief()`.
- `reconcile(reservation, result)` exige la reserva activa con el monto exacto; si no existe o no coincide, marca `budget_invariant_violation` y lanza. Libera `outstanding` antes de resolver el caso.
  - **Usage completo:** ambos `inputTokens` y `outputTokens` son `number`, finitos, enteros seguros y `>= 0`. Costo real con la misma fórmula de redondeo por componente. Si `actual > reserva` o `spent + actual > tope`, se suma igualmente el costo real a `spent`, se guarda el registro real (`usageComplete: true`, `worstCaseCharged: false`) y se marca `budget_invariant_violation`, `complete: false`, lanzando `BudgetStopError`. Si no hay violación, reconcilia limpio.
  - **Usage ausente/incompleto/inválido:** consume la reserva completa como peor caso (`costUsd = reserva`, `spent += reserva`), marca `usageComplete: false`, `worstCaseCharged: true` en el registro y en el snapshot, conserva como `actualInputTokens`/`actualOutputTokens` solo los valores individuales válidos (el resto `null`), marca `usage_missing`, deja `complete: false` y lanza `BudgetStopError("usage_missing")`. El texto de la respuesta no se evalúa aguas abajo porque `BudgetedLlmProvider` rechaza.
- `fail(reservation)` exige la reserva activa, consume la reserva completa como peor caso con tokens reales `null`, marca `usageComplete: false`, `worstCaseCharged: true`, `provider_error`, `complete: false` y lanza `BudgetStopError("provider_error")`.
- Concurrencia 1: una segunda llamada concurrente a `reserve` mientras hay reserva activa dispara `concurrency_violation`; la llamada ya en vuelo puede reconciliarse/fallar para no dejar `outstanding` colgado, y luego no se permiten llamadas nuevas. La primera causa de parada queda en `stopReason` (no se sobrescribe), `complete` queda `false`. `beginBrief` con un Brief todavía activo también marca `concurrency_violation` y lanza.
- `snapshot()` devuelve exactamente la forma de `BudgetReport` de la arquitectura (`BudgetSnapshot`): `maxBudgetUsd`, `spentUsd`, `outstandingReservedUsd`, `peakReservedUsd`, `totalCalls`, `worstCaseCharged`, `complete`, `stopReason`. Los montos usan `formatNanoUsd` (9 decimales exactos) y `totalCalls` es la longitud del ledger (llamadas que obtuvieron reserva; las bloqueadas antes del proveedor no crean registro).
- `records(): readonly BudgetCallRecord[]` devuelve una copia del ledger para métricas de ticket 05 y reportes de ticket 07/10; los registros se reemplazan inmutablemente al reconciliar/fallar.

### Decorador (`budgeted-llm.provider.ts`)

- `BudgetedLlmProvider` implementa `LlmProvider`. Constructor `{ inner, guard, maxHttpAttempts?: 1 | 2 }`: por defecto 2; acepta 1 o 2; cualquier otro valor (incluido runtime no tipado) lanza `RangeError("maxHttpAttempts must be 1 or 2")`.
- `generate` llama `guard.reserve(request, maxHttpAttempts)` antes que al proveedor; si la reserva falla, `inner` no se invoca. Si `inner.generate` lanza, llama `guard.fail(reservation)` y deja propagar el `BudgetStopError("provider_error")` (si `fail` lanza, ese error sale); nunca devuelve el error crudo del proveedor. Si `inner` responde, llama `guard.reconcile(reservation, result)`; si la reconciliación lanza (`usage_missing` o `budget_invariant_violation`), el resultado no se devuelve. Si reconcilia limpio, devuelve el resultado.
- No lee entorno, claves ni variables de producto.

### Test de adapter OpenRouter 429→200

- Se importa `OpenRouterLlmProvider` y `ProviderError` desde `@brief-a-tickets/api/eval`; se inyectan `fetchImpl` falso y `sleep` falso, sin tocar `globalThis.fetch` (se verifica con un spy que no se llama).
- Números exactos del caso: mensaje `"Brief"` = 5 bytes + 32 = 37 tokens de entrada; precios falsos `1` y `2` USD/Mtok = `1000` y `2000` nano-USD/token; costo por intento = `37_000 + 20_000 = 57_000`; reserva de 2 intentos = `114_000` nano-USD (`0.000114 USD`); `usage` reconciliado `10/5` = `10_000 + 10_000 = 20_000` nano-USD.
- Con tope exacto `0.000114`: el fetch falso devuelve 429 y luego 200; se hacen 2 fetch, un `sleep(250)`, se reconcilia el `usage` y la corrida queda completa con `spent = 0.000020000`.
- Con tope `0.000113999` (1 nano-USD menos): rechaza `budget_exceeded` antes de cualquier fetch (`fetch` = 0, `sleep` = 0, ledger vacío).
- Con ambos intentos fallidos (429, 429): se hacen 2 fetch, se consume la reserva completa (`spent = 0.000114000`), `worstCaseCharged: true`, `provider_error`, `complete: false`.

## Tests y verificaciones

- `evals/test/unit/money.spec.ts`: parseo exacto de hasta 9 decimales, enteros grandes, `0.1 + 0.2 == 0.3` sin floats, rechazo de malformados/signos/espacios/exponentes/>9 decimales/no finitos/no-string, `allowZero`, formato canónico de 9 decimales con cero y valores grandes, `ceilDiv` con denominador positivo/negativo/cero, `costForTokens` con fronteras de 1 nano-USD, redondeo por componente, tokens inválidos y precio negativo.
- `evals/test/unit/pricing.spec.ts`: `:free` a cero sin leer entorno e ignorando variables inválidas, modelos no free con precios válidos y ceros, faltantes o inválidos con `price_missing`/`price_invalid` y errores saneados sin valores ni modelo, aislamiento de `LLM_PRICE_*` y de `process.env`.
- `evals/test/unit/budget-guard.spec.ts`: estimación bytes UTF-8 + 32/mensaje, reserva 2× por intento, frontera exacta y 1 nano-USD por debajo (sin registro), redondeo por componente a 1 nano-USD, frontera con `spent` en reparación exacta y bloqueada 1 nano-USD antes, reconciliación de `usage`, costo real igual a reserva/tope, `usage` ausente/parcial/negativo/fraccionario/no finito/no seguro/non-number consumiendo peor caso y deteniendo, fallo de proveedor, violación de reserva y de tope con costo real informado, concurrencia con reserva en vuelo y liquidación posterior, ledger defensivo, validación de tope/modelo/ciclo de Brief y reconciliación sin reserva activa.
- `evals/test/unit/budgeted-llm.spec.ts`: éxito con reconciliación, `usage` faltante/parcial rechazado sin devolver texto, `ProviderError` convertido a `BudgetStopError("provider_error")` con peor caso, tope 1 nano-USD menor sin llamar al proveedor, concurrencia con proveedor asíncrono (máximo 1 llamada simultánea, nunca dos solapadas), inicial + reparación con índices por Brief y frontera exacta/1 nano-USD menos, `maxHttpAttempts: 1` y rechazo de inválidos, y los tres casos OpenRouter 429→200 / bloqueo previo / doble fallo.
- Verificación real en `verification/evidence/evals/ticket-06-checks.txt`: `npm test` (API 30 archivos/292 tests, web 1/2, evals 14 archivos/102 tests, 43 nuevos), `npm run typecheck`, `npm run lint`, `npm run boundaries` (174 módulos/612 dependencias, 0 violaciones), `npm run deadcode` (exit 0, solo los 2 hints preexistentes de `.agents/**` y `.prisma`) y `npm run build`, todos exit 0.

## Decisiones, desviaciones y puntos para el lead

- **Sin cambios a archivos existentes:** todo el ticket vive en archivos nuevos del workspace `evals` y evidencia; no se tocaron `knip.json`, `package.json`, `apps/`, `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags ni migraciones.
- **Formato canónico de precios:** se eligió `"0"` y decimal normalizado sin ceros finales (`"1.5"`, `"0.000000001"`) para `ResolvedPricing.inputUsdPerMtok`/`outputUsdPerMtok`; el snapshot de presupuesto usa `formatNanoUsd` con 9 decimales. Si ticket 07 prefiere otra presentación para el informe, debe adaptar solo el render, no el dominio.
- **`BudgetSnapshot` = forma de `BudgetReport`:** se definió con los mismos ocho campos que la arquitectura para que ticket 07/10 lo reutilice sin duplicar; no se agregaron campos BigInt extra (el ledger expone los exactos). `records()` es el acceso al ledger.
- **`maxHttpAttempts`:** la arquitectura declaraba `maxHttpAttempts?: 2`; el ticket/lead pidió validar 1 o 2 y reservar 1× con 1. Se extendió `BudgetedLlmProvider` a `1 | 2` (default 2, rechazo de otros) y `BudgetGuard.reserve` acepta un segundo parámetro opcional `1 | 2` (default 2) sin romper la firma base.
- **`peakReservedUsd`:** se define como el máximo de `outstanding` reservado aceptado (con concurrencia 1, la mayor reserva individual aceptada), no `spent + outstanding`. Las reservas bloqueadas no cuentan en `peakReservedUsd` ni en `totalCalls`.
- **Llamadas bloqueadas:** no generan `BudgetCallRecord`; `totalCalls` cuenta llamadas que obtuvieron reserva (incluidas las que luego cobran peor caso). Una reparación bloqueada deja el ledger con las llamadas previas y `stopReason: "budget_exceeded"`.
- **`callIndex` por Brief:** 1-based y reiniciado en `beginBrief`; `briefAlias` es el alias activo. Requiere `beginBrief` antes de `reserve` (si falta lanza `Error` estático); `beginBrief` solapado marca `concurrency_violation`.
- **`usage` parcial en el ledger:** se guardan los conteos individuales válidos (p. ej. `inputTokens: 12` con salida faltante deja `actualInputTokens: 12`, `actualOutputTokens: null`, `usageComplete: false`, `worstCaseCharged: true`, `costUsd = reserva`); se consideran inválidos fracciones, negativos, no finitos, no-number y enteros fuera de rango seguro (no representables exactamente en `number`). El costo siempre es el peor caso cuando falta completitud.
- **Violación de presupuesto:** si el costo real excede la reserva o el tope, se informa el costo real en `spent` y en el registro (`usageComplete: true`, `worstCaseCharged: false`), se marca `budget_invariant_violation`, `complete: false` y se corta; el snapshot puede mostrar `spentUsd > maxBudgetUsd`, que es el hecho reportado.
- **Primera causa de parada:** `markStopped` conserva el primer `stopReason` si ocurre más de un evento (por ejemplo una llamada concurrente falla después de `concurrency_violation`); cada operación lanza su error específico (`provider_error`, `usage_missing`, etc.). La reserva ya en vuelo puede liquidarse tras un corte por concurrencia para evitar `outstanding` colgado; después no se aceptan reservas nuevas.
- **Validación extra de modelo:** el constructor de `BudgetGuard` falla si `pricing.model` no coincide con `model`, para evitar tarifario de otro modelo; documentado y probado.
- **Uso de `MAX_SAFE_INTEGER`:** tokens de `usage` fuera de entero seguro se tratan como `usage` incompleta (peor caso) para no perder exactitud al convertirlos a BigInt.
- **Fuera de alcance intacto:** no se implementaron métricas, reportes, runner, CLI ni workflow; no se creó ningún archivo en `.sealed/` ni `evals/holdout.manifest.json`; no se commiteó ni se marcó el ticket como `done`.

## Verificación del lead (2026-12-31)

- Revisados `money.ts`, `pricing.ts`, `budget-guard.ts`, `budgeted-llm.provider.ts`, `index.ts` y tests contra la arquitectura y la spec: aritmética BigInt sin floats, `:free` a cero, solo `EVAL_LLM_PRICE_*`, estimación bytes UTF-8 + 32/mensaje, reserva 2× por intento, reconciliación/peor caso/corte/violación/concurrencia, ledger `BudgetCallRecord` y decorador `LlmProvider`.
- Re-ejecutados por el lead en el árbol final: `npm test` (API 30/292, web 1/2, evals 14/102; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (174 módulos / 612 dependencias, 0 violaciones), `npm run deadcode` y `npm run build`, todos exit 0.
- Se aceptan las decisiones documentadas: precios canónicos `"0"`/decimal normalizado en `ResolvedPricing`, `BudgetSnapshot` con la forma de `BudgetReport`, `maxHttpAttempts` opcional 1|2 con default 2, `callIndex` por Brief, ledger accesible por `records()`, `peakReservedUsd` como máximo `outstanding`, y chequeo de coincidencia `pricing.model === model`. Ticket 06 marcado `Status: done`; `.scratch/SPRINT.md` sin cambios.
