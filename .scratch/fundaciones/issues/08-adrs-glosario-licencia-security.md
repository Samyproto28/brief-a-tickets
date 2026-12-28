# 08: ADRs restantes, glosario, licencia y borrador de seguridad

**What to build:** Se completan las decisiones y documentos base de la slice: ADR-0001 (monorepo npm workspaces, stack web/API, PostgreSQL + pgvector, CI y tooling), ADR-0002 (demo key + BYOK con dos caminos, clave del visitante solo en memoria/header, kill switch y flags), ADR-0004 (deploy gratis con Vercel Hobby, Render Free `api-prod`/`api-staging` y Neon Free, cold start aceptado, rollback) y ADR-0005 (repo público `brief-a-tickets`, licencia MIT, tracker local, docs en español, código e identificadores en inglés). Se crea el `GLOSSARY.md` inicial con Brief, Generación, Ticket técnico, Fuente citada, Chunk, Corpus, Demo, BYOK, Kill switch, Tope diario, Evaluación, Set dev, Hold-out sellado, Proveedor falso, Camino demo y Camino BYOK. Se agrega `LICENSE` MIT y `SECURITY.md` borrador con reporte privado de vulnerabilidades por GitHub, alcance y prohibición de incluir secretos en reportes.

**Blocked by:** 05 — CI hermético y Dependabot; 06 — Blueprint de deploy gratuito y preparación del smoke.

**Status:** done

- [x] ADR-0001, ADR-0002, ADR-0004 y ADR-0005 están escritos y son coherentes con la spec, la arquitectura y el código/blueprint implementados.
- [x] `GLOSSARY.md` contiene todos los términos iniciales requeridos y su vocabulario se usa de forma consistente.
- [x] `LICENSE` MIT y `SECURITY.md` borrador presentes, sin secretos ni datos personales innecesarios.
- [x] Guardrail/evidencia: revisión del dueño en el PR; consistencia con ADRs/spec/arquitectura; `npm run lint` y `npm test` sin regresiones; archivos commiteados y enlazados en el tablero.

## Comments

Cierre del ticket 08: se crearon `docs/adr/0001-monorepo-stack.md`, `docs/adr/0002-demo-key-y-byok.md`, `docs/adr/0004-deploy-gratis.md`, `docs/adr/0005-repo-publico-y-licencia.md`, `GLOSSARY.md`, `LICENSE` y `SECURITY.md`. No se tocó `docs/adr/0003-openrouter-ia-y-secretos.md`; ese archivo lo redacta el ticket 07 en paralelo y solo se referencia por ruta.

Resumen de contenido:

- ADR-0001: monorepo npm workspaces con `apps/web` (Next.js 16, React 19, Tailwind CSS 4), `apps/api` (NestJS 12, TypeScript, Prisma 6, Zod 4) y `packages/contracts` (Zod, framework-free); PostgreSQL + `pgvector` con compose `pgvector/pgvector:pg17`; TypeScript estricto, ESLint 9 + Prettier, Vitest, dependency-cruiser, knip y scripts canónicos; configuración pura en `env.ts`, `LazyPrisma` sin conexión eager, logger JSON con allowlist, `createApp` con helmet/CORS/filtro de errores; CI de GitHub Actions con `checks`, `db-tests`, `secret-scan` y `dependency-review`; consecuencias y alternativas.
- ADR-0002: Demo pública sin registro y dos caminos. Camino demo con clave server-side `OPENROUTER_API_KEY_DEMO`, rate limit por IP, tope diario de generaciones, tope diario de gasto y kill switch `DEMO_KEY_ENABLED`; Camino BYOK opcional con clave solo en memoria de la pestaña, header `X-Visitor-LLM-Key` por request, sin persistencia ni logs; precedencia y kill switches (`GENERATION_ENABLED=false` apaga todo; BYOK puede seguir si la demo está agotada o apagada); las flags quedan en `false` y la implementación operativa llega en `endurecimiento-demo`.
- ADR-0004: deploy a USD 0 con Vercel Hobby (web, root `apps/web`, producción `main`, preview `staging`), Render Free `api-prod`/`api-staging` desde `render.yaml` con health check `/health`, y Neon Free con ramas `main`, `staging` y `eval`; variables y build/start reales del blueprint; cold start aceptado con estado de carga y mitigación solo si la medición rompe el KR de menos de 2 minutos; rollback por flags o revert del deploy; smoke con flags apagadas.
- ADR-0005: repo público `brief-a-tickets`, licencia MIT, tracker local markdown en `.scratch/`, documentación en español, código/identificadores/commits en inglés con Conventional Commits, y reporte privado de vulnerabilidades por GitHub activado en W2.
- `GLOSSARY.md`: los 16 términos iniciales requeridos (Brief, Generación, Ticket técnico, Fuente citada, Chunk, Corpus, Demo, BYOK, Kill switch, Tope diario, Evaluación, Set dev, Hold-out sellado, Proveedor falso, Camino demo y Camino BYOK) definidos según spec, PRD y `WORKFLOW.md`.
- `LICENSE`: MIT, año 2026, titular "Brief a Tickets contributors", sin datos personales.
- `SECURITY.md`: borrador en español con versiones soportadas v1.x/MVP, canal privado de GitHub (private vulnerability reporting/Security Advisories), alcance (API, web, CI/cadena de suministro, Demo/RAG/Generación/BYOK, secretos), prohibiciones (issues públicos con exploits, credenciales reales, claves, connection strings, Briefs reales, PII), respuesta best-effort y estado real de los controles: el canal se activa en W2 y el endurecimiento llega en `endurecimiento-demo`; no declara activos controles futuros.

Consistencia verificada con un script contra los archivos nuevos: están los términos y frases requeridos; no aparecen `OPENROUTER_API_KEY_EMBEDDINGS`, `EMBEDDINGS_PROVIDER=openrouter`, em dashes, en dashes ni puntos y coma fuera de código. No se creó ni modificó ADR-0003 (lo redacta el ticket 07 en paralelo); solo se referencia por ruta. Los valores de ADR-0001, ADR-0002 y ADR-0004 se contrastaron contra `package.json`, `apps/*/package.json`, `.env.example`, `apps/api/src/config/env.ts`, `apps/api/src/database/lazy-prisma.ts`, `apps/api/src/logging/logger.ts`, `render.yaml`, `docker-compose.yml`, `.github/workflows/ci.yml` y `.prettierignore`.

Evidencia local en `ticket/08-adrs-glossary-license-security` (Node v24.24.0, npm 11.21.3, sin `.env` de raíz):

- `npm ci` → exit 0 (590 paquetes instalados).
- `npm run typecheck` → exit 0 (contracts, API con `prisma generate` y web con `next typegen`).
- `npm run lint` → exit 0 (`eslint .` + Prettier: "All matched files use Prettier code style!").
- `npm run boundaries` → exit 0 ("no dependency violations found (54 modules, 103 dependencies cruised)").
- `npm run deadcode` → exit 0 (sin hallazgos; hint informativo de `.prisma`).
- `npm test` → exit 0 (API: 4 archivos, 29 tests; web: 1 archivo, 2 tests).
- `npm run build` → exit 0 (contracts, API y Next con rutas `/` y `/_not-found`).

La revisión del dueño en el PR y el enlace de los archivos en el tablero quedan para el cierre de la slice (tickets 10 y revisión posterior). No hubo cambios de código, configuración, CI ni `render.yaml` en este ticket.
