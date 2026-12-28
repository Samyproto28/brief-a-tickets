# 04: PostgreSQL con pgvector, Prisma perezoso y salud API/DB

**What to build:** La API verifica la salud real de PostgreSQL y de la extensión `vector` sin conectar eager al arrancar. Se agrega el esquema Prisma para PostgreSQL, una migración inicial idempotente con `CREATE EXTENSION IF NOT EXISTS vector` (sin tablas de dominio), un compose local con `pgvector/pgvector:pg17` y healthcheck, y un proveedor perezoso de Prisma que no crea ni conecta el cliente hasta el primer uso. `GET /health` ejecuta `SELECT 1` y comprueba la extensión en `pg_extension`: si todo está bien responde 200 con `{db: "ok", pgvector: true}` validado por el contrato de salud; si falla la conexión, la consulta o la extensión responde 503 con el sobre `ApiError` genérico, sin stack, detalles de Prisma, connection string ni causa. `GET /api/status` sigue funcionando con la base apagada. Quedan disponibles `npm run db:deploy`, `npm run db:migrate -w apps/api` y `npm run test:db`.

**Blocked by:** 03 — Logger JSON con allowlist y registro de requests.

**Status:** ready-for-agent

- [ ] Guardrail/test de integración DB (seam de salud): `npm run db:deploy && npm run test:db` contra PostgreSQL con `pgvector/pgvector:pg17`; el éxito devuelve 200 válido contra el contrato; el fallo con una conexión sintácticamente válida e inalcanzable devuelve 503 con `ApiError` genérico, sin stack, Prisma ni connection string, y sin tocar ni quitar la extensión de la base compartida.
- [ ] Guardrail/test sin DB: con la base inalcanzable la app bootea, `GET /api/status` responde 200 y no hay conexión eager de Prisma al arrancar; `npm test` sigue siendo hermético.
- [ ] La migración inicial crea la extensión `vector` de forma idempotente y no agrega tablas de dominio; el compose local levanta PostgreSQL 17 con pgvector y healthcheck.
- [ ] Evidencia de done: salida real de `npm run db:deploy && npm run test:db`, `npm test`, `npm run build` y el resto de checks verdes.
