# 04: PostgreSQL con pgvector, Prisma perezoso y salud API/DB

**What to build:** La API verifica la salud real de PostgreSQL y de la extensión `vector` sin conectar eager al arrancar. Se agrega el esquema Prisma para PostgreSQL, una migración inicial idempotente con `CREATE EXTENSION IF NOT EXISTS vector` (sin tablas de dominio), un compose local con `pgvector/pgvector:pg17` y healthcheck, y un proveedor perezoso de Prisma que no crea ni conecta el cliente hasta el primer uso. `GET /health` ejecuta `SELECT 1` y comprueba la extensión en `pg_extension`: si todo está bien responde 200 con `{db: "ok", pgvector: true}` validado por el contrato de salud; si falla la conexión, la consulta o la extensión responde 503 con el sobre `ApiError` genérico, sin stack, detalles de Prisma, connection string ni causa. `GET /api/status` sigue funcionando con la base apagada. Quedan disponibles `npm run db:deploy`, `npm run db:migrate -w apps/api` y `npm run test:db`.

**Blocked by:** 03 — Logger JSON con allowlist y registro de requests.

**Status:** done

- [x] Guardrail/test de integración DB (seam de salud): `npm run db:deploy && npm run test:db` contra PostgreSQL con `pgvector/pgvector:pg17`; el éxito devuelve 200 válido contra el contrato; el fallo con una conexión sintácticamente válida e inalcanzable devuelve 503 con `ApiError` genérico, sin stack, Prisma ni connection string, y sin tocar ni quitar la extensión de la base compartida.
- [x] Guardrail/test sin DB: con la base inalcanzable la app bootea, `GET /api/status` responde 200 y no hay conexión eager de Prisma al arrancar; `npm test` sigue siendo hermético.
- [x] La migración inicial crea la extensión `vector` de forma idempotente y no agrega tablas de dominio; el compose local levanta PostgreSQL 17 con pgvector y healthcheck.
- [x] Evidencia de done: salida real de `npm run db:deploy && npm run test:db`, `npm test`, `npm run build` y el resto de checks verdes.

## Comments

Cierre del ticket 04: `apps/api/prisma` define el datasource PostgreSQL con `url`/`directUrl` y la migración `20261228000000_enable_pgvector` con la única sentencia `CREATE EXTENSION IF NOT EXISTS vector;` (sin tablas de dominio). `LazyPrisma` implementa `OnModuleDestroy`, inyecta `APP_CONFIG`, no crea `PrismaClient` en el constructor ni implementa `onModuleInit`, crea el cliente en `getClient()` con `config.database.url` y `onModuleDestroy()` desconecta solo si fue creado. `AppModule` registra `LazyPrisma`, `HealthController` y `HealthService`. `GET /health` ejecuta `SELECT 1` y verifica `vector` en `pg_extension` con consulta parametrizada; el éxito responde 200 `{db:"ok",pgvector:true}` validado por `healthOkSchema`, y cualquier fallo responde 503 con el sobre `ApiError` genérico vía filtro global, sin stack, Prisma, connection string ni credenciales; los tests inyectan logger en memoria y comprueban respuesta y logs. `docker-compose.yml` levanta `pgvector/pgvector:pg17` con credenciales locales, puerto 5432 y healthcheck. Los scripts `db:deploy`, `db:migrate` y `test:db` cargan el `.env` de la raíz si existe con `node --env-file-if-exists` y funcionan con variables inyectadas sin `.env`; `prisma generate` corre automáticamente antes de typecheck/build/test/dev.

Evidencia ejecutada en `ticket/04-postgres-pgvector-prisma-health` (Node v24.24.0, npm 11.21.3, sin `.env` y sin variables de DB en el entorno para checks herméticos):

- `npm ci` → exit 0.
- `npm run typecheck` → exit 0.
- `npm run lint` → exit 0 (ESLint + Prettier: "All matched files use Prettier code style!").
- `npm run boundaries` → exit 0 ("no dependency violations found (54 modules, 103 dependencies cruised)").
- `npm run deadcode` → exit 0 (knip sin hallazgos; hint informativo de `.prisma` generado).
- `npm test` → exit 0 (API: 4 archivos, 29 tests; web: 1 archivo, 2 tests); incluye guardrail de arranque con `/api/status` 200 y 0 conexiones TCP al PostgreSQL configurado.
- `npm run build` → exit 0 (contracts, API y Next con rutas `/` y `/_not-found`).
- `npm run db:deploy` → exit 0 (aplicó `20261228000000_enable_pgvector`; segunda corrida: "No pending migrations to apply.").
- `npm run test:db` → exit 0 (Vitest `vitest.db.config.ts`: 1 archivo, 2 tests: 200 health OK y 503 genérico sin fugas; extensión intacta tras el fallo).

Nota de entorno: `/home/samuel/Brief_tickets/.env` no existía en esta sesión. La corrida real de `db:deploy`/`test:db` se hizo contra PostgreSQL 18 + pgvector 0.8.1 local (misma ruta Prisma/HTTP, sin tocar Neon) y también se verificó la carga automática de un `.env` temporal en la raíz; si se exige Neon staging, repetir `ln -s /home/samuel/Brief_tickets/.env .env && npm run db:deploy && npm run test:db` cuando el archivo esté disponible.
