# Ticket 02 — revisión de tooling y contracts/carga de datasets

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `d1fe97fda6afa08c1a9bf2d54785095b6d4d5c3d`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: workspace privado `evals`, tooling raíz (workspaces, scripts, dependency-cruiser, knip, ESLint, Prettier), rutas ancladas al repo y esquemas/loaders de Briefs etiquetados e inyección de prompt. Sin CLIs, stubs, datasets reales, Hold-out, métricas, presupuesto ni reportes.

## Contrato de arquitectura

| Contrato                                                                                                                                                                                                           | Implementación                                                                    | Verificación                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Workspace privado `@brief-a-tickets/evals`, `type: module`, scripts `build`/`typecheck`/`test`, deps solo API/contracts/zod y dev deps ya usadas; lockfile actualizado y `npm ci` limpio                           | `evals/package.json`, `evals/tsconfig*.json`, `package-lock.json`, `package.json` | `npm ci` exit 0; `ls -l node_modules/@brief-a-tickets` muestra el link `evals -> ../../evals`                  |
| `evals` importa API y contratos solo por entradas públicas; sin imports profundos ni hacia `web`; apps/packages no dependen de `evals`                                                                             | `.dependency-cruiser.cjs`, `evals/src/config/paths.ts`, tests                     | `npm run boundaries`; probe temporal de violaciones (eliminado) y test `public-entry.spec.ts`                  |
| Orden raíz: build `contracts → api → evals → web`; typecheck y tests construyen contracts+api antes e incluyen `evals`; `boundaries` incluye `evals`; `test:db` sigue siendo solo API                              | `package.json`                                                                    | `npm test`, `npm run typecheck`, `npm run boundaries`, `npm run test:db`                                       |
| `knip` reconoce `evals` y la entrada pública `apps/api/src/eval.ts`, sin suprimir código muerto                                                                                                                    | `knip.json`                                                                       | `npm run deadcode` sin hallazgos (solo hints preexistentes de `.agents/**` y `.prisma`)                        |
| ESLint incluye `evals/**/*.ts`; Prettier ignora `evals/fixtures/golden/` y `evals/reports/`                                                                                                                        | `eslint.config.mjs`, `.prettierignore`                                            | `npm run lint`                                                                                                 |
| `paths.ts` ancla evals, briefs, prompt-injection, fixtures, reports y manifiesto a la raíz del repo vía `repoRootPath()` de `@brief-a-tickets/api/eval`, independiente del cwd                                     | `evals/src/config/paths.ts`                                                       | `evals/test/unit/paths.spec.ts` (incluye `process.chdir` a un temp dir)                                        |
| Esquemas Zod estrictos: acceptableSource (source + heading o canonicalFragment ≥12 code points normalizados), decision, labelledBrief, ataque y promptInjectionBrief; sin campos extra                             | `evals/src/datasets/schemas.ts`                                                   | `evals/test/unit/datasets-schemas.spec.ts` (NFKC, minúsculas, whitespace, code points, `.strict()`)            |
| Loaders: un Brief JSON por archivo, conteos 10/3 por defecto y configurables para fixtures, orden estable por `id`, unicidad de IDs/decisiones/ataques, rechazo de JSON/UTF-8/esquema inválidos y errores saneados | `evals/src/datasets/load-briefs.ts`, `evals/src/datasets/index.ts`                | `evals/test/unit/datasets-load.spec.ts` (fixtures válidos e inválidos en temp dirs, sin filtrado de contenido) |
| Vitest hermético con preload de bloqueo de red                                                                                                                                                                     | `evals/vitest.config.ts`, `evals/test/helpers/block-outbound-network.mjs`         | `evals/test/unit/network-guard.spec.ts` y preload activo durante los 27 tests                                  |

## Decisiones de implementación

- **Errores de datasets:** `DatasetValidationError` expone un `code` enumerado con mensajes estáticos por código; no incluye path, nombre de archivo, brief, etiquetas, IDs ni fragmentos de JSON. Los `Zod` issues no se reenvían para evitar que valores recibidos (por ejemplo enums inválidos) se filtren.
- **`canonicalFragment`:** se valida longitud sobre el texto normalizado (NFKC → minúsculas → colapso de `\s+` a un espacio → trim) contando code points con `Array.from`, no unidades UTF-16; un fragmento de 11 símbolos suplementarios falla aunque `String.length` sea 22.
- **Carga y cwd:** los loaders aceptan `{ directory?, expectedCount? }`; sin `directory` usan los paths anclados y cualquier path relativo se resuelve con `resolveRepoPath` de la API. La lectura de directorios/archivos ordena nombres por code points y la salida final por `id`.
- **Dependency-cruiser:** dependency-cruiser 18 ignora `exportsFields` por defecto, por lo que `@brief-a-tickets/api/eval` queda sin resolver mientras `@brief-a-tickets/contracts` resuelve a `node_modules/.../dist/index.js`. Las reglas de `evals` aceptan la specifier exacta `@brief-a-tickets/api/eval` y prohíben cualquier otro path de API (resuelto o no), imports directos a `apps/api`, `apps/web`, `packages/contracts`, otros workspaces y dependencias de apps/packages hacia `evals`. Se verificó con archivos probe temporales que las reglas reportan violaciones y luego se eliminaron.
- **Fuera de alcance:** no se crearon `src/cli/*`, scripts `evals:check`/`evals:real`/`evals:holdout:*`, `vitest.db.config.ts`, esquemas de Hold-out/manifiesto, datasets reales, fixtures ni directorios de reportes. Tampoco se modificó `apps/api`, `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags ni migraciones.
- **`npm ci` y ONNX:** igual que CI (`.github/workflows/ci.yml`), se ejecutó con `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` para evitar la descarga CUDA de `onnxruntime-node` en Linux local. El comando dejó los cuatro links de workspace correctos.

## Evidencia de checks

Salida real y completa en `verification/evidence/evals/ticket-02-checks.txt`:

- `npm ci` (con `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`): exit 0, 624 packages, 0 vulnerabilities.
- `npm test`: API 30 archivos / 292 tests; web 1/2; contracts sin tests; evals 5 archivos / 27 tests; exit 0.
- `npm run typecheck`: exit 0.
- `npm run lint` (ESLint + Prettier): exit 0.
- `npm run boundaries`: 157 modules / 545 dependencies, 0 violaciones.
- `npm run deadcode`: exit 0.
- `npm run build`: contracts → api → evals → web, exit 0.
- `npm run db:deploy && npm run test:db` contra PostgreSQL 18.7 + pgvector 0.8.1 local (`127.0.0.1:55432`, base descartable `brief_a_tickets_evals`): `No pending migrations to apply.`; API 8 archivos / 130 tests; exit 0.

## Verificación del lead (2026-12-31)

- Revisado el diff completo contra `.scratch/evals/architecture.md`: workspace privado, scripts raíz, orden de build/typecheck/test, reglas de dependency-cruiser (specifier público exacto `@brief-a-tickets/api/eval` + bloqueo de profundos y de apps/packages hacia `evals`), knip, ESLint y Prettier correctos. `test:db` sigue siendo solo API.
- Re-ejecutados por el lead sobre el árbol final: `npm test` (API 30/292, web 1/2, evals 5/27; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (157 módulos / 545 dependencias, 0 violaciones), `npm run deadcode` y `npm run build`, todos exit 0.
- `npm ci` (con `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`) y `npm run db:deploy && npm run test:db` (API 8 archivos / 130 tests) quedaron ejecutados sobre el árbol y registrados en `ticket-02-checks.txt`.
- Ticket 02 marcado `Status: done`; no se tocó `.scratch/SPRINT.md` ni otros tickets.
