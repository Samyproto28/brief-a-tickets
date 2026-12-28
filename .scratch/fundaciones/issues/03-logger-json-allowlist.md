# 03: Logger JSON con allowlist y registro de requests

**What to build:** Cada evento de la API se registra como una línea JSON estructurada mediante un logger con API pública tipada y sink inyectable. El logger aplica una allowlist estricta de campos (`timestamp`, `level`, `event`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `code`), descarta cualquier campo extra o tipo inválido y nunca serializa objetos anidados ni errores. Un middleware registra cada request con método, path sin query string, estado, duración y requestId propio; no registra headers, body, query, IP, briefs, prompts, respuestas, claves, `DATABASE_URL`, PII, mensajes de error ni stack. El logger por defecto de Nest queda desactivado para no duplicar salida.

**Blocked by:** 02 — Contratos públicos, configuración validada y estado público de la API.

**Status:** done

- [x] Guardrail/test del logger por su API pública: se llama con un objeto que incluye campos prohibidos y valores centinela (brief, prompt, respuesta, headers, clave, `DATABASE_URL`, PII); cada línea parsea como JSON, las claves son subconjunto de la allowlist y ningún centinela aparece en la salida.
- [x] Guardrail/test de request logging sin DB: una petición HTTP a la API emite una línea JSON permitida con método, path sin query, estado, duración y requestId, y no emite headers, body, query, IP ni mensajes de error.
- [x] Evidencia de done: `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde con salidas reales.

## Comments

Cierre del ticket 03: `apps/api/src/logging` incorpora el logger JSON con allowlist estricta (`timestamp`, `level`, `event`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `code`), `level` y `event` fijados por método/constante, timestamp ISO del reloj inyectable, descarte de campos extra y tipos inválidos (strings y números finitos), sink por defecto a stdout y una línea JSON por evento. `createHttpRequestLoggerMiddleware` genera `requestId` propio, mide duración y emite `http_request` al `finish` de la respuesta con método, path sin query, estado, duración y requestId. `createApp` acepta `CreateAppOptions { logger?: JsonLogger }`, usa `createJsonLogger()` por defecto, registra el middleware y mantiene Nest con `logger: false`; `knip.json` declara `src/logging/index.ts` como entry de la superficie pública. Tests: `logger.spec.ts` (3) y `test/http/request-logging.http.spec.ts` (2) con centinelas de brief, prompt, respuesta, headers, claves, `DATABASE_URL`, email, IP, query, error y stack; sin DB ni red.

Evidencia ejecutada en `ticket/03-logger-json-allowlist` (Node v24.24.0, npm 11.21.3):

- `npm run typecheck` → exit 0.
- `npm run lint` → exit 0 (ESLint + Prettier: "All matched files use Prettier code style!").
- `npm run boundaries` → exit 0 ("✔ no dependency violations found (46 modules, 79 dependencies cruised)").
- `npm run deadcode` → exit 0 (sin hallazgos).
- `npm test` → exit 0 (API: 4 archivos, 28 tests; web: 1 archivo, 2 tests).
- `npm run build` → exit 0 (contracts, API y build estático de Next; rutas `/` y `/_not-found`).
