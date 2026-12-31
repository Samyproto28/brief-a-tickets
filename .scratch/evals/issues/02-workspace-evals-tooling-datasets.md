# 02: Workspace `evals`, tooling del monorepo y contratos/carga de datasets

**What to build:** Se incorpora el workspace npm privado de evaluación con build, typecheck y tests propios, y se actualiza `package-lock.json` de modo que `npm ci` instale el workspace sin agregar dependencias de producto. El monorepo construye contratos, API y evaluación en orden antes de la web; typecheck, tests y límites de import incluyen el workspace; dependency-cruiser permite solo el consumo de la API y los contratos por sus entradas públicas y prohíbe que apps o contratos dependan de evaluación; knip y ESLint reconocen el workspace y sus entry points; el formato ignora golden e informes generados. El workspace incorpora la resolución de rutas ancladas a la raíz del repo para datasets, fixtures, manifiesto e informes, independiente del directorio de ejecución. Se implementan los esquemas Zod estrictos y los loaders/validadores de Briefs etiquetados y Briefs de inyección con orden estable, unicidad de IDs, decisiones/términos/fuentes obligatorios, requisitos de encabezado o fragmento canónico y errores saneados sin texto de Brief. El script `test:db` raíz conserva una sola propiedad: este ticket no agrega pruebas de base al workspace; el ticket 11 es el único que suma el test de base de evaluación al comando raíz. No se crean CLIs ni stubs de comandos futuros.

**Blocked by:** 01 — Pipeline de generación observable, puertos de repositorio y superficie pública de evaluación en la API.

Status: done

- [x] El workspace privado compila, tipa y corre tests; `package-lock.json` actualizado permite `npm ci` limpio sin dependencias de producto nuevas.
- [x] `paths.ts` resuelve datasets, fixtures, manifiesto e informes desde la raíz del repo y los tests verifican independencia del directorio de ejecución.
- [x] Los esquemas y loaders validan Briefs etiquetados y de inyección con `.strict()`, unicidad, conteos, decisiones/términos/fuentes no vacíos y encabezado o fragmento canónico ≥12 code points normalizados; los errores no filtran contenido.
- [x] dependency-cruiser, knip, ESLint, Prettier y scripts raíz quedan integrados; la prueba de import por entrada pública de la API pasa sin imports profundos.
- [x] El `test:db` raíz no incorpora todavía el test de base del workspace y no hay CLIs ni stubs sin implementar.
- [x] Guardrail/evidencia: `npm ci`, `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde, con tests unitarios de esquemas/loaders/rutas y fixtures válidos e inválidos.

**Evidencia de done:** Salida real de `npm ci`, `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en `verification/evidence/evals/ticket-02-checks.txt`; revisión del tooling, límites y contratos en `verification/evidence/evals/ticket-02-review.md`.

**Nota de cierre (2026-12-31):** implementado y verificado en `slice/evals`; workspace `@brief-a-tickets/evals` con 27 tests herméticos, tooling raíz integrado y `test:db` API-only (8 archivos / 130 tests verdes sobre PostgreSQL 18.7 + pgvector 0.8.1 local).
