# 05: CI hermético y Dependabot

**What to build:** El repo público tiene un workflow de CI fork-safe que corre en `pull_request` y en push a `main` y `staging`, con permisos `contents: read`, sin secretos, sin `pull_request_target`, sin proveedores externos ni red en los tests. Los jobs son `checks` (typecheck, lint, boundaries, deadcode, test, build), `db-tests` (servicio `pgvector/pgvector:pg17`, migración y `test:db`), `secret-scan` (`gitleaks/gitleaks-action@v3` usando solo `GITHUB_TOKEN`) y `dependency-review` (solo en `pull_request`). Se agrega Dependabot semanal y agrupado para npm y GitHub Actions.

**Blocked by:** 04 — PostgreSQL con pgvector, Prisma perezoso y salud API/DB.

**Status:** ready-for-agent

- [ ] El workflow tiene los triggers, permisos, jobs y comandos canónicos exactos; no usa secretos ni llamadas a proveedores en PRs y no contiene `pull_request_target`.
- [ ] Dependabot está configurado semanalmente y agrupado para npm y GitHub Actions.
- [ ] Guardrail/evidencia: revisión del workflow contra la spec y `WORKFLOW.md §7.4`; comandos canónicos verdes en local; al pushear la rama, los checks `checks`, `db-tests`, `secret-scan` y `dependency-review` quedan en verde (este último en el PR).
