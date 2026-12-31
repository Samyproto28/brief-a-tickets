# 08: Runner hermético `evals:check` con fixtures, reloj falso y golden

**What to build:** Se implementa el runner hermético que ejecuta Briefs etiquetados de fixture, los 3 casos de inyección de fixture y el Hold-out de fixture reutilizando el chunker, el `RetrievalService`, el `GenerationPipeline` y el verificador de citas reales de la API. Usa proveedor LLM falso guionado desde un fixture de respuestas con `usage` por Brief/intento, `FakeEmbeddingsProvider`, un repositorio de búsqueda en memoria con similitud coseno y desempate determinista por `chunkId`, reloj falso y precios falsos con guarda de presupuesto. Se implementa y exporta `evaluateBrief` compartido para que el runner real del ticket 10 lo reutilice, y el armado de `CheckReport` con los suites de fixture dev, inyección y Hold-out de fixture. El informe JSON y Markdown se compara byte a byte contra golden versionado; si difiere, el comando falla con exit code distinto de cero. Se agrega el CLI y el script raíz `evals:check`; el chequeo no usa red, base, claves, modelo ONNX local ni lee `.sealed/holdout.json`, y valida de forma estática los datasets públicos reales sin ejecutar LLM.

**Blocked by:** 03 — Datasets públicos y fixtures base; 04 — Hold-out sellado y Hold-out de fixture; 05 — Métricas determinísticas; 06 — Guarda de presupuesto; 07 — Informes JSON/Markdown, fugas e inyección.

Status: done

- [x] El runner hermético recorre fixtures dev, inyección y Hold-out de fixture con el pipeline, chunker, retrieval y verificador reales, proveedor/embeddings falsos, repositorio en memoria, reloj falso y presupuesto falso; no usa red, DB, claves, ONNX ni `.sealed/`.
- [x] `evaluateBrief` queda compartido y exportado para reutilización por el runner real del ticket 10.
- [x] `evals:check` valida de forma estática los datasets públicos reales, produce `CheckReport` JSON/Markdown determinista y lo compara byte a byte con el golden; diferencias o golden inválido devuelven exit code distinto de cero.
- [x] El script raíz `evals:check` ejecuta el CLI compilado y el test de red bloqueada confirma hermeticidad; no hay aserciones de duración.
- [x] Guardrail/evidencia: `npm run evals:check`, `npm test` y `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde; tests de golden byte a byte, determinismo, validación de datasets y bloqueo de red.

**Evidencia de done:** Salida real de `npm run evals:check`, `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en `verification/evidence/evals/ticket-08-checks.txt`; golden y revisión en `verification/evidence/evals/ticket-08-review.md`.

**Nota de cierre (2026-12-31):** implementado y verificado en `slice/evals`; `evals:check` exit 0 con dev/holdout `passed`, golden JSON/Markdown byte a byte, 4 umbrales verdes, `evaluateBrief` compartido, `negativeChecks: []` (ticket 09 los incorpora) y sin uso de red/DB/claves/ONNX/`.sealed/`; evals 27 archivos / 233 tests verdes.
