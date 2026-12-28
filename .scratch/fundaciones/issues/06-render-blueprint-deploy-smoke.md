# 06: Blueprint de deploy gratuito y preparación del smoke

**What to build:** El repo incluye un blueprint de Render con dos web services: `api-prod` siguiendo la rama `main` y `api-staging` siguiendo la rama `staging`, ambos en plan Free, con build/start de producción y health check en `/health`, sin secretos embebidos y tomando las variables sensibles desde el panel. Staging queda configurado con proveedores fake (`LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=fake`); producción queda con proveedores no fake (`LLM_PROVIDER=openrouter`, `EMBEDDINGS_PROVIDER=local`); las cuatro flags (`GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED`, `ADMIN_INGEST_ENABLED`) quedan en false en ambos ambientes. La app debe arrancar con flags apagadas sin claves de proveedor. Se documenta en el PR la preparación para W2 (Vercel con la portada web, Render, Neon y variables por ambiente) y el checklist de evidencia de smoke para ejecutar después del merge.

**Blocked by:** 04 — PostgreSQL con pgvector, Prisma perezoso y salud API/DB.

**Status:** ready-for-agent

- [ ] El blueprint declara `api-prod` en `main` y `api-staging` en `staging`, plan Free, health check `/health`, build/start de producción y ningún valor secreto embebido.
- [ ] Staging usa proveedores fake; producción usa `LLM_PROVIDER=openrouter` y `EMBEDDINGS_PROVIDER=local`; las cuatro flags están en false en ambos ambientes.
- [ ] La API arranca con las flags apagadas y sin claves de proveedor; `GET /api/status` responde las tres flags en false.
- [ ] Guardrail/evidencia: revisión del blueprint contra la spec; `npm run build` y arranque local del build de producción con `/api/status` operativo; checklist de evidencia de gate listo (curl de `/health` y `/api/status` en staging/prod, log JSON de `/health` en staging, capturas de la web en ambos ambientes, branch protection y settings de seguridad). La ejecución real de W2 y el smoke pertenece al gate G1 posterior al merge.
