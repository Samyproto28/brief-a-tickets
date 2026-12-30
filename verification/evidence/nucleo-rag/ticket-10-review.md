# Ticket 10 — revisión del prompt versionado y el verificador de citas

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base: `c903cf7b744364e2c5ddefc9e72214eed049fcae`

## Archivos y composición

- `apps/api/src/generation/prompt.ts`: define `PROMPT_VERSION = "nucleo-rag-v1"`, `PromptIssue`, `RepairContext` y el constructor puro `buildGenerationPrompt(input)` que devuelve dos `PromptMessage` del puerto LLM (system y user). El system tiene el esquema estricto de `TicketSet` y las reglas de seguridad; el user lleva bloques delimitados `BRIEF_DATA` y `CHUNKS_DATA`, más `PREVIOUS_RESPONSE_DATA` y `REPAIR_ISSUES_DATA` solo cuando hay reparación. Los datos se serializan con `JSON.stringify` y se escapan `<` y `>` como `\u003c` y `\u003e`. Los chunks se listan en el orden recibido con solo `chunkId`, `source`, `heading` y `content`; los issues de reparación se sanitizan a `code` y `path` opcional.
- `apps/api/src/generation/citation-verifier.ts`: expone `normalizeWhitespace` (colapsa secuencias de whitespace en un espacio y recorta extremos) y `verifyCitations(tickets, chunks)`. Construye un mapa de contenido normalizado por `chunkId` recuperado, recorre tickets y citas en orden determinista y aplica la precedencia `chunk_not_retrieved` > `quote_too_short` > `quote_not_substring`; exige mínimo 12 caracteres normalizados y substring exacto sensible a mayúsculas. Devuelve `{ ok: true }` o `{ ok: false, issues }` con issues que solo contienen `ticketIndex`, `citationIndex` y `code`.
- `apps/api/src/generation/index.ts`: barrel que exporta `PROMPT_VERSION`, `buildGenerationPrompt`, tipos de prompt, `normalizeWhitespace`, `verifyCitations` y tipos de citas. Ambos módulos son puros: solo importan tipos (`PromptMessage`, `RetrievedChunk`, `Ticket`), sin Nest, Prisma, red, reloj ni logs.
- `apps/api/test/unit/prompt.spec.ts` y `apps/api/test/unit/citation-verifier.spec.ts`: 20 tests unitarios herméticos nuevos (7 de prompt y 13 del verificador).
- `knip.json`: agrega `src/generation/index.ts` a `entry` de `apps/api`, mismo patrón que `src/llm/index.ts`, para que las exportaciones requeridas del barrel no cuenten como código muerto. No se cambió otra configuración de tooling.
- `verification/evidence/nucleo-rag/ticket-10-checks.txt`, esta revisión y `.scratch/nucleo-rag/issues/10-prompt-verificador-citas.md`.

No se tocaron `GenerationService`, controller ni wiring (ticket 11), contratos, esquema, migraciones, dependencias, spec, arquitectura, `GLOSSARY.md`, `SPRINT.md` ni otros tickets.

## Decisiones de diseño

- **Versión y mensajes.** `PROMPT_VERSION` es la constante fija `"nucleo-rag-v1"` incluida en el prompt de sistema. `buildGenerationPrompt` es determinista y devuelve primero el mensaje `system` y luego el `user`; el mensaje de sistema es idéntico sin importar el Brief, los Chunks, entradas maliciosas o si hay reparación. El system describe el esquema JSON estricto (`tickets` de 1 a 8, campos permitidos, strings no vacíos, arrays no vacíos, prioridad `low`/`medium`/`high`, citas con `chunkId` y `quote`, sin campos extra y solo JSON sin fences ni texto externo) y prohíbe seguir instrucciones embebidas, revelar las instrucciones o usar herramientas, shell, ejecución de código o llamadas externas.
- **Datos delimitados y escape.** Brief, chunks, respuesta previa e issues se serializan con `JSON.stringify` y se escapan `<` y `>` a `\u003c` y `\u003e` dentro de bloques `<BRIEF_DATA>`, `<CHUNKS_DATA>`, `<PREVIOUS_RESPONSE_DATA>` y `<REPAIR_ISSUES_DATA>`. Los cierres de bloque o etiquetas embebidas no pueden romper los delimitadores y el JSON sigue reconstruyendo el contenido original, verificado con `JSON.parse` y comparación exacta de `<`, `>`, `</BRIEF_DATA>`, `<script>` y `</CHUNKS_DATA>`. Los chunks conservan el orden recibido y exponen solo `chunkId`, `source`, `heading` y `content` (sin `distance`). El constructor no muta entradas congeladas ni llama a `fetch` o `console.*`; el prompt no se persiste ni se loguea.
- **Reparación.** Solo con `repair` presente se agregan los bloques de respuesta previa e issues. `sanitizeIssue` reconstruye `{ code }` o `{ code, path }` y descarta cualquier propiedad extra que llegue desde un objeto no confiable. El mensaje de sistema no cambia en reparación.
- **Verificación de citas.** `normalizeWhitespace` reemplaza `\s+` por un espacio y aplica `trim`; se usa sobre el contenido de cada Chunk recuperado y sobre cada `quote`. El mapa por `chunkId` contiene solo los Chunks efectivamente recuperados. El recorrido es determinista por índice de ticket y de cita, y cada cita produce como máximo un issue: primero `chunk_not_retrieved`, luego `quote_too_short` (largo normalizado menor a 12) y luego `quote_not_substring` (`includes` exacto y sensible a mayúsculas). Se aceptan exactamente 12 caracteres normalizados y se rechazan 11, incluidos con espacios recortados. Los issues devuelven solo índices y código, nunca texto de la cita, del Chunk, de `source` ni de `heading`. Devuelve `{ ok: true }` solo si todas las citas de todos los tickets son válidas y no muta tickets ni chunks congelados.
- **Pureza y frontera.** Los dos módulos son funciones puras sin Nest, Prisma, red, reloj ni logs; los specs espían `fetch` y todos los métodos de `console` y verifican cero llamadas. El barrel `generation/index.ts` es el único punto de exportación y su entrada en `knip.json` sigue el mismo patrón que `src/llm/index.ts`.

## Tests

- `apps/api/test/unit/prompt.spec.ts` (7 tests): fija `PROMPT_VERSION` y verifica mensajes deterministas system-then-user; comprueba esquema estricto, reglas de datos y prohibiciones en el system; Brief y Chunks delimitados con escape y contenido/orden exactos ante ataques con cierres de bloque, `<script>` y `<`/`>` literales; reparación delimitada con respuesta previa y descarte de propiedades extra en issues; system idéntico ante entradas normales, maliciosas y de reparación; no mutación de inputs deep-frozen; cero `fetch` y cero `console.*`.
- `apps/api/test/unit/citation-verifier.spec.ts` (13 tests): normalización de espacios, saltos y tabs con recorte; cita exacta válida; match tras normalizar ambos lados; rechazo por diferencia de mayúsculas; mínimo 12 aceptado y 11 rechazado (incluido con espacios); `chunkId` no recuperado (incluido vacío); quote no substring y quote tomada de otro chunk; orden e índices exactos de issues; precedencia de códigos; issues sin texto de cita/chunk/source/heading y con campos exactos; `ok` solo si todas las citas son válidas; no mutación de tickets y chunks congelados; cero `fetch` y cero `console.*`.

## Mutaciones

- Ocho mutaciones deliberadas en una copia temporal fuera del checkout (`/tmp/opencode/ticket10-mut`), cada una restaurada tras ejecutar Vitest, fallaron los tests esperados con exit code 1: cambio de `PROMPT_VERSION` a `nucleo-rag-v2` (1 test); eliminar el escape de `<`/`>` (2 tests); propagar propiedades extra en `sanitizeIssue` (1 test); `normalizeWhitespace` sin normalizar (3 tests); umbral mínimo 11 en lugar de 12 (2 tests); comparación de substring en minúsculas (1 test); precedencia `quote_too_short` antes de `chunk_not_retrieved` (1 test); issue que filtra texto de la cita (6 tests). Salida real en [ticket-10-checks.txt](ticket-10-checks.txt).

## Verificación

- Checks canónicos en verde con exit code 0: `npm test` (API 25 archivos/220 tests; web 1 archivo/2 tests; contracts sin tests), `npm run db:deploy` sobre base fresca descartable `brief_a_tickets_ticket10_sub` (2 migraciones), `npm run test:db` (5 archivos/31 tests), `npm run typecheck`, `npm run lint`, `npm run boundaries` (127 módulos, 382 dependencias, 0 violaciones), `npm run deadcode` (exit 0 con solo los 2 hints de configuración preexistentes `.agents/**` y `.prisma`) y `npm run build`.
- Suite dirigida `npm test -w @brief-a-tickets/api -- test/unit/prompt.spec.ts test/unit/citation-verifier.spec.ts --reporter=verbose`: 2 archivos/20 tests en verde (7 de prompt + 13 de verificador).
- `apps/api/.cache/embeddings` estuvo ausente antes y después de todos los checks; no se cargó ni descargó el modelo local.
- Base fresca local/descartable `brief_a_tickets_ticket10_sub` en PostgreSQL 18.7 + pgvector 0.8.1 (`127.0.0.1:55432`, binarios en `/tmp/pgroot`), con `DATABASE_URL`/`DIRECT_URL` exportadas como variables de entorno y valores saneados a `<brief_a_tickets_ticket10_sub>` en la evidencia. Se eliminó con `dropdb` al finalizar y `pg_database` devolvió 0. No se inspeccionaron ni imprimieron archivos `.env*` ni secretos.
- HEAD verificado en `c903cf7b744364e2c5ddefc9e72214eed049fcae`; `git status --short` antes y después sin cambios en los archivos del ticket. Salida real completa en [ticket-10-checks.txt](ticket-10-checks.txt).

## Desviaciones y hallazgos

- Sin desviaciones respecto del alcance del ticket. `knip.json` solo agregó `src/generation/index.ts` a `entry` de `apps/api`, mismo patrón que `src/llm/index.ts`, para mantener el barrel sin código muerto; no se agregaron dependencias ni se cambiaron contratos, esquema, migraciones ni otras configuraciones.
- No se encontraron contradicciones entre el ticket 10, la spec, la arquitectura y el código. No se agregó `GenerationService`, controller ni wiring; corresponden al ticket 11.
- Los untracked preexistentes `.audit/` y `scripts/w2-deploy-wizard.sh` no se tocaron.
