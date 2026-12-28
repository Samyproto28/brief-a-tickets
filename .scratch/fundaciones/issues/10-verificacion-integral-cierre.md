# 10: Verificación integral y cierre de fundaciones

**What to build:** La slice queda cerrada localmente con evidencia real y lista para el gate G1. Se verifica la cobertura 1:1 de cada obligación de la spec contra los tickets implementados, se ejecutan todos los comandos canónicos aplicables, se confirma que el blueprint de Render, la plantilla de entorno y el CI quedan listos para que el dueño ejecute W2 después del merge, y se deja preparado el checklist de evidencia de gate: links de checks verdes en el PR, salida de `gh api` de branch protection, capturas de settings de seguridad, `curl` de `/health` y `/api/status` en staging y producción, log JSON de `/health` en staging y capturas de la portada web en ambos ambientes. No se hace deploy, no se configuran servicios, no se hace merge y no se corrige alcance fuera de la spec.

**Blocked by:** 01 — Baseline del monorepo y portada mínima web; 02 — Contratos públicos, configuración validada y estado público de la API; 03 — Logger JSON con allowlist y registro de requests; 04 — PostgreSQL con pgvector, Prisma perezoso y salud API/DB; 05 — CI hermético y Dependabot; 06 — Blueprint de deploy gratuito y preparación del smoke; 07 — ADR-0003 y coherencia de WORKFLOW.md con embeddings de costo cero; 08 — ADRs restantes, glosario, licencia y borrador de seguridad; 09 — CONSTRAINTS.md y threat model v1.

Status: done

- [x] Cada obligación de la spec está cubierta por un ticket cerrado o por una evidencia de gate identificada; no hay alcance agregado fuera de la spec.
- [x] Guardrail/evidencia: `npm ci`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode`, `npm test`, `npm run build` y `npm run db:deploy && npm run test:db` ejecutados con salida real en verde.
- [x] El blueprint de Render, la plantilla de entorno y el workflow de CI quedan confirmados como listos para W2; el checklist de evidencia de staging/producción y settings queda preparado para el gate posterior al merge.
- [x] El repo queda sin artefactos temporales ni secretos; la salida final incluye cobertura spec → tickets y qué quedó sin control (si algo).

## Comments

Cierre local del ticket 10 (28-dic-2026) en `ticket/10-verificacion-integral-cierre`, con tickets 01–09 mergeados en `slice/fundaciones` (tip `6b8a697`) y sin cambios de producto. La slice queda implementada y lista para revisión y para que el dueño ejecute W2 y el smoke; G1 no se declara verde todavía.

### Evidencia ejecutada

Entorno: Node v24.24.0, npm 11.21.3, worktree sin `.env` raíz y sin Docker. Comandos corridos desde estado limpio:

- `npm ci` → exit 0 (590 paquetes). Reporta 4 vulnerabilidades high preexistentes (`prisma`, `@prisma/config`, `effect`, `deepmerge-ts`); sin cambios de lockfile.
- `npm run typecheck` → exit 0 (contracts, API con `prisma generate` y `tsc --noEmit`, web con `next typegen` y `tsc --noEmit`).
- `npm run lint` → exit 0 (`eslint .` y Prettier: "All matched files use Prettier code style!").
- `npm run boundaries` → exit 0 ("no dependency violations found (54 modules, 103 dependencies cruised)").
- `npm run deadcode` → exit 0 (knip sin hallazgos; solo hint informativo de `.prisma`).
- `npm test` → exit 0 (API: 4 archivos, 29 tests; web: 1 archivo, 2 tests; total 31).
- `npm run build` → exit 0 (contracts, API y Next con rutas `/` y `/_not-found`).
- `npm run db:deploy && npm run test:db` con PostgreSQL 18.7 + pgvector 0.8.1 temporal en `/home/samuel/.local/share/pg-t10`, `DATABASE_URL`/`DIRECT_URL` inyectadas solo al comando y sin `.env`: `db:deploy` exit 0 aplicó `20261228000000_enable_pgvector`; segunda corrida exit 0 ("No pending migrations to apply."); `test:db` exit 0 (1 archivo, 2 tests): 200 `{db:"ok",pgvector:true}` y 503 `{"error":{"code":"SERVICE_UNAVAILABLE","message":"Service unavailable"}}` sin strings internos; extensión `vector=0.8.1` intacta después. Servidor detenido y directorio temporal eliminado.
- Sanity checks: estados de tickets 01–10 en `done`; sin `pull_request_target`; `.env.example` solo placeholders, flags en false y sin `OPENROUTER_API_KEY_EMBEDDINGS`; `render.yaml` con `api-prod` (`main`), `api-staging` (`staging`), plan free, health `/health`, proveedores y flags correctos, `sync: false` en DB y origen, sin secretos, y validación contra el JSON Schema de Render OK; `ci.yml` con triggers `pull_request` y push a `main`/`staging`, `permissions: contents: read`, cuatro jobs y comandos canónicos, solo `secrets.GITHUB_TOKEN` en `secret-scan`, `dependency-review` solo en PR y `actionlint` OK; Dependabot semanal agrupado; `git grep` sin supresiones nuevas ni stubs; `git ls-files` solo versiona `.env.example`, sin artefactos temporales; `gitleaks dir` sobre el árbol versionado sin hallazgos.

### Cobertura spec → tickets/evidencia

| Obligación de la spec | Ticket / evidencia | Estado |
|---|---|---|
| US1–US8, US10, US46, US47, US49 (monorepo, stack, TS estricto, lint y formato, boundaries, deadcode, scripts canónicos, alcance acotado, portada sin lógica ni datos, tests herméticos) | Tickets 01, 02, 04 y 05; `npm ci`, `typecheck`, `lint`, `boundaries`, `deadcode`, `test` y `build` en verde; sin `evals/` ni features fuera de alcance | Cubierta |
| US9 (Vitest en cada workspace) | Ticket 01; suites Vitest en `apps/api` y `apps/web`; `packages/contracts` con `vitest` y script `test` (`vitest run --passWithNoTests`) desde la revisión de `@code-review` | Cubierta; `packages/contracts` no agrega configuración ni seam propio porque sus esquemas se cubren por los tests HTTP de la API según Testing Decisions |
| US11–US17 (compose, migración `vector`, `db:deploy`/`db:migrate`, `/health` 200 y 503 genérico, falla con conexión inválida sin tocar la extensión) | Ticket 04; migración aplicada y `test:db` real contra PostgreSQL 18.7 + pgvector 0.8.1 local | Cubierta en local; `docker-compose.yml` revisado estático (sin Docker aquí); `test:db` contra Neon staging pendiente por `.env` ausente |
| US18–US23, US36, US48 (contratos, configuración Zod, flags false, producción sin fake, arranque sin claves, `/api/status` sin DB, `.env.example`) | Tickets 02 y 07; `npm test` (config y HTTP sin DB) y verificación de `.env.example` | Cubierta en local; smoke de `/api/status` en staging y producción pendiente |
| US24–US26 (logger JSON con allowlist, descarte de prohibidos, prueba por API pública) | Ticket 03; `npm test` (logger y request logging) | Cubierta |
| US27–US28 (`helmet`, CORS por allowlist) | Ticket 02; `npm test` HTTP | Cubierta |
| US29–US35 (CI fork-safe, jobs y comandos, `pgvector` en `db-tests`, `gitleaks`, `dependency-review`, Dependabot) | Ticket 05; `ci.yml`, `dependabot.yml`, `actionlint` y assertions locales | Configuración cubierta; checks remotos verdes pendientes de push y PR |
| US37–US38 (ADR-0003 y coherencia de `WORKFLOW.md` con embeddings de costo cero) | Ticket 07; ADR-0003 y secciones §1.2, §3.1, §7.3, §7.5 y §11.5 ajustadas; menciones diferidas §10.2, §10.4 y §10.6 anotadas | Cubierta; revisión del dueño en PR pendiente |
| US39–US40 (blueprint de Render) | Ticket 06; `render.yaml` validado con assertions y JSON Schema | Configuración cubierta; ejecución de W2 pendiente |
| US41–US43 (ADRs 0001–0005, glosario, `CONSTRAINTS.md`, threat model v1, `LICENSE`, `SECURITY.md` borrador) | Tickets 07, 08 y 09; archivos versionados | Publicada; revisión del dueño en PR pendiente |
| US44–US45, US50 (evidencia de gate, web en staging y producción, evidencia enlazada desde el tablero) | Tickets 06 y 10; checklist W2 y smoke preparado; `.scratch/SPRINT.md` actualizado | Pendiente de W2, smoke y G1; no se declara verde |

Las Implementation Decisions, Testing Decisions y el Out of Scope se revisaron contra archivos y comandos reales. No hay alcance agregado fuera de la spec. La única observación menor es US9 en `packages/contracts` (arriba).

### W2 y gate G1: pasos del dueño, sin marcar

Confirmado que `.env.example`, `render.yaml` y `.github/workflows/ci.yml` están listos para W2. El checklist base vive en el cierre del ticket 06; queda pendiente y sin ejecutar:

- [ ] Merge squash de `slice/fundaciones` a `main` con `checks`, `db-tests`, `secret-scan` y `dependency-review` verdes en el PR #1; crear o sincronizar la rama `staging` desde `main`.
- [ ] Render: sincronizar el Blueprint, crear `api-prod` y `api-staging` en plan Free; cargar `DATABASE_URL` y `DIRECT_URL` de Neon `main`/`staging` y `WEB_ORIGIN` de Vercel; confirmar flags false y proveedores por ambiente; no cargar claves de proveedor; verificar en los logs del build que `npm run db:deploy` aplicó la migración o reportó que no hay migraciones pendientes antes de continuar.
- [ ] Vercel: importar `brief-a-tickets` con Root Directory `apps/web`, producción en `main` y preview en `staging`; cargar `NEXT_PUBLIC_API_URL` por ambiente.
- [ ] Neon: confirmar ramas `main`, `staging` y `eval` y que cada API usa la rama correcta.
- [ ] GitHub: branch protection en `main` con PR obligatorio, checks requeridos `checks`, `db-tests`, `secret-scan` y `dependency-review`, conversaciones resueltas, squash y sin force-push; activar secret scanning, push protection, private vulnerability reporting y Dependabot alerts; guardar salida de `gh api` y capturas en `verification/evidence/fundaciones/`.
- [ ] Smoke post-W2 (después de confirmar en los logs del build de Render que `npm run db:deploy` aplicó la migración o está al día): `GET /health` 200 `{db:"ok",pgvector:true}` y `GET /api/status` con tres flags en false en staging y producción; log JSON de `/health` en staging mostrando la allowlist; capturas de la portada web en ambos ambientes; guardar salidas, log y capturas en `verification/evidence/fundaciones/` sin secretos.
- [ ] Cierre G1: `@code-review` sin hallazgos serios desde `fundaciones-start`, revisión del dueño de `CONSTRAINTS.md`, threat model v1, `GLOSSARY.md`, ADRs 0001–0005, `LICENSE` y `SECURITY.md`, tablero actualizado y `@retro`.

### Qué quedó sin control o pendiente

- Ejecución real de `db:deploy` y `test:db` contra Neon staging: **sin control / pendiente** porque `/home/samuel/Brief_tickets/.env` no existe en este entorno. No se inventaron credenciales ni se creó `.env`; la evidencia usa PostgreSQL 18.7 + pgvector 0.8.1 temporal local y el job `db-tests` de CI queda pendiente de push.
- Checks remotos de CI, branch protection y settings de seguridad: pendientes de push y W2; solo se verificó la configuración y se corrieron los comandos locales.
- Deploy y smoke de staging y producción: pendientes de W2 y ejecución del dueño; todavía no hay evidencia en `verification/evidence/fundaciones/`.
- `@code-review` y aprobación del dueño en el PR: pendientes.
- 4 vulnerabilidades high preexistentes en dependencias (`prisma`/`@prisma/config` hacia `effect` y `deepmerge-ts`): pendientes de triage aparte; `dependency-review` solo evalúa el diff del PR.
- Controles de producto de evals (`evals:check`, `evals:real`, `evals/`, ADR-0006): pendientes de la slice `evals` y marcados PENDIENTES en `CONSTRAINTS.md`.
- `docker-compose.yml`: no ejecutado en este entorno por falta de Docker; revisado estáticamente y alineado con la imagen `pgvector/pgvector:pg17` de CI.

### Revisión de `@code-review` (28-dic-2026)

Correcciones de la revisión en la rama `fix/code-review-1` (sin cambiar el estado de G1, que sigue pendiente de checks remotos, W2, smoke y revisión del dueño):

- Deploy: `render.yaml` ahora ejecuta `npm run db:deploy` al final del `buildCommand` de `api-prod` y `api-staging`, para aplicar la migración idempotente de `vector` a cada rama de Neon durante el build sin salir de `plan: free`. W2 y el smoke verifican la migración en los logs del build antes de probar `/health`; queda reflejado en `docs/adr/0004-deploy-gratis.md` y en el checklist de los tickets 06 y 10.
- Vitest en contratos: `packages/contracts` declara `vitest` y script `test` (`vitest run --passWithNoTests`), sin agregar un seam de pruebas separado; los contratos siguen cubiertos por los tests HTTP de la API.
- Documentación: `NEXT_PUBLIC_API_URL` aclarado como diferido a `flujo-demo`; permiso de lectura `pull-requests: read` de `secret-scan` documentado en `WORKFLOW.md`, ADRs 0001 y 0005, threat model, spec y arquitectura; ADR-0002 alineado con presupuesto USD 0 y límites de modelos free sin crédito; merge commits de integración de slice exentos de Conventional Commits en `WORKFLOW.md` §13.2 y ADR-0005; tickets con `Status: done` plano; `GLOSSARY.md`, `CONSTRAINTS.md`, ADRs, threat model, `LICENSE` y `SECURITY.md` enlazados desde `.scratch/SPRINT.md`.
- API: `ApiHttpException` toma solo `ApiErrorCode` y deriva status y mensaje de un mapa único; `HealthService.check()` tiene una única salida 503 genérica; comportamiento HTTP y de `/health` preservado por los tests existentes.
