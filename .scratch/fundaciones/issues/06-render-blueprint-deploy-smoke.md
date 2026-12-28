# 06: Blueprint de deploy gratuito y preparación del smoke

**What to build:** El repo incluye un blueprint de Render con dos web services: `api-prod` siguiendo la rama `main` y `api-staging` siguiendo la rama `staging`, ambos en plan Free, con build/start de producción y health check en `/health`, sin secretos embebidos y tomando las variables sensibles desde el panel. Staging queda configurado con proveedores fake (`LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=fake`); producción queda con proveedores no fake (`LLM_PROVIDER=openrouter`, `EMBEDDINGS_PROVIDER=local`); las cuatro flags (`GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED`, `ADMIN_INGEST_ENABLED`) quedan en false en ambos ambientes. La app debe arrancar con flags apagadas sin claves de proveedor. Se documenta en el PR la preparación para W2 (Vercel con la portada web, Render, Neon y variables por ambiente) y el checklist de evidencia de smoke para ejecutar después del merge.

**Blocked by:** 04 — PostgreSQL con pgvector, Prisma perezoso y salud API/DB.

Status: done

- [x] El blueprint declara `api-prod` en `main` y `api-staging` en `staging`, plan Free, health check `/health`, build/start de producción y ningún valor secreto embebido.
- [x] Staging usa proveedores fake; producción usa `LLM_PROVIDER=openrouter` y `EMBEDDINGS_PROVIDER=local`; las cuatro flags están en false en ambos ambientes.
- [x] La API arranca con las flags apagadas y sin claves de proveedor; `GET /api/status` responde las tres flags en false.
- [x] Guardrail/evidencia: revisión del blueprint contra la spec; `npm run build` y arranque local del build de producción con `/api/status` operativo; checklist de evidencia de gate listo (curl de `/health` y `/api/status` en staging/prod, log JSON de `/health` en staging, capturas de la web en ambos ambientes, branch protection y settings de seguridad). La ejecución real de W2 y el smoke pertenece al gate G1 posterior al merge.

## Comments

Cierre del ticket 06: `render.yaml` en la raíz define `api-prod` (rama `main`) y `api-staging` (rama `staging`), ambos `type: web`, `runtime: node`, `plan: free`, `autoDeploy: true` y `healthCheckPath: /health`. El build de Render es `npm ci --include=dev && npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api` y el start es `npm start -w @brief-a-tickets/api`; `--include=dev` cubre el caso en que Render fije `NODE_ENV=production` durante el build, y `prisma generate` corre dentro del script `build` del workspace de API. `DATABASE_URL`, `DIRECT_URL` y `WEB_ORIGIN` quedan como `sync: false` para cargarlas en el panel. Las cuatro flags quedan en `"false"` en ambos servicios; staging fija `APP_ENV=staging`, `LLM_PROVIDER=fake` y `EMBEDDINGS_PROVIDER=fake`; producción fija `APP_ENV=production`, `LLM_PROVIDER=openrouter` y `EMBEDDINGS_PROVIDER=local`. No hay valores secretos, claves de proveedor ni connection strings embebidas; `OPENROUTER_API_KEY_DEMO` no se declara porque con las flags apagadas no hace falta y W3 la carga en el panel. El blueprint parsea con YAML y valida contra el JSON Schema de Render (`https://render.com/schema/render.yaml.json`) sin errores; `.env.example` quedó coherente desde el ticket 02 y no requirió cambios.

Evidencia local en `ticket/06-render-blueprint-deploy-smoke` (Node v24.24.0, npm 11.21.3, sin `.env`):

- `npm ci` → exit 0.
- `npm run typecheck` → exit 0.
- `npm run lint` → exit 0.
- `npm run boundaries` → exit 0 (54 módulos, 103 dependencias).
- `npm run deadcode` → exit 0 (sin hallazgos).
- `npm test` → exit 0 (API: 4 archivos, 29 tests; web: 1 archivo, 2 tests).
- `npm run build` → exit 0 (contracts, API y Next con `/` y `/_not-found`).
- Simulación del build de Render con `NODE_ENV=production npm ci --include=dev` y builds de contracts y API → exit 0.
- Arranque local del build de producción con `npm start -w @brief-a-tickets/api`, `APP_ENV=production`, `LLM_PROVIDER=openrouter`, `EMBEDDINGS_PROVIDER=local`, las cuatro flags en `false`, sin `OPENROUTER_API_KEY_*` y con `DATABASE_URL`/`DIRECT_URL` sintácticamente válidas apuntando a loopback sin listener: `GET /api/status` → HTTP 200 `{"generationEnabled":false,"demoKeyEnabled":false,"byokEnabled":false}`; `GET /health` → HTTP 503 `{"error":{"code":"SERVICE_UNAVAILABLE","message":"Service unavailable"}}`, sin stack, Prisma ni connection string; logs JSON solo con campos de la allowlist; proceso detenido con SIGTERM y puerto libre.

Preparación W2 y checklist de smoke posterior al merge (gate G1; no ejecutado en este ticket):

- [ ] Merge de la slice a `main`; crear `staging` desde `main` y pushear (`git switch main && git pull && git branch staging && git push -u origin staging`).
- [ ] Render: sincronizar el Blueprint `render.yaml` y crear `api-prod` (`main`) y `api-staging` (`staging`) en plan Free; cargar `DATABASE_URL` y `DIRECT_URL` de Neon `main`/`staging` y `WEB_ORIGIN` con la URL de Vercel que corresponde; confirmar flags en false y proveedores por ambiente; no cargar claves de proveedor aquí (W3 carga `OPENROUTER_API_KEY_DEMO` si hace falta); verificar en los logs del build que `npm run db:deploy` aplicó la migración o reportó que no hay migraciones pendientes antes de continuar.
- [ ] Vercel: importar `brief-a-tickets` con Root Directory `apps/web`, producción en `main` y preview para `staging`; cargar `NEXT_PUBLIC_API_URL` de `api-prod` en Production y de `api-staging` en Preview; redesplegar si hace falta.
- [ ] Neon: confirmar ramas `main`, `staging` y `eval`; usar `main` en `api-prod` y `staging` en `api-staging`.
- [ ] GitHub: activar branch protection en `main` (PR obligatorio; checks requeridos `checks`, `db-tests`, `secret-scan`, `dependency-review`; conversaciones resueltas; squash; sin force-push), secret scanning, push protection, private vulnerability reporting y Dependabot alerts; guardar salida de `gh api` y capturas en `verification/evidence/fundaciones/`.
- [ ] Smoke post-W2 (con la migración por `npm run db:deploy` confirmada en los logs del build y esperando hasta 90 s si Render está despertando): `GET /health` en staging y producción → 200 `{"db":"ok","pgvector":true}`; `GET /api/status` en ambos → tres flags en false; log JSON de `/health` en staging con allowlist visible; capturas de la portada web en staging y producción; guardar `curl`, logs y capturas en `verification/evidence/fundaciones/` sin secretos.

### Revisión de `@code-review` (28-dic-2026)

Hallazgo serio corregido: el build de Render no aplicaba la migración, así que una rama nueva de Neon (`main` o `staging`) habría quedado sin la extensión `vector` y `/health` habría respondido 503. El `buildCommand` de `api-prod` y `api-staging` ahora incluye `npm run db:deploy` (`prisma migrate deploy`) al final del build. `render.yaml` sigue con `plan: free`; no se usa `preDeployCommand` porque Render lo restringe a planes pagos. El checklist de W2 y smoke queda actualizado para verificar en los logs del build que la migración se aplicó o está al día antes del smoke. La validación de `render.yaml` contra el JSON Schema de Render y el grep de `npm run db:deploy` se repiten en la verificación de la corrección.
