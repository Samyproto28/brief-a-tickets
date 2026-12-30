# Ticket 02 — revisión de contratos, configuración y plantilla

Fecha: 2026-12-29
Rama: `slice/nucleo-rag`
Base: `4e0e080`

## Contratos contra spec y arquitectura

- `packages/contracts` sigue siendo framework-free, con Zod como única dependencia, y publica los schemas nuevos solo por su entrada pública `src/index.ts`.
- `GenerationRequest` es un objeto estricto con solo `brief`, recortado y validado entre 20 y 4000 caracteres.
- `TicketSet` es estricto con 1 a 8 tickets estrictos; cada ticket exige título, descripción, criterios de aceptación, casos borde, prioridad `low|medium|high`, esquema sugerido y al menos una cita `{chunkId, quote}` estricta con campos no vacíos.
- `GenerationResponse` es estricto con tickets, fuentes resueltas con `{chunkId, source, heading, content}` y `meta` operativo seguro `{promptVersion, model, retrievedChunkCount, repairAttempts}`.
- `IngestSummary` es estricto con `{documents, chunks}` enteros no negativos.
- Los códigos nuevos `UNAUTHORIZED`, `PAYLOAD_TOO_LARGE`, `RATE_LIMITED`, `PROVIDER_ERROR`, `GENERATION_INVALID` y `GENERATION_DISABLED` se agregan sin quitar los existentes; los mensajes y estados estáticos coinciden con la tabla de arquitectura y el sobre sigue siendo `{error:{code,message}}`. El mapeo genérico por status conserva 503 como `SERVICE_UNAVAILABLE` y mapea 502 a `PROVIDER_ERROR`.
- Los tests de contrato importan solo la entrada pública del paquete y cubren Brief 19/20/4000/4001, recorte, campos extra, coerción de tipos, 0/1/8/9 tickets, citas vacías, prioridad inválida, respuesta y resumen estrictos.

## Configuración contra spec y arquitectura

- `AppConfig` agrega los límites y subobjetos de arquitectura: `llm.timeoutMs`, `llm.maxOutputTokens`, `embeddings.timeoutMs`, `ingestion.chunkSize`, `ingestion.chunkOverlap`, `retrieval.topK`, `generation.maxTickets` y `admin.token`; `provideAppConfig` congela todos los subobjetos.
- Defaults: `CHUNK_SIZE=500`, `CHUNK_OVERLAP=75`, `TOP_K=5`, `LLM_TIMEOUT_MS=45000`, `EMBEDDINGS_TIMEOUT_MS=10000`, `MAX_TICKETS=8`, `MAX_OUTPUT_TOKENS=3500` y `ADMIN_INGEST_TOKEN` opcional vacío como ausente.
- Validación: enteros positivos para tamaños, top-k y timeouts; `CHUNK_OVERLAP` admite 0 y debe ser menor que `CHUNK_SIZE`; `MAX_TICKETS` queda entre 1 y 8; `MAX_OUTPUT_TOKENS` entre 1 y 3500; errores estáticos sin valores.
- Reglas cruzadas: `GENERATION_ENABLED=true` con `LLM_PROVIDER=openrouter` exige `OPENROUTER_API_KEY_DEMO`; con la flag apagada no exige clave; `ADMIN_INGEST_ENABLED=true` exige token; `APP_ENV=production` prohíbe `ADMIN_INGEST_ENABLED=true` y proveedores fake; `APP_ENV=test` exige ambos proveedores fake.
- No existe lectura de `OPENROUTER_API_KEY_EMBEDDINGS` ni de `EMBEDDINGS_MODEL`; la configuración parseada no las incluye.
- `GET /api/status` conserva solo `generationEnabled`, `demoKeyEnabled` y `byokEnabled`; nunca expone la flag admin ni el token.

## Plantilla de entorno

- `.env.example` refleja los defaults nuevos, mantiene las cuatro flags en `false`, `APP_ENV=local`, `LLM_PROVIDER=fake` y `EMBEDDINGS_PROVIDER=fake`.
- `OPENROUTER_API_KEY_DEMO=` y `ADMIN_INGEST_TOKEN=` quedan vacíos, sin secretos, y no aparecen `OPENROUTER_API_KEY_EMBEDDINGS` ni `EMBEDDINGS_MODEL`.
- El test hermético `env-example.spec.ts` fija estas condiciones.

No se encontraron desvíos respecto de `.scratch/nucleo-rag/spec.md` ni de `.scratch/nucleo-rag/architecture.md`.

Salida real de los checks canónicos: [ticket-02-checks.txt](ticket-02-checks.txt).
