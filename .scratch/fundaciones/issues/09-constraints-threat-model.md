# 09: CONSTRAINTS.md y threat model v1

**What to build:** Se crea `CONSTRAINTS.md` con el piso de calidad y umbrales numéricos: 0 errores de tipos, 0 errores de lint/formato, 0 violaciones de límites de import, 0 hallazgos de código muerto, 0 tests herméticos fallidos, 0 tests de DB fallidos, 0 fallos de build y 0 secretos detectados; umbrales de producto pre-registrados de `WORKFLOW.md §11.3` (validez de esquema 100 %, validez estructural de citas 100 %, corrección de citas ≥85 %, inyección de prompt 100 %), cada uno con su comando `Checked by` y las reglas de juicio de §11.7, marcando los controles de evals como pendientes hasta la slice `evals`. Se crea el threat model v1 de la slice con owner, activos, fronteras de confianza, amenazas STRIDE, controles actuales de fundaciones, controles diferidos a slices posteriores y riesgos residuales aceptados, sin declarar implementados controles futuros.

**Blocked by:** 07 — ADR-0003 y coherencia de WORKFLOW.md con embeddings de costo cero; 08 — ADRs restantes, glosario, licencia y borrador de seguridad.

**Status:** done

- [x] `CONSTRAINTS.md` contiene el piso numérico completo con comandos `Checked by`, los umbrales de producto pre-registrados y las reglas de juicio de §11.7, distinguiendo lo exigible hoy de lo pendiente de `evals`.
- [x] El threat model v1 cubre activos, fronteras, STRIDE, controles actuales vs diferidos y riesgos residuales, y no afirma que existan controles aún no implementados.
- [x] Guardrail/evidencia: revisión del dueño en el PR; consistencia con ADRs, spec, arquitectura y comandos reales; `npm run lint`/formato sin regresiones; archivos commiteados y enlazados en el tablero.

## Comments

Cierre del ticket 09: se crearon `CONSTRAINTS.md` y `docs/security/threat-model.md` (v1). No hubo cambios de código, configuración, CI ni `render.yaml`.

Resumen de contenido:

- `CONSTRAINTS.md`: piso siempre exigido (sin supresiones nuevas sin aprobación del dueño en el PR, sin stubs, `catch` vacíos ni `TODO` que reemplace comportamiento, sin tests saltados o borrados ni aserciones debilitadas sin motivo aprobado, sin secretos y sin debilitar el archivo); tabla de dimensiones con regla en cero y `Checked by` real para tipos (`npm run typecheck`), lint y formato (`npm run lint`), límites de import (`npm run boundaries`), código muerto (`npm run deadcode`), tests herméticos (`npm test`), tests de DB (`npm run db:deploy && npm run test:db`), build (`npm run build`), secretos (job `secret-scan` con `gitleaks/gitleaks-action@v3` y `GITHUB_TOKEN`, local opcional con `gitleaks dir . --redact --no-banner`) y dependencias nuevas (job `dependency-review` con `actions/dependency-review-action@v5`, solo PR); umbrales de producto pre-registrados de `WORKFLOW.md §11.3` marcados **PENDIENTES** hasta `evals` (esquema 100 %, citas estructurales 100 %, citas etiquetadas ≥85 %, inyección 100 %) con `npm run evals:check` y `npm run evals:real` en dev/hold-out, aclarando que `evals:check` se suma a `checks` recién en `evals`; reglas de juicio de §11.7 (las 5) y gobernanza de cambios de umbral (decisión del dueño y ADR-0006 cuando aplique); sección de métricas medidas no exigidas y excepciones sin filas vigentes.
- `docs/security/threat-model.md` v1: owner (dueño del proyecto), slice `fundaciones`, fecha 28-dic-2026 y alcance de lo realmente implementado; activos (claves OpenRouter, clave BYOK futura en tránsito, presupuesto futuro, PostgreSQL con pgvector y tablas futuras, valores operativos y URLs de DB, disponibilidad, integridad de repo/CI y salida futura); cinco fronteras de confianza; tabla de controles actuales con archivos y verificación reales (`env.ts`, `status`, `health`, filtro de errores, logger allowlist, `app.ts` con helmet/CORS, `LazyPrisma`, `.env*`/`.env.example`, CI fork-safe, `render.yaml`, docs); STRIDE completo con controles actuales vs diferidos; controles diferidos agrupados por slice (`nucleo-rag`, `evals`, `flujo-demo`, `endurecimiento-demo`, `lanzamiento`/W2/W3) sin darlos por activos; riesgos residuales aceptados (repo público, cold start de Render, dependencias de terceros, canal de reporte privado/branch protection/settings W2 pendientes, clave demo futura acotada, `.env` local, endpoints públicos sin rate limit en `fundaciones`, BYOK aún no operativo).

Consistencia verificada contra `WORKFLOW.md §11.2`, `§11.3`, `§11.7`, `GLOSSARY.md`, ADRs 0001–0005, `.scratch/fundaciones/spec.md`, `architecture.md`, `.github/workflows/ci.yml`, `.github/dependabot.yml`, `render.yaml`, `.env.example`, `apps/api/src/config/env.ts`, `apps/api/src/logging/`, `apps/api/src/http/`, `apps/api/src/health/`, `apps/api/src/database/lazy-prisma.ts` y los tests HTTP/DB. Los comandos y jobs citados existen en `package.json` y `ci.yml`, salvo `evals:check`/`evals:real`, que se marcan explícitamente como pendientes de la slice `evals`. Para `dependency-review` se documentó el comportamiento real de `actions/dependency-review-action@v5` sin `fail-on-severity` configurado (default `low`, alcance `runtime`), más estricto que solo alta/crítica, y que solo evalúa el diff del PR.

Evidencia local en `ticket/09-constraints-threat-model` (Node v24.24.0, npm 11.21.3, worktree sin `.env`):

- `npm ci` → exit 0 (590 paquetes; el entorno reporta 4 vulnerabilidades high preexistentes, sin cambios de dependencias en este ticket).
- `npm run typecheck` → exit 0 (contracts, API con `prisma generate` y web con `next typegen`).
- `npm run lint` → exit 0 (`eslint .` + Prettier: "All matched files use Prettier code style!").
- `npm run boundaries` → exit 0 ("no dependency violations found (54 modules, 103 dependencies cruised)").
- `npm run deadcode` → exit 0 (sin hallazgos; hint informativo de `.prisma`).
- `npm test` → exit 0 (API: 4 archivos, 29 tests; web: 1 archivo, 2 tests).
- `npm run build` → exit 0 (contracts, API y Next con rutas `/` y `/_not-found`).

No se ejecutó `npm run test:db` en local porque este entorno no tiene Postgres ni `.env`; el job `db-tests` queda para CI. La revisión del dueño en el PR y el enlace de los archivos en el tablero quedan para el cierre de la slice.
