# 06: Guarda de presupuesto en nano-USD, precios y reserva de reintentos

**What to build:** Se implementa el dinero exacto en enteros BigInt de nano-USD con parseo decimal estricto de hasta 9 decimales, formato canónico, costo por componente redondeado hacia arriba y sin floats. La resolución de precios de evaluación usa las variables no secretas dedicadas de entrada y salida por millón de tokens: un modelo terminado en `:free` tiene precio cero y un modelo no free exige ambos valores válidos o falla cerrado antes de tocar base o proveedor. La guarda estima el input como bytes UTF-8 de los mensajes más 32 tokens por mensaje, reserva la salida con `maxOutputTokens` y multiplica por dos intentos HTTP posibles del adapter OpenRouter; si `gastado + reservado + reserva` supera el tope no llama al proveedor. Con `usage` completo reconcilia el costo real y registra tokens; si el costo real excede la reserva o el tope marca violación de presupuesto, corrida parcial y detiene; si falta `usage`, está incompleto o el proveedor falla, consume la reserva completa como peor caso, detiene y no hace más llamadas. La reparación pasa por la misma guarda; la ejecución detecta concurrencia distinta de uno y falla cerrado. El decorador de proveedor implementa el mismo puerto `LlmProvider`, expone un ledger de llamadas tipado como `BudgetCallRecord` y un snapshot para los informes, sin leer variables de producto ni claves demo.

**Blocked by:** 01 — Pipeline de generación observable y superficie pública de la API; 02 — Workspace `evals`, tooling del monorepo y contratos de datasets.

Status: done

- [x] Parseo/formato de nano-USD y costos por componente son exactos con BigInt y cubren 9 decimales y fronteras de 1 nano-USD sin floats.
- [x] `:free` vale cero; modelo no free sin precios o con precios inválidos falla cerrado antes de llamar al proveedor; no se leen variables de precios de producto.
- [x] La guarda reserva el peor caso de dos intentos HTTP antes de cada llamada, reconcilia `usage`, consume peor caso y detiene ante `usage` faltante/parcial o error de proveedor, bloquea reparaciones por tope, marca violación de presupuesto y detecta concurrencia.
- [x] El decorador implementa `LlmProvider`, expone ledger/snapshot con `BudgetCallRecord` y no llama al proveedor si la reserva no alcanza.
- [x] Guardrail/evidencia: `npm test` con proveedor falso, precios falsos, reloj falso y fetch simulado 429→200 que prueba tope exacto permitido, tope 1 nano-USD menor bloqueado sin fetch, reconciliación, `usage` faltante/parcial, reparación bloqueada, violación y concurrencia; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salida real de `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en `verification/evidence/evals/ticket-06-checks.txt`; revisión de aritmética, precios y corte de presupuesto en `verification/evidence/evals/ticket-06-review.md`.

**Nota de cierre (2026-12-31):** implementado y verificado en `slice/evals`; `money.ts`, `pricing.ts`, `budget-guard.ts` y `budgeted-llm.provider.ts` con BigInt nano-USD, reserva de 2 intentos, peor caso, violación y concurrencia; evals 14 archivos / 102 tests verdes, incluido OpenRouter 429→200 con fetch falso (tope exacto permitido, 1 nano-USD menor bloqueado sin fetch).
