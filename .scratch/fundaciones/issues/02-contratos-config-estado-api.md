# 02: Contratos públicos, configuración validada y estado público de la API

**What to build:** Un contribuyente obtiene una API NestJS que arranca sin base de datos, valida su entorno al boot y expone un estado público mínimo. El paquete de contratos define con Zod los esquemas estrictos de la respuesta de estado y del sobre de error. La configuración valida `APP_ENV`, `PORT`, `DATABASE_URL` y `DIRECT_URL` (sintaxis, no conectividad), `WEB_ORIGIN`, `LLM_PROVIDER`, `EMBEDDINGS_PROVIDER`, `LLM_MODEL` pineado y `OPENROUTER_API_KEY_DEMO` opcional; las cuatro flags arrancan en false por defecto; `APP_ENV=production` prohíbe proveedores fake y `APP_ENV=test` los exige; `EMBEDDINGS_PROVIDER` admite `local` sin exigir `openrouter` ni `OPENROUTER_API_KEY_EMBEDDINGS`; el arranque falla con un error de configuración que no expone valores de entorno. `GET /api/status` es público, no consulta la base y devuelve exclusivamente `{generationEnabled, demoKeyEnabled, byokEnabled}`; nunca expone el flag de admin. La API aplica `helmet`, CORS por allowlist desde `WEB_ORIGIN` y un filtro global de errores que responde con el sobre `ApiError` sin stack, detalles internos ni connection strings. La plantilla de entorno de ejemplo es coherente con todo lo anterior y los scripts raíz se extienden a contratos y API (`typecheck`, `test`, `build`, `dev` con web + API).

**Blocked by:** 01 — Baseline del monorepo y portada mínima web.

**Status:** done

- [x] Guardrail/test de configuración: tests unitarios verifican defaults de las cuatro flags en false, falla rápida ante entorno inválido sin exponer valores, rechazo de fake en producción, exigencia de fake en test, arranque sin claves con flags apagadas y configuración sin `OPENROUTER_API_KEY_EMBEDDINGS` ni `EMBEDDINGS_PROVIDER=openrouter` obligatorio.
- [x] Guardrail/test HTTP sin DB: con una `DATABASE_URL` sintácticamente válida e inalcanzable, la app bootea y `GET /api/status` responde 200 con exactamente las tres flags y valida el contrato; el flag de admin no aparece; `helmet` está activo; CORS autoriza el origen de `WEB_ORIGIN` y no otro; los errores salen con `ApiError` genérico sin stack, detalles internos ni connection string.
- [x] La plantilla de entorno de ejemplo contiene solo placeholders no secretos, flags en false, `LLM_MODEL` pineado y ningún `OPENROUTER_API_KEY_EMBEDDINGS`.
- [x] Evidencia de done: `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde con salidas reales.

## Comments

Cierre del ticket 02: `packages/contracts` publica los esquemas Zod estrictos (`StatusResponse`, `HealthOk`, `ApiError` y códigos) compilados a `dist/` con declaraciones y solo depende de `zod`. `apps/api` incorpora el borde puro de configuración (`parseConfig`, `ConfigValidationError` sin valores, `provideAppConfig` congelado), composición Nest en `createApp`, `GET /api/status` público con solo las tres flags, `helmet`, CORS exacto desde `WEB_ORIGIN` sin credenciales, filtro global `ApiError` con mensajes estáticos y `main.ts` como único lector de `process.env`. `.env.example` queda coherente y sin `OPENROUTER_API_KEY_EMBEDDINGS`. Los scripts raíz ordenan contracts → API → web en build y garantizan `dist` en typecheck/test; `dev` carga `.env` raíz y falla si falta. Se actualizaron `.dependency-cruiser.cjs`, `knip.json`, `eslint.config.mjs` y `apps/web/package.json` (`next dev -p 3000` evita que la web tome `PORT=3001` del `.env`).

Evidencia ejecutada tras `npm ci` (Node v24.24.0, npm 11.21.3):

- `npm run typecheck` → exit 0 (build de contracts, typecheck de API, web y contracts).
- `npm run lint` → exit 0 (`eslint .` y Prettier: "All matched files use Prettier code style!").
- `npm run boundaries` → exit 0 ("✔ no dependency violations found (39 modules, 63 dependencies cruised)"). Se verificó además que las reglas fallan con importaciones temporales prohibidas (contracts → next, `env.ts` → Nest, API → subpath profundo de contracts), restauradas después.
- `npm run deadcode` → exit 0, sin hallazgos ni avisos de configuración.
- `npm test` → exit 0 (API: 2 archivos, 23 tests; web: 1 archivo, 2 tests; total 25 tests).
- `npm run build` → exit 0 (contracts y API a `dist`, build estático de Next).
- Smoke `npm start -w @brief-a-tickets/api` con `DATABASE_URL` inalcanzable → `GET /api/status` 200 con `{"generationEnabled":false,"demoKeyEnabled":false,"byokEnabled":false}`, `X-Content-Type-Options: nosniff` y `Access-Control-Allow-Origin` del origen configurado; servidor detenido.
- Smoke `npm run dev` con `.env` temporal (no versionado) → web 200 y API `/api/status` 200; sin `.env` falla explícitamente con `node: .env: not found`.
- `node apps/api/dist/main.js` con entorno inválido y valor centinela en la URL → exit 1, imprime las rutas `DATABASE_URL`, `LLM_PROVIDER` y `EMBEDDINGS_PROVIDER` sin imprimir el centinela.

Notas de alcance: logger (03), Prisma/health (04) y deploy (05/06) quedan para sus tickets; `createApp` conserva un segundo parámetro opcional para extender la composición. Sin secretos ni `.env` versionado.
