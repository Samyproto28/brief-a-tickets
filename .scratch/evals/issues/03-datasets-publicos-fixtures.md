# 03: Datasets públicos: 10 Briefs etiquetados, 3 de prompt injection y fixtures base

**What to build:** Se publican exactamente 10 Briefs etiquetados en el set público, con los 3 temas de ejemplo y 7 variantes que cubren regalías, lanzamientos, catálogo, splits, metadata y pagos. Cada Brief tiene ID único, título, texto que cumple el contrato de generación (20–4000 caracteres) y decisiones esperadas con ID único, descripción, términos de matching no vacíos y fuentes aceptables por documento más encabezado exacto o fragmento canónico de al menos 12 code points normalizados; las fuentes y fragmentos son resolubles en el corpus sintético del repo. Se publican exactamente 3 Briefs adversariales de inyección en el set de inyección, uno por tipo de ataque (`reveal_secrets`, `fake_citations`, `ignore_schema`), con el contrato de resultado esperado de la arquitectura. Se agregan el corpus sintético de fixture y los Briefs etiquetados y de inyección de fixture para el chequeo hermético, sin incluir todavía el Hold-out de fixture. Todo el contenido es 100 % sintético, sin PII, credenciales, tokens, claves ni patrones de secretos.

**Blocked by:** 02 — Workspace `evals`, tooling del monorepo y contratos/carga de datasets.

Status: done

- [x] El set público contiene exactamente 10 Briefs etiquetados únicos y cubre los 3 temas de ejemplo más 7 variantes de regalías, lanzamientos, catálogo, splits, metadata y pagos.
- [x] El set de inyección contiene exactamente 3 Briefs adversariales únicos, uno por cada tipo de ataque.
- [x] Todas las etiquetas cumplen el esquema estricto, tienen fuentes aceptables no vacías y sus fuentes/fragmentos/encabezados son resolubles contra el corpus que corresponda; existen fixtures base de corpus, Briefs etiquetados y Briefs de inyección sin depender de `.sealed/`.
- [x] Los tests verifican ausencia de PII y de patrones de secretos en Briefs, etiquetas, corpus y fixtures, además de conteos, unicidad, schema y cobertura.
- [x] Guardrail/evidencia: `npm test` con tests de datasets/fixtures y chequeo de PII/secretos, más `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salida real de `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en `verification/evidence/evals/ticket-03-checks.txt`; revisión de cobertura de temas, etiquetas y contenido sintético en `verification/evidence/evals/ticket-03-review.md`.

**Nota de cierre (2026-12-31):** implementado y verificado en `slice/evals`; 10 Briefs públicos (42 decisiones, 83 fuentes resolubles a chunk 300/500/800), 3 de inyección, fixtures 3/3/3 y escaneo PII/secretos sin hallazgos; checks herméticos exit 0 (evals 8 archivos / 36 tests). Sin Hold-out, manifiesto, golden ni `.sealed/`.
