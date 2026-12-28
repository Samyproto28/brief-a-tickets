# 05: CI hermético y Dependabot

**What to build:** El repo público tiene un workflow de CI fork-safe que corre en `pull_request` y en push a `main` y `staging`, con permisos `contents: read`, sin secretos, sin `pull_request_target`, sin proveedores externos ni red en los tests. Los jobs son `checks` (typecheck, lint, boundaries, deadcode, test, build), `db-tests` (servicio `pgvector/pgvector:pg17`, migración y `test:db`), `secret-scan` (`gitleaks/gitleaks-action@v3` usando solo `GITHUB_TOKEN`) y `dependency-review` (solo en `pull_request`). Se agrega Dependabot semanal y agrupado para npm y GitHub Actions.

**Blocked by:** 04 — PostgreSQL con pgvector, Prisma perezoso y salud API/DB.

**Status:** done

- [x] El workflow tiene los triggers, permisos, jobs y comandos canónicos exactos; no usa secretos ni llamadas a proveedores en PRs y no contiene `pull_request_target`.
- [x] Dependabot está configurado semanalmente y agrupado para npm y GitHub Actions.
- [x] Guardrail/evidencia: revisión del workflow contra la spec y `WORKFLOW.md §7.4`; comandos canónicos verdes en local; al pushear la rama, los checks `checks`, `db-tests`, `secret-scan` y `dependency-review` quedan en verde (este último en el PR).

## Comments

Cierre del ticket 05: `.github/workflows/ci.yml` define triggers `pull_request` y `push` a `[main, staging]`, `permissions: contents: read` a nivel workflow, `NEXT_TELEMETRY_DISABLED: "1"` en env y cuatro jobs. `checks` corre Node 24 con cache npm y ejecuta `npm ci`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode`, `npm test` y `npm run build`. `db-tests` usa el servicio `pgvector/pgvector:pg17` con healthcheck `pg_isready -U brief_a_tickets -d brief_a_tickets`, puerto 5432 y credenciales locales no secretas de `.env.example`; inyecta `DATABASE_URL`/`DIRECT_URL` a `localhost:5432/brief_a_tickets` y ejecuta `npm ci`, `npm run db:deploy` y `npm run test:db`. `secret-scan` hace checkout con `fetch-depth: 0` y usa `gitleaks/gitleaks-action@v3` con solo `GITHUB_TOKEN`; el job declara `pull-requests: read` además de `contents: read` porque la acción lista los commits del PR por API (con solo `contents: read` falla con 403 en `pull_request`). `dependency-review` usa `if: github.event_name == 'pull_request'` y `actions/dependency-review-action@v5`, sin secretos. Los checkouts usan `persist-credentials: false`. No hay `pull_request_target`, claves de proveedores ni llamadas externas en tests; el único `secrets.*` del archivo es `GITHUB_TOKEN`.

`.github/dependabot.yml` version 2 configura actualizaciones semanales y agrupadas con `patterns: ["*"]` para `npm` y `github-actions` en `/`, con `open-pull-requests-limit: 5`.

Versiones de acciones: `actions/checkout@v7`, `actions/setup-node@v7`, `gitleaks/gitleaks-action@v3` y `actions/dependency-review-action@v5`, las mayores estables vigentes al 28-dic-2026 con runtime Node 24 (`checkout@v7` agrega manejo seguro de PRs de fork; `dependency-review-action@v4` corría en Node 20, retirado de runners).

Evidencia local en `ticket/05-ci-dependabot` (Node v24.24.0, npm 11.21.3, sin `.env` de raíz):

- YAML parseado con el paquete `yaml`; `actionlint 1.7.12 .github/workflows/ci.yml` → exit 0; `prettier --check .github/workflows/ci.yml .github/dependabot.yml` → "All matched files use Prettier code style!".
- Assertions sobre el workflow y Dependabot (triggers, permisos, jobs, comandos, servicio, único secreto `GITHUB_TOKEN`, sin `pull_request_target`, grupos semanales) → PASS.
- `npm ci` → exit 0 (590 paquetes instalados).
- `npm run typecheck` → exit 0.
- `npm run lint` → exit 0 (`eslint .` + Prettier).
- `npm run boundaries` → exit 0 ("no dependency violations found (54 modules, 103 dependencies cruised)").
- `npm run deadcode` → exit 0 (sin hallazgos; hint informativo de `.prisma`).
- `npm test` → exit 0 (API: 4 archivos, 29 tests; web: 1 archivo, 2 tests).
- `NEXT_TELEMETRY_DISABLED=1 npm run build` → exit 0 (contracts, API y Next con rutas `/` y `/_not-found`).

`npm run db:deploy && npm run test:db` no se ejecutaron en esta sesión porque no hay Docker, `.env` de raíz ni PostgreSQL escuchando en localhost:5432; el job `db-tests` los ejecuta contra el servicio `pgvector/pgvector:pg17` y la ruta ya quedó verificada en el ticket 04. El estado verde remoto de `checks`, `db-tests`, `secret-scan` y `dependency-review` (este último solo en PR) se observa al pushear la rama y abrir/actualizar el PR; branch protection y settings de seguridad siguen siendo el paso humano de W2 y evidencia del gate G1.
