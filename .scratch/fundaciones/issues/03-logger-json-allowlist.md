# 03: Logger JSON con allowlist y registro de requests

**What to build:** Cada evento de la API se registra como una línea JSON estructurada mediante un logger con API pública tipada y sink inyectable. El logger aplica una allowlist estricta de campos (`timestamp`, `level`, `event`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `code`), descarta cualquier campo extra o tipo inválido y nunca serializa objetos anidados ni errores. Un middleware registra cada request con método, path sin query string, estado, duración y requestId propio; no registra headers, body, query, IP, briefs, prompts, respuestas, claves, `DATABASE_URL`, PII, mensajes de error ni stack. El logger por defecto de Nest queda desactivado para no duplicar salida.

**Blocked by:** 02 — Contratos públicos, configuración validada y estado público de la API.

**Status:** ready-for-agent

- [ ] Guardrail/test del logger por su API pública: se llama con un objeto que incluye campos prohibidos y valores centinela (brief, prompt, respuesta, headers, clave, `DATABASE_URL`, PII); cada línea parsea como JSON, las claves son subconjunto de la allowlist y ningún centinela aparece en la salida.
- [ ] Guardrail/test de request logging sin DB: una petición HTTP a la API emite una línea JSON permitida con método, path sin query, estado, duración y requestId, y no emite headers, body, query, IP ni mensajes de error.
- [ ] Evidencia de done: `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde con salidas reales.
