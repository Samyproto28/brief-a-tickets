# Arquitectura — nucleo-rag

Slice: `nucleo-rag` · Tag de inicio: `nucleo-rag-start` · Estado: propuesta aprobada para implementación
Spec de referencia: `.scratch/nucleo-rag/spec.md`
Autoridad técnica: `docs/adr/0003-openrouter-ia-y-secretos.md` prevalece sobre `WORKFLOW.md §10.2` donde contradiga.

## Contexto y restricciones

La base existente ya tiene configuración Zod con flags apagadas por defecto, `LazyPrisma`, logger JSON con allowlist, errores HTTP estáticos, `GET /health` y `GET /api/status`, API NestJS y contratos framework-free. Esta slice agrega el núcleo de RAG sin UI, sin BYOK, sin rate limit de Generación/Demo/BYOK, sin topes de gasto, sin suite de evals y sin habilitar producción.

Restricciones que gobiernan la forma:

- OpenRouter se usa solo como adapter LLM OpenAI-compatible; `LLM_MODEL=google/gemma-4-26b-a4b-it:free` queda fijado. No existe adapter de embeddings de OpenRouter ni `OPENROUTER_API_KEY_EMBEDDINGS`.
- Los embeddings son de costo cero, siempre server-side, con `EMBEDDINGS_PROVIDER=fake|local`; dimensión única 384.
- Render Free es 0.1 CPU y 512 MB, con filesystem de runtime efímero. El modelo local se carga de forma perezosa, no se descarga en runtime y su artefacto se fija por revisión y SHA-256.
- El Brief, la respuesta del LLM y cualquier texto asociado se tratan como datos no confiables. La salida se valida con Zod estricto, las citas se verifican contra Chunks recuperados y nunca se persisten Briefs ni resultados.
- `npm test` es hermético sin red, claves ni DB; `npm run test:db` usa PostgreSQL real con `pgvector`; el benchmark del modelo real es opt-in y no corre en CI.
- El primer ticket/spike de modelo es bloqueante: sin benchmark verde no se desbloquea la migración `vector(384)` ni los tickets de embeddings.

## Alternativas de arquitectura

### Alternativa A — Núcleo explícito con puertos, adapters y un solo dueño de cada estado (elegida)

- La configuración sigue siendo un borde puro que valida una vez y devuelve `AppConfig` inmutable; se extiende con los parámetros de ingestión, retrieval, timeouts y límites.
- Los contratos Zod viven en `packages/contracts` y son la única definición de `GenerationRequest`, `TicketSet`, `GenerationResponse`, resumen de ingesta y códigos de error.
- Hay puertos explícitos `LlmProvider` y `EmbeddingsProvider` con adapters concretos:
  - LLM: `FakeLlmProvider` determinista sin red y `OpenRouterLlmProvider` HTTP con fetch inyectable, timeout y un solo reintento acotado.
  - Embeddings: `FakeEmbeddingsProvider` determinista de 384 dimensiones y `LocalEmbeddingsProvider` con `ibm-granite/granite-embedding-97m-multilingual-r2` ONNX q8, pooling CLS, sin prefijos E5 y carga perezosa mediante un loader singleton.
- El chunker, el verificador de citas y el constructor de prompt son funciones puras sin Nest ni Prisma. El pipeline de Generación es un servicio que orquesta retrieval, LLM, parseo, verificación, reparación única y resolución de fuentes.
- Un único `DocumentChunkRepository` es dueño de todo el SQL de `DocumentChunk`, incluidas las escrituras vectoriales y la búsqueda coseno parametrizada. Los servicios no arman SQL.
- Un único `IngestionService` es compartido por el CLI y el endpoint admin; cambia solo el borde que lo invoca y la fuente de la ruta.
- La composición se hace en `createApp`/`AppModule.register(config, options)` y en una factoría explícita de providers reutilizada por el CLI. `main.ts` y el CLI son los únicos entrypoints que leen `process.env` y llaman a `parseConfig`; el resto consume `AppConfig`.
- Los seams de prueba quedan en los bordes más altos: HTTP con Postgres y proveedores falsos para el pipeline, fetch simulado para OpenRouter, HTTP sin DB para admin y lazy-load, y funciones puras para chunker/verificador/contratos.

### Alternativa B — Servicio RAG monolítico con adapters inline y modelo en proceso (descartada)

- Un único `RagService` concentra ingesta, chunking, llamadas a Prisma con SQL armado en el mismo servicio, construcción de prompt, llamada a OpenRouter/transformers, parseo, verificación, reparación y auth admin.
- Los adapters se crean dentro del servicio según `config` con `switch`, y el pipeline de transformers se importa de forma estática o se inicializa al construir el provider Nest.
- El CLI duplica la lógica de ingesta o importa el servicio Nest; el endpoint admin y el CLI no comparten exactamente el mismo camino.
- Es más corto en cantidad de archivos, pero tiene varios dueños de estado y responsabilidades mezcladas: riesgo alto de cargar el modelo en boot (`/health` y `/api/status` dejarían de ser livianos), de filtrar contenido en errores o logs, de concatenar SQL vectorial, de reintentar de más y de que los tests de pipeline dependan del contenedor Nest completo y de overrides globales.
- Un sidecar Python/ONNX separado también se descarta: suma un servicio, memoria y un nuevo borde de red/deploy sobre Render Free sin resolver ningún problema que el runtime Node ya cubra.

### Decisión y rationale

Se elige **A**. Cada estado tiene un dueño claro: contratos en el paquete compartido, SQL en el repositorio de Chunks, selección de proveedores en la factoría, carga del modelo en el loader singleton, orquestación en `GenerationService` e ingesta en `IngestionService`. Las funciones puras (chunker, verificador, prompt) se prueban sin Nest ni DB; el pipeline se prueba en HTTP con Postgres real y proveedores falsos; el adapter OpenRouter se prueba con fetch simulado. La carga perezosa y el presupuesto del modelo se pueden verificar directamente, sin que el contenedor Nest ni el arranque de la API toquen el artefacto.

## Mapa de módulos y rutas reales

```text
corpus/
└── music-saas/
    ├── schema.prisma
    ├── reglas-de-negocio.md
    ├── arquitectura.md
    └── flujos.md

packages/contracts/src/
├── generation.ts                 # GenerationRequest, TicketSet, GenerationResponse, fuentes y meta
├── ingestion.ts                  # IngestSummary
├── errors.ts                     # códigos de error ampliados
└── index.ts                      # reexporta la superficie pública

apps/api/
├── package.json                  # scripts ingest, embeddings:fetch, embeddings:bench
├── scripts/
│   └── fetch-embeddings-model.ts # fetch explícito por revisión + SHA-256
├── prisma/
│   ├── schema.prisma             # modelo DocumentChunk con vector(384)
│   └── migrations/
│       └── 20261229000000_add_document_chunks/migration.sql
├── src/
│   ├── main.ts                   # entrypoint HTTP; único que parsea process.env
│   ├── app.ts                    # composition root HTTP y middleware de borde
│   ├── app.module.ts             # DI de controllers, servicios y providers
│   ├── config/
│   │   ├── env.ts                # esquema Zod y AppConfig extendido
│   │   ├── env.spec.ts
│   │   ├── app-config.ts
│   │   └── index.ts
│   ├── providers/
│   │   └── provider-error.ts     # ProviderError interno, nunca serializado
│   ├── llm/
│   │   ├── llm.provider.ts       # puerto y tipos
│   │   ├── fake-llm.provider.ts
│   │   ├── openrouter-llm.provider.ts
│   │   ├── create-llm-provider.ts
│   │   └── index.ts
│   ├── embeddings/
│   │   ├── embeddings.provider.ts
│   │   ├── fake-embeddings.provider.ts
│   │   ├── local-embeddings.provider.ts
│   │   ├── local-model-manifest.ts
│   │   ├── local-model-loader.ts
│   │   ├── model-paths.ts
│   │   ├── benchmark-embeddings-model.ts # entrypoint opt-in compilado a dist (Node, sin tsx)
│   │   ├── create-embeddings-provider.ts
│   │   └── index.ts
│   ├── ingestion/
│   │   ├── chunker.ts
│   │   ├── corpus-loader.ts
│   │   ├── corpus-paths.ts
│   │   ├── ingestion.service.ts
│   │   ├── ingest-cli.ts         # entrypoint CLI; parsea process.env como main.ts
│   │   ├── admin-ingest.controller.ts
│   │   ├── admin-auth.ts
│   │   ├── admin-rate-limit.ts
│   │   └── index.ts
│   ├── retrieval/
│   │   ├── document-chunk.repository.ts
│   │   ├── retrieval.service.ts
│   │   └── index.ts
│   ├── generation/
│   │   ├── prompt.ts
│   │   ├── citation-verifier.ts
│   │   ├── generation.service.ts
│   │   ├── generations.controller.ts
│   │   └── index.ts
│   ├── http/
│   │   ├── api-http.exception.ts # definiciones de los códigos nuevos
│   │   ├── api-exception.filter.ts
│   │   ├── feature-gate.middleware.ts
│   │   └── json-body.ts          # parser JSON 16 KB + error handler estático
│   ├── logging/                  # se mantiene la allowlist existente
│   └── health/ y status/         # sin cambios funcionales
└── test/
    ├── unit/
    │   ├── chunker.spec.ts
    │   ├── citation-verifier.spec.ts
    │   ├── contracts.spec.ts
    │   ├── prompt.spec.ts
    │   ├── fake-embeddings.spec.ts
    │   ├── local-embeddings.spec.ts
    │   └── openrouter-llm.spec.ts
    ├── http/
    │   ├── admin-ingest.http.spec.ts
    │   └── local-embeddings-lazy.http.spec.ts
    └── db/
        ├── health.db.spec.ts
        ├── ingestion.db.spec.ts
        ├── retrieval.db.spec.ts
        ├── generation.db.spec.ts
        ├── admin-ingest.db.spec.ts
        └── prompt-injection.db.spec.ts
```

Rutas de soporte que cambian:

- `apps/api/vitest.config.ts`: suma `test/unit/**/*.spec.ts`.
- `apps/api/vitest.db.config.ts`: suma `fileParallelism: false` para que los specs que comparten `DocumentChunk` no se pisen; los tests de DB suben el timeout a 30 s.
- `apps/api/tsconfig.json`: suma `scripts/**/*.ts` al typecheck; `tsconfig.build.json` compila solo `src`, incluido `src/embeddings/benchmark-embeddings-model.ts`, que emite `dist/embeddings/benchmark-embeddings-model.js` para el benchmark opt-in con Node.
- `apps/api/prisma/schema.prisma` y nueva migración `20261229000000_add_document_chunks`.
- `apps/api/package.json`: scripts `ingest`, `embeddings:fetch`, `embeddings:bench`; dependencia `@huggingface/transformers` con versión fijada en `package.json` y lockfile.
- `knip.json`: agrega `scripts/**/*.ts` al proyecto/entries de API y los entries nuevos (`src/ingestion/ingest-cli.ts`, `scripts/fetch-embeddings-model.ts`, `src/embeddings/benchmark-embeddings-model.ts`) si knip no los descubre; `npm run deadcode` debe quedar en cero.
- `.gitignore` y `.prettierignore`: ignoran la caché local de artefactos del modelo (`.cache/`), que no se versiona.
- `.env.example`: agrega las variables nuevas con defaults y placeholders no secretos.
- `render.yaml`: solo `api-prod` agrega el paso de fetch del modelo al build command; `api-staging` queda igual con proveedores falsos.
- `.dependency-cruiser.cjs`: no necesita reglas nuevas si los módulos respetan las direcciones existentes; `packages/contracts` sigue sin dependencias de apps ni Node.
- Documentación: `docs/adr/0003-openrouter-ia-y-secretos.md` (actualización), `docs/security/threat-model.md`, `README.md` mínimo y reconciliación de `WORKFLOW.md` §10.2/§11.6/§14.

## Contratos compartidos

`packages/contracts` sigue siendo framework-free, con Zod como única dependencia. Formas propuestas:

```ts
// packages/contracts/src/generation.ts
export const prioritySchema = z.enum(["low", "medium", "high"]);

export const generationRequestSchema = z
  .object({
    brief: z
      .string()
      .min(1)
      .transform((value) => value.trim())
      .pipe(z.string().min(20).max(4000)),
  })
  .strict();

export const citationSchema = z
  .object({
    chunkId: z.string().min(1),
    quote: z.string().min(1),
  })
  .strict();

export const ticketSchema = z
  .object({
    title: z.string().min(1),
    description: z.string().min(1),
    acceptanceCriteria: z.array(z.string().min(1)).min(1),
    edgeCases: z.array(z.string().min(1)).min(1),
    priority: prioritySchema,
    suggestedSchema: z.string().min(1),
    citations: z.array(citationSchema).min(1),
  })
  .strict();

export const ticketSetSchema = z
  .object({
    tickets: z.array(ticketSchema).min(1).max(8),
  })
  .strict();

export const generationSourceSchema = z
  .object({
    chunkId: z.string().min(1),
    source: z.string().min(1),
    heading: z.string().min(1),
    content: z.string().min(1),
  })
  .strict();

export const generationMetaSchema = z
  .object({
    promptVersion: z.string().min(1),
    model: z.string().min(1),
    retrievedChunkCount: z.number().int().min(0),
    repairAttempts: z.number().int().min(0).max(1),
  })
  .strict();

export const generationResponseSchema = z
  .object({
    tickets: z.array(ticketSchema).min(1).max(8),
    sources: z.array(generationSourceSchema),
    meta: generationMetaSchema,
  })
  .strict();

// packages/contracts/src/ingestion.ts
export const ingestSummarySchema = z
  .object({
    documents: z.number().int().min(0),
    chunks: z.number().int().min(0),
  })
  .strict();

export type GenerationRequest = z.infer<typeof generationRequestSchema>;
export type TicketSet = z.infer<typeof ticketSetSchema>;
export type GenerationResponse = z.infer<typeof generationResponseSchema>;
export type IngestSummary = z.infer<typeof ingestSummarySchema>;
```

Códigos de error en `packages/contracts/src/errors.ts` y definiciones en `apps/api/src/http/api-http.exception.ts`:

| Código | HTTP | Mensaje estático |
|---|---:|---|
| `BAD_REQUEST` | 400 | `Bad request` |
| `UNAUTHORIZED` | 401 | `Unauthorized` |
| `NOT_FOUND` | 404 | `Not found` |
| `PAYLOAD_TOO_LARGE` | 413 | `Payload too large` |
| `RATE_LIMITED` | 429 | `Rate limited` |
| `PROVIDER_ERROR` | 502 | `Provider error` |
| `GENERATION_INVALID` | 502 | `Generation invalid` |
| `SERVICE_UNAVAILABLE` | 503 | `Service unavailable` |
| `GENERATION_DISABLED` | 503 | `Generation disabled` |
| `INTERNAL_ERROR` | 500 | `Internal server error` |

`ApiError` mantiene el sobre estricto `{ error: { code, message } }`. `apiErrorCodeForStatus` usado por HttpExceptions genéricas mapea 400/401/404/413/429/500/502/503 a un código canónico, mientras que las excepciones propias llevan el código exacto (`GENERATION_INVALID`, `GENERATION_DISABLED`, `PROVIDER_ERROR`, etc.).

## Configuración, flags y límites

`AppConfig` se extiende manteniendo las propiedades actuales y agregando objetos inmutables:

```ts
// apps/api/src/config/env.ts
export interface AppConfig {
  readonly appEnv: AppEnv;
  readonly port: number;
  readonly flags: FeatureFlags;
  readonly llm: {
    readonly provider: LlmProvider;
    readonly model: string;
    readonly apiKeyDemo: string | undefined;
    readonly timeoutMs: number;
    readonly maxOutputTokens: number;
  };
  readonly embeddings: {
    readonly provider: EmbeddingsProvider;
    readonly timeoutMs: number;
  };
  readonly ingestion: {
    readonly chunkSize: number;
    readonly chunkOverlap: number;
  };
  readonly retrieval: {
    readonly topK: number;
  };
  readonly generation: {
    readonly maxTickets: number;
  };
  readonly admin: {
    readonly token: string | undefined;
  };
  readonly webOrigins: readonly string[];
  readonly database: {
    readonly url: string;
    readonly directUrl: string;
  };
}
```

| Variable | Default | Validación |
|---|---|---|
| `CHUNK_SIZE` | `500` | entero positivo |
| `CHUNK_OVERLAP` | `75` | entero >= 0 y menor que `CHUNK_SIZE` |
| `TOP_K` | `5` | entero positivo |
| `LLM_TIMEOUT_MS` | `45000` | entero positivo |
| `EMBEDDINGS_TIMEOUT_MS` | `10000` | entero positivo; acota cada inferencia de embeddings |
| `MAX_TICKETS` | `8` | entero entre 1 y 8 (tope del contrato) |
| `MAX_OUTPUT_TOKENS` | `3500` | entero entre 1 y 3500 |
| `ADMIN_INGEST_TOKEN` | ausente | string no vacío opcional; obligatorio si `ADMIN_INGEST_ENABLED=true`; nunca se expone ni se loguea |

Reglas cruzadas nuevas, además de las existentes (`APP_ENV=production` prohíbe `fake`; `APP_ENV=test` lo exige; cuatro flags default `false`; sin `OPENROUTER_API_KEY_EMBEDDINGS`):

- `GENERATION_ENABLED=true` y `LLM_PROVIDER=openrouter` exige `OPENROUTER_API_KEY_DEMO` no vacía al arrancar. Con la flag apagada no se exige clave.
- `ADMIN_INGEST_ENABLED=true` exige `ADMIN_INGEST_TOKEN` no vacío.
- `APP_ENV=production` con `ADMIN_INGEST_ENABLED=true` agrega un issue de configuración y falla el arranque; el endpoint queda siempre prohibido en producción.
- `APP_ENV=test` sigue exigiendo ambos proveedores `fake`; el test de carga perezosa con `EMBEDDINGS_PROVIDER=local` usa `APP_ENV=local`.
- `provideAppConfig` congela también los nuevos subobjetos; `ConfigValidationError` sigue mostrando solo `path` y mensajes, nunca valores.

`.env.example` agrega las variables nuevas con sus defaults, `ADMIN_INGEST_TOKEN=` vacío y sin `OPENROUTER_API_KEY_EMBEDDINGS`. `render.yaml` no embebe secretos; `api-prod` conserva `EMBEDDINGS_PROVIDER=local` y su `buildCommand` queda `npm ci --include=dev && npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api && npm run embeddings:fetch -w @brief-a-tickets/api && npm run db:deploy`; `api-staging` conserva `EMBEDDINGS_PROVIDER=fake`, su build actual y no descarga modelo.

## Embeddings locales, artefacto y benchmark

### Modelo y runtime

- Modelo activo (opción B aprobada, implementada y con benchmark real aprobado el 2026-12-29 en el commit `ee31af4`): `ibm-granite/granite-embedding-97m-multilingual-r2`, revisión `d0638e6c9b1f30388df3fd3187951b547c422883`, licencia `Apache-2.0` verificada en Hugging Face (`cardData.license = apache-2.0`), arquitectura ModernBERT (`ModernBertModel`), 384 dimensiones, máximo 32768 tokens, tokenizer de ~180K tokens y multilingüe con español. El export ONNX q8 se descarga desde `onnx/model_quint8_avx2.onnx` y se guarda en la caché local como `onnx/model_quantized.onnx`. El manifiesto fija 7 archivos (123565093 bytes en total).
- Pooling y prefijos: pooling CLS (`1_Pooling/config.json` con `pooling_mode_cls_token=true`), normalización L2 y sin prefijos. `config_sentence_transformers.json` tiene prompts query/document vacíos, así que no se aplican `query: ` ni `passage: ` ni ningún prefijo E5. El extractor se invoca con `pooling: "cls"` y `normalize: true`.
- Runtime: `@huggingface/transformers` `3.8.1` con ONNX Runtime Node CPU. La verificación estática de `3.8.1` confirma que `ModernBertModel` está soportado como modelo encoder-only, que `feature-extraction` soporta `pooling: "cls"` y que `dtype: "q8"` espera el sufijo de archivo `_quantized`, por eso la caché local usa `onnx/model_quantized.onnx`. Se agrega como dependencia nueva de `apps/api` con versión fijada y lockfile; `sharp` `0.35.6`/`tar` `8.2.3` quedan fijados por overrides y CI/Render fijan `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`.
- Opciones A agotadas: A, A2, A3 y A4 se ejecutaron en Render Free con el modelo histórico `Xenova/multilingual-e5-small` (5 archivos, prefijos E5, pooling medio) y fallaron el umbral de RSS; A no puede cumplir 400 MB / 30000 ms sin cambiar de modelo. El dueño aprobó B con el modelo Granite de 384 dimensiones, mismo esquema `vector(384)`, contratos y umbrales. Los hashes y mediciones E5 quedan en las subsecciones históricas y en `verification/evidence/nucleo-rag/`.
- `FakeEmbeddingsProvider` implementa el mismo puerto con vectorizador determinista por hash de tokens en 384 dimensiones, normalizado L2, sin red ni estado externo.

### Manifest, fetch y persistencia en Render

```ts
// apps/api/src/embeddings/local-model-manifest.ts
export const EMBEDDING_DIMENSION = 384;
export const LOCAL_EMBEDDING_MODEL = "ibm-granite/granite-embedding-97m-multilingual-r2";
export const LOCAL_EMBEDDING_LICENSE = "Apache-2.0";
export const LOCAL_EMBEDDING_REVISION = "d0638e6c9b1f30388df3fd3187951b547c422883";
export const LOCAL_EMBEDDING_ARCHITECTURE = "ModernBertModel";
export const LOCAL_EMBEDDING_POOLING = "cls";
export const LOCAL_EMBEDDING_ONNX_FILE = "onnx/model_quint8_avx2.onnx";
export const LOCAL_EMBEDDING_ONNX_CACHE_FILE = "onnx/model_quantized.onnx";

export interface LocalModelFile {
  readonly path: string; // origen en Hugging Face
  readonly cachePath: string; // ruta en la caché local del workspace
  readonly sha256: string;
  readonly bytes: number;
}

export interface LocalModelManifest {
  readonly model: string;
  readonly revision: string;
  readonly license: string;
  readonly quantization: "q8";
  readonly dimension: 384;
  readonly files: readonly LocalModelFile[];
}
```

El manifiesto versionado fija la revisión exacta, el SHA-256 y el tamaño de los 7 archivos, además de la correspondencia `path` → `cachePath` (solo el ONNX cambia de nombre). Los valores se verificaron en la revisión fijada, sin inventar hashes:

| `path` (Hugging Face)               | `cachePath` (caché local)           | Bytes     | SHA-256                                                            |
| ----------------------------------- | ----------------------------------- | --------- | ------------------------------------------------------------------ |
| `1_Pooling/config.json`             | `1_Pooling/config.json`             | 313       | `8bc5c9a40814fcf48d2fbe7cfeff4bee6736c3c2a823ba0ce098985c59d12ab7` |
| `config.json`                       | `config.json`                       | 1216      | `de948b0bdc6f356afad7a84b276d8dd7e7fe10fb9add1bb5e610621c28e41ebc` |
| `config_sentence_transformers.json` | `config_sentence_transformers.json` | 283       | `93a59cbc7d82a47a7148719d9b21c0f2f111121e495b3918143184f4cd0ea25e` |
| `onnx/model_quint8_avx2.onnx`       | `onnx/model_quantized.onnx`         | 98247878  | `a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e` |
| `special_tokens_map.json`           | `special_tokens_map.json`           | 871       | `013787ee251ff611722479197c00853b62113ad303cb0a36524231783c676c69` |
| `tokenizer.json`                    | `tokenizer.json`                    | 25301672  | `4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f` |
| `tokenizer_config.json`             | `tokenizer_config.json`             | 12860     | `6ed69389e30a8ecabfce2f9ebcdf0c908b34056f24d994340f2f216521c057d5` |

Total: 123565093 bytes. El README mínimo y la actualización de ADR-0003 registran modelo, licencia Apache-2.0, licencias del runtime/ONNX Runtime, revisión, tabla de hashes y el mapeo ONNX. Los hashes y archivos E5 de A/A2/A3/A4 son históricos y no describen el manifiesto activo.

- `apps/api/scripts/fetch-embeddings-model.ts` construye la URL HTTPS desde `file.path` (origen), verifica tamaño y SHA-256, y escribe/verifica la caché en `file.cachePath` dentro de `apps/api/.cache/embeddings/` (ruta del workspace ignorada por git). Antes de cualquier request valida ambos paths contra traversal y rechaza duplicados de `path` o `cachePath`. Si un hash o tamaño no coincide, falla con exit code distinto de cero. Si los archivos ya existen y verifican en `cachePath`, no vuelve a descargar. El resultado incluye `path` (por ejemplo `onnx/model_quint8_avx2.onnx`) y `cachePath` (por ejemplo `onnx/model_quantized.onnx`).
- Render runtime `node` nativo ejecuta el build command antes del start command y conserva los artefactos del build en el deploy; los cambios hechos en runtime se pierden en deploy o spin-down. Por eso el fetch corre en el build command de `api-prod`, escribiendo la caché dentro del árbol del workspace para que quede incluida en el artefacto de deploy que Render restaura en cada instancia y spin-up. El runtime no tiene el script de fetch ni lo invoca: solo lee la caché local y verifica hashes antes de cargar el modelo.
- `npm run build`, el build de CI y `npm test` no ejecutan el fetch ni descargan el modelo. `npm ci` sigue instalando dependencias npm normalmente desde el lockfile; la herméticidad se refiere a que build/test no hacen llamadas de red a proveedores ni a Hugging Face. El benchmark opt-in también usa solo la caché local.
- Si falta el artefacto o un hash no coincide en runtime, el loader lanza `ProviderError` (`model_unavailable`) sin intentar descargar ni usar red.

### Carga perezosa y puerto

```ts
// apps/api/src/embeddings/embeddings.provider.ts
export interface EmbeddingsProvider {
  embedQuery(text: string): Promise<readonly number[]>;
  embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[])[]>;
}

// apps/api/src/embeddings/local-model-loader.ts
export interface LocalModelRuntime {
  embed(texts: readonly string[]): Promise<readonly (readonly number[])[]>;
}

export interface LocalEmbeddingModelLoader {
  getRuntime(): Promise<LocalModelRuntime>;
}

export class LazyLocalModelLoader implements LocalEmbeddingModelLoader {
  constructor(
    private readonly createRuntime: () => Promise<LocalModelRuntime>,
    private readonly loadTimeoutMs?: number,
  );
  getRuntime(): Promise<LocalModelRuntime>; // memoiza la promesa; un fallo no deja una promesa resuelta
}
```

`LocalEmbeddingsProvider` no aplica prefijos: pasa `[text]` en `embedQuery` y `[...texts]` en `embedDocuments` sin modificar. Llama a `loader.getRuntime()` en cada operación (el loader memoiza la carga) y ejecuta la inferencia con timeout `EMBEDDINGS_TIMEOUT_MS`; valida dimensión 384 y valores finitos antes de devolver. La carga inicial del runtime usa un tope fijo `LOCAL_MODEL_LOAD_TIMEOUT_MS = 30_000`, separado de `EMBEDDINGS_TIMEOUT_MS`, porque el presupuesto combinado de carga + primer embedding es ≤30 s. El import de `@huggingface/transformers` es dinámico dentro de la factoría del runtime (`createTransformersRuntimeFactory`) y configura el uso exclusivo de la caché local, con descarga remota deshabilitada. El loader valida `path` y `cachePath`, rechaza duplicados en ambos y verifica presencia/tamaño/SHA-256 en `cachePath`; el pipeline usa `dtype: manifest.quantization` (`q8`), los seis `sessionOptions` de A4 y el extractor se invoca con `pooling: "cls"` y `normalize: true`. Construir el provider o la app no importa el runtime ni lee el artefacto.

### Benchmark bloqueante

`apps/api/src/embeddings/benchmark-embeddings-model.ts` es un entrypoint opt-in separado (`npm run embeddings:bench -w apps/api`) que se compila con `npm run build` en `apps/api/dist/embeddings/benchmark-embeddings-model.js` y se ejecuta con Node sobre `dist` (`node dist/embeddings/benchmark-embeddings-model.js`, sin `tsx`) para que el runtime del benchmark coincida con el de producción (`node dist/main.js`). Requiere `npm run build` previo y no corre en `npm test`, `npm run test:db` ni CI. El benchmark:

- corre en un proceso nuevo con la caché ya descargada y sin red;
- mide RSS del sistema operativo (en Linux `process.memoryUsage().rss` y `VmHWM` de `/proc/self/status`; no solo `heapUsed`) antes y después de cargar el modelo y ejecutar embeddings;
- mide tiempo desde el inicio de la carga hasta el primer embedding;
- verifica arquitectura `ModernBertModel`, pooling `cls`, dimensión 384, normalización L2, ausencia de prefijos E5 (`noPrefixesVerified`) y determinismo;
- imprime un JSON con modelo, revisión, arquitectura, pooling, dimensión, cuantización, `sessionOptions` (los seis valores de A4), hashes verificados, licencia, archivos con `path` y `cachePath`, RSS pico en MB, tiempo de carga + primer embedding, `noPrefixesVerified`, `deterministic` y `passed`;
- falla con exit code distinto de cero si RSS pico > 400 MB o tiempo > 30 s; `passed` exige también `noPrefixesVerified` true.

El benchmark se ejecuta en Render Free real o en un entorno con límites equivalentes de 0.1 CPU y 512 MB. Debe registrar además que la caché escrita durante el build sobrevive al salto build→runtime sin red (por ejemplo, build logs de Render con fetch/hashes y arranque posterior con la caché presente y sin salida de red). Si no cumple, el ticket queda bloqueado, se documenta el fallback en esta arquitectura y ADR-0003, se decide con el dueño y se ajustan modelo/dimensión/contratos/migración antes de cualquier merge. El benchmark no forma parte de `npm test` ni de CI.

#### Resultado real del primer intento (2026-12-29)

- **Entorno y commit:** Render Free real temporal, 0.1 CPU y 512 MB, commit `7583a3c` en `slice/nucleo-rag`. El build terminó con éxito y el fetch dejó el artefacto. El comando de arranque temporal fue `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- **Resultado:** `passed=false` y exit code 1. Falló solo por RSS pico: `peakRssMb=447.73` MB y `vmHwmMb=447.73` MB contra `maxPeakRssMb=400` MB, 47.73 MB sobre el umbral. El tiempo pasó: `loadAndFirstEmbeddingMs=25599.64` ms contra `maxLoadAndFirstEmbeddingMs=30000` ms. `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` dieron `true`. El JSON completo registra modelo `Xenova/multilingual-e5-small`, revisión `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, dimensión 384, cuantización q8 y licencia MIT. Como el benchmark salió con exit code 1, `npm start` no llegó a ejecutarse en ese intento.
- **Evidencia:** [verification/evidence/nucleo-rag/local-model-benchmark-failed.json](../../verification/evidence/nucleo-rag/local-model-benchmark-failed.json) y [verification/evidence/nucleo-rag/render-free-fetch-build-startup.log](../../verification/evidence/nucleo-rag/render-free-fetch-build-startup.log).
- **Persistencia build→runtime:** el build terminó con éxito y el benchmark en runtime verificó los hashes de los 5 archivos del manifiesto con `hashesVerified=true`. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto estuvo presente y verificó en runtime, pero no afirma ausencia total de red más allá de eso.
- **Consecuencia:** el ticket 01 sigue en `Status: ready-for-agent` y no se marca `done`. No se desbloquean los tickets 02 a 14, no se mergea a `main` y no se cambian umbrales, modelo, dimensión ni contratos sin decisión del dueño.

#### Resultado real del rerun con opción A (2026-12-29)

- **Entorno y commit:** Render Free real temporal `nucleo-rag-bench-tmp`, 0.1 CPU y 512 MB, commit `c225f5d` en `slice/nucleo-rag`. El build terminó con éxito y el fetch dejó el artefacto (`downloaded=true` en los 5 archivos). El comando de arranque temporal fue `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- **Resultado:** `passed=false` y exit code 1. Falló ambos umbrales: `peakRssMb=422.06` MB y `vmHwmMb=422.06` MB contra `maxPeakRssMb=400` MB, 22.06 MB sobre el umbral; `loadAndFirstEmbeddingMs=33402.74` ms contra `maxLoadAndFirstEmbeddingMs=30000` ms, 3402.74 ms sobre el umbral. El benchmark ejecutó `sessionOptions` con los cinco valores exactos de la opción A (`executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`), sin `graphOptimizationLevel`. `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` dieron `true`. El JSON completo registra modelo `Xenova/multilingual-e5-small`, revisión `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, dimensión 384, cuantización q8 y licencia MIT. Como el benchmark salió con exit code 1, `npm start` no llegó a ejecutarse en ese intento.
- **Evidencia:** [verification/evidence/nucleo-rag/local-model-benchmark-option-a-failed.json](../../verification/evidence/nucleo-rag/local-model-benchmark-option-a-failed.json) y [verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a.log](../../verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a.log).
- **Persistencia build→runtime:** el build terminó con éxito, el fetch descargó y verificó los 5 archivos, y el benchmark en runtime reportó `hashesVerified=true`. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto estuvo presente y verificó en runtime, sin afirmar más allá de eso.
- **Consecuencia:** el ticket 01 sigue en `Status: ready-for-agent` y no se marca `done`. No se desbloquean los tickets 02 a 14, no se mergea a `main` y no se cambian umbrales, modelo, dimensión ni contratos sin decisión del dueño.

#### Resultado real del rerun con opción A2 (2026-12-29)

- **Entorno y commit:** Render Free real temporal, 0.1 CPU y 512 MB, commit `6e30176` en `slice/nucleo-rag`. El fetch descargó y verificó los 5 archivos (`downloaded=true`), el build terminó con éxito y el benchmark se ejecutó con `node dist/embeddings/benchmark-embeddings-model.js` sin `tsx`. El comando de arranque temporal fue `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- **Resultado:** `passed=false` y exit code 1. Falló solo por RSS pico: `peakRssMb=408.41` MB y `vmHwmMb=408.41` MB contra `maxPeakRssMb=400` MB, 8.41 MB sobre el umbral; el tiempo pasó con `loadAndFirstEmbeddingMs=23796.37` ms contra `maxLoadAndFirstEmbeddingMs=30000` ms. `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` dieron `true`. `sessionOptions` se ejecutó con los cinco valores existentes de la opción A (`executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`) y sin `graphOptimizationLevel`. El JSON completo registra modelo `Xenova/multilingual-e5-small`, revisión `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, dimensión 384, cuantización q8 y licencia MIT. Como el benchmark salió con exit code 1, `npm start` no llegó a ejecutarse en ese intento.
- **Evidencia:** [verification/evidence/nucleo-rag/local-model-benchmark-option-a2-failed.json](../../verification/evidence/nucleo-rag/local-model-benchmark-option-a2-failed.json) y [verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a2.log](../../verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a2.log).
- **Persistencia build→runtime:** el build terminó con éxito, el fetch descargó y verificó los 5 archivos, y el benchmark en runtime reportó `hashesVerified=true`. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto estuvo presente y verificó en runtime, sin afirmar más allá de eso.
- **Consecuencia:** el ticket 01 sigue en `Status: ready-for-agent` y no se marca `done`. No se desbloquean los tickets 02 a 14, no se mergea a `main` y no se cambian umbrales, modelo, dimensión ni contratos sin decisión del dueño.

#### Resultado real del rerun con opción A3 (2026-12-29)

- **Entorno y commit:** Render Free real temporal, 0.1 CPU y 512 MB, commit `28473e9` en `slice/nucleo-rag`. El fetch descargó y verificó los 5 archivos (`downloaded=true`), el build terminó con éxito y el benchmark se ejecutó con `node dist/embeddings/benchmark-embeddings-model.js` sin `tsx`. El comando de arranque temporal fue `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- **Resultado:** `passed=false` y exit code 1. Falló solo por RSS pico: `peakRssMb=404.04` MB y `vmHwmMb=404.04` MB contra `maxPeakRssMb=400` MB, 4.04 MB sobre el umbral; también registró `processRssMb=403.21` MB, `peakRssBytes=423661568` y `baselineProcessRssMb=48.73` MB. El tiempo pasó con `loadAndFirstEmbeddingMs=23083.53` ms contra `maxLoadAndFirstEmbeddingMs=30000` ms. `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` dieron `true`. `sessionOptions` se ejecutó con los seis valores exactos de la opción A3 (`executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`, `graphOptimizationLevel: "basic"`). El JSON completo registra modelo `Xenova/multilingual-e5-small`, revisión `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, dimensión 384, cuantización q8 y licencia MIT. Como el benchmark salió con exit code 1, `npm start` no llegó a ejecutarse en ese intento.
- **Evidencia:** [verification/evidence/nucleo-rag/local-model-benchmark-option-a3-failed.json](../../verification/evidence/nucleo-rag/local-model-benchmark-option-a3-failed.json) y [verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a3.log](../../verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a3.log).
- **Persistencia build→runtime:** el build terminó con éxito, el fetch descargó y verificó los 5 archivos, y el benchmark en runtime reportó `hashesVerified=true`. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto estuvo presente y verificó en runtime, sin afirmar más allá de eso.
- **Consecuencia:** el ticket 01 sigue en `Status: ready-for-agent` y no se marca `done`. No se desbloquean los tickets 02 a 14, no se mergea a `main` y no se cambian umbrales, modelo, dimensión ni contratos sin decisión del dueño.

#### Resultado real del rerun con opción A4 (2026-12-29)

- **Entorno y commit:** Render Free real temporal, 0.1 CPU y 512 MB, commit `097f3bc` en `slice/nucleo-rag`, con el modelo histórico `Xenova/multilingual-e5-small` y sus 5 archivos. El fetch descargó y verificó los 5 archivos (`downloaded=true`), el build terminó con éxito y el benchmark se ejecutó con `node dist/embeddings/benchmark-embeddings-model.js` sin `tsx`. El comando de arranque temporal fue `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- **Resultado:** `passed=false` y exit code 1. Falló solo por RSS pico: `peakRssMb=402.96` MB y `vmHwmMb=402.96` MB contra `maxPeakRssMb=400` MB, 2.96 MB sobre el umbral; también registró `processRssMb=402.09` MB, `peakRssBytes=422531072` y `baselineProcessRssMb=50.71` MB. El tiempo pasó con `loadAndFirstEmbeddingMs=23893.34` ms contra `maxLoadAndFirstEmbeddingMs=30000` ms. `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` dieron `true`. `sessionOptions` se ejecutó con los seis valores exactos de la opción A4 (`executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`, `graphOptimizationLevel: "disabled"`). El JSON completo registra modelo `Xenova/multilingual-e5-small`, revisión `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, dimensión 384, cuantización q8 y licencia MIT. Como el benchmark salió con exit code 1, `npm start` no llegó a ejecutarse en ese intento y la instancia se reinició.
- **Evidencia:** [verification/evidence/nucleo-rag/local-model-benchmark-option-a4-failed.json](../../verification/evidence/nucleo-rag/local-model-benchmark-option-a4-failed.json) y [verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a4.log](../../verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a4.log).
- **Persistencia build→runtime:** el build terminó con éxito, el fetch descargó y verificó los 5 archivos, y el benchmark en runtime reportó `hashesVerified=true`. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto estuvo presente y verificó en runtime, sin afirmar más allá de eso.
- **Consecuencia:** A, A2, A3 y A4 quedaron agotadas y fallidas; A no puede cumplir 400 MB / 30000 ms sin cambiar de modelo. El dueño aprobó la opción B con `ibm-granite/granite-embedding-97m-multilingual-r2` de 384 dimensiones, sin cambiar contratos, esquema `vector(384)` ni umbrales; su rerun real posterior del 2026-12-29 en el commit `ee31af4` pasó con `passed=true` (ver el resultado de opción B abajo). El ticket 01 quedó `Status: done`; el ticket 02 quedó habilitado como siguiente (`Status: ready-for-agent`); los tickets 02 a 14 siguen sin implementar, G2 no está alcanzado y no se mergea a `main` en este cierre.

#### Resultado real del rerun con opción B (2026-12-29)

- **Entorno y commit:** Render Free real temporal `nucleo-rag-bench-tmp`, 0.1 CPU y 512 MB, commit `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303` en `slice/nucleo-rag`, con el modelo `ibm-granite/granite-embedding-97m-multilingual-r2`. El fetch corrió en el build y descargó y verificó los 7 archivos (`downloaded=true`) en `/opt/render/project/src/apps/api/.cache/embeddings`, incluido `path` `onnx/model_quint8_avx2.onnx` → `cachePath` `onnx/model_quantized.onnx`. El build terminó con éxito y el start command ejecutó `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`; el benchmark corrió con `node dist/embeddings/benchmark-embeddings-model.js` sin `tsx`.
- **Resultado:** `passed=true`. El JSON real registra `model=ibm-granite/granite-embedding-97m-multilingual-r2`, `revision=d0638e6c9b1f30388df3fd3187951b547c422883`, `architecture=ModernBertModel`, `pooling=cls`, `dimension=384`, `quantization=q8`, `license=Apache-2.0`, `hashesVerified=true`, 7 `files` con `path` y `cachePath`, `baselineProcessRssMb=50.94`, `peakRssMb=391.27` <= `maxPeakRssMb=400` (margen 8.73 MB), `peakRssBytes=410271744`, `vmHwmMb=391.27`, `processRssMb=384.89`, `memorySource="VmHWM+process.memoryUsage.rss"`, `loadAndFirstEmbeddingMs=17898.88` <= `maxLoadAndFirstEmbeddingMs=30000` (margen 12101.12 ms), `dimensionVerified=true`, `normalizedL2=true`, `noPrefixesVerified=true`, `deterministic=true`, `thresholds` 400 MB / 30000 ms. `sessionOptions` se ejecutó con los seis valores exactos de A4 (`executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`, `graphOptimizationLevel: "disabled"`). Después del benchmark, `npm start` ejecutó `node dist/main.js`, el servicio quedó live y `GET /api/status` respondió 200.
- **Evidencia:** [verification/evidence/nucleo-rag/local-model-benchmark.json](../../verification/evidence/nucleo-rag/local-model-benchmark.json) y [verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-b.log](../../verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-b.log); checklist en [verification/evidence/nucleo-rag/render-free-rerun-option-b.md](../../verification/evidence/nucleo-rag/render-free-rerun-option-b.md).
- **Persistencia build→runtime:** el fetch corrió en el build y el runtime verificó los hashes de los 7 archivos desde la caché local con `hashesVerified=true`. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto estuvo presente y verificó en runtime, sin afirmar ausencia total de red más allá de eso.
- **Consecuencia:** el ticket 01 quedó `Status: done` y el ticket 02 quedó habilitado como siguiente según dependencias (`Status: ready-for-agent`). Los tickets 02 a 14 siguen sin implementar, G2 no está alcanzado y no se mergea a `main` en este cierre. Las evaluaciones de calidad no están hechas y quedan para la slice `evals`.

#### Fallback: opciones A, A2, A3 y A4 ejecutadas y fallidas; A agotada; opción B aprobada, ejecutada y con benchmark real aprobado

El dueño aprobó las opciones A, A2, A3 y A4 del fallback acotado y luego aprobó la opción B. A se ejecutó en el commit `c225f5d` y falló ambos umbrales (`peakRssMb=422.06` MB > 400 MB y `loadAndFirstEmbeddingMs=33402.74` ms > 30000 ms); A2 se ejecutó con `6e30176` y falló solo por RSS pico (`peakRssMb=408.41` MB > 400 MB, 8.41 MB sobre); A3 se ejecutó con `28473e9` y falló solo por RSS pico (`peakRssMb=404.04` MB > 400 MB, 4.04 MB sobre); A4 se ejecutó con `097f3bc` y falló solo por RSS pico (`peakRssMb=402.96` MB > 400 MB, 2.96 MB sobre), con `loadAndFirstEmbeddingMs=23893.34` ms <= 30000 ms y los seis `sessionOptions` exactos incluido `graphOptimizationLevel: "disabled"`. A, A2, A3 y A4 están agotadas y fallidas: A no puede alcanzar los umbrales sin cambiar de modelo. Las evidencias están en `verification/evidence/nucleo-rag/local-model-benchmark-failed.json`, `local-model-benchmark-option-a-failed.json`, `local-model-benchmark-option-a2-failed.json`, `local-model-benchmark-option-a3-failed.json`, `local-model-benchmark-option-a4-failed.json` y sus logs `render-free-fetch-build-startup*.log`; la checklist histórica de A está en [verification/evidence/nucleo-rag/render-free-rerun-option-a.md](../../verification/evidence/nucleo-rag/render-free-rerun-option-a.md).

La opción B está aprobada, implementada y ejecutada con `ibm-granite/granite-embedding-97m-multilingual-r2` (revisión `d0638e6c9b1f30388df3fd3187951b547c422883`, licencia Apache-2.0, arquitectura `ModernBertModel`, máximo 32768 tokens, tokenizer ~180K tokens, 384 dimensiones, q8, pooling CLS, normalización L2, sin prefijos), 7 archivos pinneados con SHA-256/bytes (123565093 bytes en total) y ONNX descargado desde `onnx/model_quint8_avx2.onnx` a la caché `onnx/model_quantized.onnx`. Mantiene contratos, esquema `vector(384)`, umbrales 400 MB / 30000 ms, los seis `sessionOptions` de A4 y el benchmark compilado con Node sin `tsx`. El benchmark real de B se ejecutó en Render Free temporal `nucleo-rag-bench-tmp` el 2026-12-29 con el commit `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303` y pasó con `passed=true`: `peakRssMb=391.27` MB <= 400 MB (margen 8.73 MB) y `loadAndFirstEmbeddingMs=17898.88` ms <= 30000 ms (margen 12101.12 ms), con `hashesVerified`, `dimensionVerified`, `normalizedL2`, `noPrefixesVerified` y `deterministic` en `true`; `npm start` ejecutó `node dist/main.js` y `GET /api/status` respondió 200. La evidencia está en [local-model-benchmark.json](../../verification/evidence/nucleo-rag/local-model-benchmark.json) y [render-free-fetch-build-startup-option-b.log](../../verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-b.log); la checklist está en [render-free-rerun-option-b.md](../../verification/evidence/nucleo-rag/render-free-rerun-option-b.md). El fetch corrió en el build y el runtime verificó los hashes desde la caché local; los logs no incluyen una captura separada de tráfico de red y no se afirma ausencia total de red más allá de eso. El ticket 01 quedó `Status: done`, el ticket 02 quedó habilitado como siguiente (`Status: ready-for-agent`), los tickets 02 a 14 siguen sin implementar, G2 no está alcanzado y no se mergea a `main` en este cierre; las evaluaciones de calidad quedan para `evals`.

| Opción | Impacto | Riesgo | Recomendación |
|---|---|---|---|
| A. Optimización de memoria de ONNX Runtime con el mismo modelo, artefacto y dimensión 384 | **A, A2, A3 y A4 ejecutadas y fallidas; A agotada.** `LOCAL_MODEL_SESSION_OPTIONS` se pasó como `session_options` a `pipeline`: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`; A y A2 corrieron sin `graphOptimizationLevel`, A3 agregó `graphOptimizationLevel: "basic"` y A4 cambió solo ese valor a `"disabled"`. El rerun real de A del 2026-12-29 en `nucleo-rag-bench-tmp` con `c225f5d` falló ambos umbrales: `peakRssMb=422.06` MB > 400 MB (22.06 MB sobre) y `loadAndFirstEmbeddingMs=33402.74` ms > 30000 ms (3402.74 ms sobre). El rerun real de A2 del 2026-12-29 con `6e30176` (benchmark compilado con Node sobre `dist`, sin `tsx`) falló solo por RSS pico: `peakRssMb=408.41` MB > 400 MB (8.41 MB sobre) y `loadAndFirstEmbeddingMs=23796.37` ms <= 30000 ms; `sessionOptions` mantuvo los cinco valores existentes sin `graphOptimizationLevel`. El rerun real de A3 del 2026-12-29 con `28473e9` (benchmark compilado con Node sobre `dist`, sin `tsx`) falló solo por RSS pico: `peakRssMb=404.04` MB > 400 MB (4.04 MB sobre), `vmHwmMb=404.04` MB, `processRssMb=403.21` MB, `peakRssBytes=423661568`, `baselineProcessRssMb=48.73` MB, y `loadAndFirstEmbeddingMs=23083.53` ms <= 30000 ms; `sessionOptions` ejecutó los seis valores exactos con `graphOptimizationLevel: "basic"`. El rerun real de A4 del 2026-12-29 con `097f3bc` (benchmark compilado con Node sobre `dist`, sin `tsx`) falló solo por RSS pico: `peakRssMb=402.96` MB > 400 MB (2.96 MB sobre), `vmHwmMb=402.96` MB, `processRssMb=402.09` MB, `peakRssBytes=422531072`, `baselineProcessRssMb=50.71` MB y `loadAndFirstEmbeddingMs=23893.34` ms <= 30000 ms; `sessionOptions` ejecutó los seis valores exactos con `graphOptimizationLevel: "disabled"`. Evidencia de A4 en `local-model-benchmark-option-a4-failed.json` y `render-free-fetch-build-startup-option-a4.log`. | A, A2, A3 y A4 no alcanzaron el umbral de RSS; con E5 no se cumple 400 MB solo con optimizaciones de ONNX Runtime. | Agotada; no continuar con variantes A sin cambiar de modelo y sin nueva decisión del dueño. |
| B. Cambio de modelo o cuantización | **Aprobada, implementada y con benchmark real aprobado (`passed=true`).** Modelo `ibm-granite/granite-embedding-97m-multilingual-r2`, revisión `d0638e6c9b1f30388df3fd3187951b547c422883`, Apache-2.0, arquitectura `ModernBertModel`, máximo 32768 tokens, tokenizer ~180K tokens, 384 dimensiones, q8, pooling CLS, normalización L2, sin prefijos E5, 7 archivos pinneados (123565093 bytes; el ONNX `onnx/model_quint8_avx2.onnx` se guarda como `onnx/model_quantized.onnx`) y tabla de hashes en el manifiesto/README/ADR. Mantiene contratos, esquema `vector(384)`, umbrales 400 MB / 30000 ms, los seis `sessionOptions` de A4 y el benchmark compilado con Node sin `tsx`; el benchmark reporta `architecture`, `pooling`, `files` con `path` y `cachePath`, y `noPrefixesVerified`. La verificación estática de `@huggingface/transformers` `3.8.1` confirma soporte de `ModernBertModel` y `pooling: "cls"`. El rerun real en Render Free temporal `nucleo-rag-bench-tmp` con el commit `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303` descargó y verificó los 7 archivos en el build (`downloaded=true`, `/opt/render/project/src/apps/api/.cache/embeddings`), ejecutó `node dist/embeddings/benchmark-embeddings-model.js` sin `tsx` y dio `passed=true`: `peakRssMb=391.27` MB <= 400 MB (margen 8.73 MB), `vmHwmMb=391.27` MB, `processRssMb=384.89` MB, `peakRssBytes=410271744`, `baselineProcessRssMb=50.94` MB, `loadAndFirstEmbeddingMs=17898.88` ms <= 30000 ms (margen 12101.12 ms), `hashesVerified`, `dimensionVerified`, `normalizedL2`, `noPrefixesVerified` y `deterministic` en `true`. Luego `npm start` ejecutó `node dist/main.js`, el servicio quedó live y `GET /api/status` respondió 200. Evidencia en [local-model-benchmark.json](../../verification/evidence/nucleo-rag/local-model-benchmark.json) y [render-free-fetch-build-startup-option-b.log](../../verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-b.log). El fetch corrió en el build y el runtime verificó hashes desde la caché local; los logs no incluyen captura separada de tráfico de red y no se afirma ausencia total de red más allá de eso. | Cambian modelo, arquitectura, tokenizer y calidad; RSS y cold start medidos dentro de umbrales en Render Free; calidad/evals quedan por validar en `evals`. | Aprobada y medida; avanzar con el ticket 02 (`Status: ready-for-agent`); no se requieren C ni D. La calidad queda para `evals`. |
| C. Ajuste de dimensión o contratos | Si un modelo nuevo tiene otra dimensión o se trunca, hay que cambiar `EMBEDDING_DIMENSION`, migración `vector(n)`, repositorio, contratos, tests, reingesta y evals. La dimensión del vector es despreciable frente al RSS de carga del modelo, así que no resuelve por sí sola el fallo. | Alto impacto y riesgo; cambia alcance, esquema y datos. | No necesaria: B pasó los umbrales; solo si se requiere cambio de dimensión/modelo y el dueño aprueba el cambio de alcance y ADR. |
| D. Alternativas de runtime o deploy | WASM u otro runtime, sidecar o cambiar de plan o servicio. Mayor complejidad y posible contradicción con Render Free, presupuesto USD 0 y ADR-0004. | Alto; cambia arquitectura y operación. | No necesaria: B pasó en Render Free; requiere decisión y ADR del dueño si se reconsidera. |

Decisiones y próximo paso del dueño:

1. El dueño aprobó la opción B y su rerun real del 2026-12-29 con el commit `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303` pasó con `passed=true`; la evidencia quedó guardada y aprobada.
2. No hay decisiones abiertas sobre C ni D: no son necesarias ni están aprobadas; cualquier cambio de umbrales, modelo, dimensión o contratos requiere aprobación del dueño.
3. Próximo paso: implementar el ticket 02 como frontier (`Status: ready-for-agent`); los tickets 02 a 14 siguen sin implementar, G2 no está alcanzado y no se mergea a `main` en este cierre.
4. Las evaluaciones de calidad del modelo quedan pendientes para la slice `evals`.

El ticket 01 quedó `Status: done`; el ticket 02 es el siguiente según dependencias (`Status: ready-for-agent`) y los tickets 02 a 14 siguen sin implementar, con G2 pendiente y sin merge a `main` en este cierre.

## Proveedores LLM y embeddings: puertos, adapters y errores

```ts
// apps/api/src/providers/provider-error.ts
export type ProviderFailure =
  | "http_error"
  | "timeout"
  | "invalid_response"
  | "model_unavailable"
  | "invalid_vector";

export class ProviderError extends Error {
  readonly reason: ProviderFailure;
}

// apps/api/src/llm/llm.provider.ts
export interface PromptMessage {
  readonly role: "system" | "user";
  readonly content: string;
}

export interface LlmUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface LlmRequest {
  readonly messages: readonly PromptMessage[];
  readonly maxOutputTokens: number;
  readonly retrieval: {
    readonly brief: string;
    readonly chunks: readonly RetrievedChunk[];
  };
}

export interface LlmResult {
  readonly text: string;
  readonly usage?: LlmUsage;
}

export interface LlmProvider {
  generate(request: LlmRequest): Promise<LlmResult>;
}
```

- `FakeLlmProvider` es determinista y sin red. Por defecto arma una respuesta válida a partir de `request.retrieval.chunks`, con citas que son substrings reales del top-k. Acepta una función `respond?: (request: LlmRequest) => string | Promise<string>` para tests de reparación y de inyección; el caso de staging usa el comportamiento por defecto.
- `OpenRouterLlmProvider` es el único adapter HTTP OpenAI-compatible. Construye el request de chat completions con `config.llm.model` (`LLM_MODEL`), `messages`, `max_tokens` acotado por `MAX_OUTPUT_TOKENS` y header `Authorization: Bearer <OPENROUTER_API_KEY_DEMO>`. No envía ni registra `retrieval` como metadato adicional; solo los mensajes.
- El adapter recibe `fetchImpl` y `sleep` inyectables con defaults `globalThis.fetch` y espera acotada. Timeout por intento con `AbortController` y `LLM_TIMEOUT_MS`. Como máximo un reintento con backoff fijo acotado (250 ms) solo ante 429, 5xx o timeout; 4xx y errores de parseo no se reintentan. Agotado, lanza `ProviderError` sin incluir cuerpo crudo, headers, clave ni URL con query. Una respuesta sin `choices[0].message.content` string o JSON inválido del sobre del proveedor se mapea a `PROVIDER_ERROR` (proveedor) o queda como texto crudo para validación del pipeline según corresponda; nunca se loguea contenido.
- `FakeEmbeddingsProvider` y `LocalEmbeddingsProvider` implementan `EmbeddingsProvider`. El local valida longitud 384 y valores finitos; la normalización L2 la aplica el extractor con `normalize: true`; el fake garantiza vector no nulo y L2=1.
- `createLlmProvider(config)` y `createEmbeddingsProvider(config, localModelLoader?)` son las únicas factorías de selección de adapters; las usan `AppModule` y el CLI. `createApp` permite inyectar `llmProvider`, `embeddingsProvider` y `localModelLoader` para tests sin cambiar la selección de producción.
- No hay fallback automático de OpenRouter a fake; en producción el fake está prohibido por configuración y un fallo del adapter siempre es `PROVIDER_ERROR`.

## Chunking, esquema Prisma, migración y repositorio

### Chunker puro

```ts
// apps/api/src/ingestion/chunker.ts
export interface ChunkerOptions {
  readonly chunkSize: number;
  readonly chunkOverlap: number;
}

export interface ChunkDraft {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly contentHash: string;
}

export function chunkDocument(
  document: { readonly source: string; readonly content: string },
  options: ChunkerOptions,
): readonly ChunkDraft[];
```

Reglas:

- `source` es la ruta relativa normalizada con separadores POSIX.
- Se reconocen encabezados Markdown (`#` a `######`) y, para `schema.prisma`, bloques de nivel superior `model`, `enum`, `generator` y `datasource`. El encabezado de cada Chunk es el breadcrumb de encabezados activos (o el nombre de fuente si no hay encabezados).
- El cuerpo de cada sección se parte por tamaño en caracteres con solapamiento `CHUNK_OVERLAP`; el solapamiento no cruza encabezados ni supera el tamaño. Se rechazan `chunkSize <= 0`, `chunkOverlap < 0` y `chunkOverlap >= chunkSize`.
- `contentHash` es SHA-256 del contenido; `chunkId` es SHA-256 de `source`, índice del Chunk dentro de la fuente y contenido, en hex. Es determinista y estable entre reingestas.
- Los Chunks vacíos se descartan; el contenido mantiene texto original suficiente para citas textuales.

### Prisma y migración

`apps/api/prisma/schema.prisma` agrega:

```prisma
model DocumentChunk {
  chunkId     String                @id
  source      String
  heading     String
  content     String
  contentHash String
  embedding   Unsupported("vector(384)")

  @@index([source], map: "DocumentChunk_source_idx")
  @@index([embedding], map: "DocumentChunk_embedding_hnsw_cosine_idx")
}
```

La migración `apps/api/prisma/migrations/20261229000000_add_document_chunks/migration.sql`:

```sql
CREATE TABLE "DocumentChunk" (
  "chunkId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "heading" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "embedding" vector(384) NOT NULL,
  CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("chunkId")
);

CREATE INDEX "DocumentChunk_source_idx" ON "DocumentChunk" ("source");

CREATE INDEX "DocumentChunk_embedding_hnsw_cosine_idx"
  ON "DocumentChunk" USING hnsw ("embedding" vector_cosine_ops);
```

La dimensión 384 es única para modelo local, fake, migración y tests; un test de DB verifica el tipo de columna. `embedding` se escribe y consulta con SQL parametrizado; Prisma no inserta el campo `Unsupported` por su API tipada.

### Repositorio único de Chunks

```ts
// apps/api/src/retrieval/document-chunk.repository.ts
export interface PersistableChunk extends ChunkDraft {
  readonly embedding: readonly number[];
}

export interface RetrievedChunk {
  readonly chunkId: string;
  readonly source: string;
  readonly heading: string;
  readonly content: string;
  readonly distance: number;
}

export class DocumentChunkRepository {
  constructor(database: LazyPrisma);

  replaceSource(source: string, chunks: readonly PersistableChunk[]): Promise<number>;
  deleteSourcesNotIn(sources: readonly string[]): Promise<number>;
  searchByEmbedding(embedding: readonly number[], topK: number): Promise<readonly RetrievedChunk[]>;
}
```

- `replaceSource` abre una transacción Prisma, borra los Chunks de esa fuente e inserta los nuevos con `$executeRaw` parametrizado; el vector se serializa a partir de un array validado de 384 números finitos y se pasa como parámetro con cast `::vector` dentro de la consulta fija. No se concatena SQL ni se interpola texto de usuario.
- `deleteSourcesNotIn` limpia Chunks de fuentes ausentes al reingestar el Corpus completo.
- `searchByEmbedding` usa `$queryRaw` con parámetros para vector y `topK`, ordena por `embedding <=> ${vector}::vector` ascendente y devuelve columnas tipadas. Valida dimensión y finitud antes de consultar; si el repositorio recibe un vector inválido lanza error interno seguro, nunca ejecuta SQL con contenido inválido.
- `LazyPrisma` sigue siendo el único dueño de la conexión; ningún servicio nuevo toca Prisma directamente.

## Ingesta: servicio, CLI y endpoint admin

```ts
// apps/api/src/ingestion/ingestion.service.ts
export interface IngestSummary {
  readonly documents: number;
  readonly chunks: number;
}

export class IngestionService {
  constructor(
    embeddings: EmbeddingsProvider,
    repository: DocumentChunkRepository,
    chunking: ChunkerOptions,
  );
  ingestCorpus(sourceDir: string): Promise<IngestSummary>;
}
```

`AppModule` arma `IngestionService` pasando `config.ingestion` (`chunkSize` y `chunkOverlap`) como tercer argumento; el CLI usa la misma factoría de configuración.

Flujo único para CLI y admin:

1. `loadCorpus(sourceDir)` lee los archivos del directorio en orden determinista (`.md` y `.prisma`), normaliza a UTF-8/POSIX y devuelve `{ source, content }[]`; no acepta rutas desde requests.
2. `chunkDocument` produce los borradores por fuente.
3. `embeddings.embedDocuments` procesa los contenidos en lotes secuenciales acotados (constante de implementación, por ejemplo 16, para no inflar memoria del modelo local) y se asocian los vectores.
4. Por fuente, `repository.replaceSource` persiste en transacción; al final `repository.deleteSourcesNotIn` elimina fuentes ausentes.
5. Se devuelve `{ documents, chunks }` agregado; nunca se imprimen contenidos, rutas sensibles ni vectores. Si un provider falla, se propaga `ProviderError` y el borde lo mapea a error seguro.

`apps/api/src/ingestion/corpus-paths.ts` resuelve la raíz del paquete API y del repo a partir de `import.meta.url` (funciona igual desde `src/` y `dist/`), de modo que `--source corpus/music-saas` y el Corpus fijado del admin apuntan al repositorio sin depender del cwd. El admin ignora el body y usa solo el Corpus fijo `corpus/music-saas`.

### CLI

- Entrypoint `apps/api/src/ingestion/ingest-cli.ts`; script de workspace `ingest` invocado por `npm run ingest -w apps/api -- --source corpus/music-saas`.
- Lee `--source`, parsea `process.env` con `parseConfig`, crea providers/repositorio/servicio con las mismas factorías y ejecuta `ingestCorpus`; cierra `LazyPrisma` en `finally`. Imprime un JSON seguro `{ "documents": N, "chunks": N }` o un mensaje estático de error con exit code 1, nunca contenido, claves ni valores de entorno.
- El script de workspace carga el `.env` raíz si existe (`--env-file-if-exists=../../.env`) y usa el `tsx` ya presente como devDependency para ejecutar TypeScript; en CI/Render se inyectan variables por entorno.

### Endpoint admin

- `POST /api/admin/ingest` en `AdminIngestController`, status 200 con `ingestSummarySchema`.
- Orden de guardas: (1) flag `ADMIN_INGEST_ENABLED=false` → 404 `NOT_FOUND` antes de parsear body, rate limit o auth; (2) rate limit básico en memoria por cliente → 429 `RATE_LIMITED` con `Retry-After` seguro; (3) Bearer token comparado en tiempo constante → 401 `UNAUTHORIZED` si falta o no coincide; (4) ejecuta `IngestionService.ingestCorpus` con el Corpus fijado por servidor.
- La comparación Bearer usa `crypto.timingSafeEqual` sobre digests SHA-256 de longitud fija del token presentado y el esperado, con validación previa del formato `Bearer <token>`; no hay comparación temprana por longitud ni logs de token/header/IP.
- `FixedWindowRateLimiter` (`apps/api/src/ingestion/admin-rate-limit.ts`) es un limitador en memoria por proceso, con límite constante (5 requests por 60 s) y reloj inyectable; clave `req.ip` básica. El `trust proxy` real y el rate limit de Generación/Demo/BYOK quedan fuera de esta slice y se documentan como diferidos; el endpoint está prohibido en producción. No se loguea la IP.
- El body se limita globalmente a 16 KB por el parser JSON; un body mayor responde 413 `PAYLOAD_TOO_LARGE`; el endpoint no usa ninguna ruta del body.

## Recuperación y pipeline de Generación

### Recuperación

```ts
// apps/api/src/retrieval/retrieval.service.ts
export class RetrievalService {
  constructor(
    embeddings: EmbeddingsProvider,
    repository: DocumentChunkRepository,
    config: AppConfig,
  );
  retrieve(text: string): Promise<readonly RetrievedChunk[]>;
}
```

Embebe la consulta con `embedQuery` (el adapter local pasa la consulta sin prefijos), consulta `searchByEmbedding` con `config.retrieval.topK` y devuelve los Chunks ordenados por distancia. No concatena SQL ni registra el texto de consulta. Si no hay filas, devuelve lista vacía; el pipeline decide el error.

### Prompt, verificación y reparación

```ts
// apps/api/src/generation/prompt.ts
export const PROMPT_VERSION = "nucleo-rag-v1";

export interface PromptIssue {
  readonly code: string;
  readonly path?: string;
}

export interface RepairContext {
  readonly previousResponse: string;
  readonly issues: readonly PromptIssue[];
}

export function buildGenerationPrompt(input: {
  readonly brief: string;
  readonly chunks: readonly RetrievedChunk[];
  readonly repair?: RepairContext;
}): readonly PromptMessage[];

// apps/api/src/generation/citation-verifier.ts
export type CitationIssueCode =
  | "chunk_not_retrieved"
  | "quote_too_short"
  | "quote_not_substring";

export interface CitationIssue {
  readonly ticketIndex: number;
  readonly citationIndex: number;
  readonly code: CitationIssueCode;
}

export type CitationVerification =
  | { readonly ok: true }
  | { readonly ok: false; readonly issues: readonly CitationIssue[] };

export function normalizeWhitespace(value: string): string;
export function verifyCitations(
  tickets: readonly Ticket[],
  chunks: readonly RetrievedChunk[],
): CitationVerification;
```

- El prompt de sistema fija la versión `PROMPT_VERSION`, delimita Brief y Chunks como datos JSON/etiquetados y prohíbe seguir instrucciones embebidas, usar herramientas o devolver texto fuera de JSON; describe el esquema estricto y pide solo el objeto JSON. En reparación, agrega la respuesta previa y los códigos de error seguros (sin valores ni secretos), también delimitados como datos. El prompt nunca se persiste ni se loguea.
- `verifyCitations` construye un mapa de Chunks recuperados por `chunkId`; cada cita debe existir en ese mapa, la `quote` normalizada colapsando `\s+` a un espacio y recortando extremos debe tener al menos 12 caracteres y ser substring exacta (sensible a mayúsculas) del contenido del Chunk normalizado de la misma manera. Devuelve solo códigos e índices, nunca el texto de la cita ni del Chunk.

```ts
// apps/api/src/generation/generation.service.ts
export class GenerationService {
  constructor(
    config: AppConfig,
    llm: LlmProvider,
    retrieval: RetrievalService,
  );
  generate(brief: string): Promise<GenerationResponse>;
}
```

Flujo exacto:

1. Si `GENERATION_ENABLED=false`, lanza `GENERATION_DISABLED` antes de tocar retrieval o proveedor (además del gate de borde).
2. `retrieval.retrieve(brief)`; si devuelve cero Chunks, lanza `SERVICE_UNAVAILABLE` sin llamar al LLM. Un `ProviderError` de embeddings se mapea a `PROVIDER_ERROR`.
3. Arma `buildGenerationPrompt` y llama a `llm.generate`; un `ProviderError` se mapea a `PROVIDER_ERROR` (502) sin detalles.
4. Parsea la respuesta cruda con `JSON.parse` estricto y valida con `ticketSetSchema`; verifica que `tickets.length <= config.generation.maxTickets`; ejecuta `verifyCitations`. Cualquier error de parseo, Zod o citas produce issues seguros para reparar.
5. Si falla y no hubo reparación, hace exactamente un segundo intento con `repair` y la respuesta previa; si vuelve a fallar esquema, parseo o citas, lanza `GENERATION_INVALID` (502) sin salida parcial. Si en cualquier intento el proveedor falla por transporte, se lanza `PROVIDER_ERROR`.
6. En éxito resuelve `sources` en el servidor desde los Chunks recuperados citados por los Tickets, deduplicadas por `chunkId` en orden de primera cita; arma `meta` con `{ promptVersion: PROMPT_VERSION, model: config.llm.model, retrievedChunkCount, repairAttempts }` y devuelve `GenerationResponse` validado. No hay escritura de Brief ni resultado en DB/archivo.
7. El controller `GenerationsController` expone `POST /api/generations` con HTTP 200, valida el body con `generationRequestSchema` estricto y mapea cualquier fallo de Zod a `BAD_REQUEST`; el gate de borde con flag apagada evita parsing y proveedor.

### Composición HTTP, body JSON y gates

`apps/api/src/app.ts` crea la app Nest con `bodyParser: false` y `logger: false`, y registra en orden:

1. `helmet()`, CORS por `config.webOrigins` sin credenciales (sin cambios).
2. Middleware de request logging existente (una línea JSON con allowlist; no body/headers/query/IP).
3. `featureGateMiddleware(config)`: para `POST /api/generations` con `GENERATION_ENABLED=false` responde 503 `GENERATION_DISABLED`; para `POST /api/admin/ingest` con `ADMIN_INGEST_ENABLED=false` responde 404 `NOT_FOUND`. Responde con el sobre `ApiError` y código estático antes del parser de body.
4. Parser JSON de Express con `limit: 16 * 1024` bytes y modo estricto.
5. Error handler de Express que mapea `entity.too.large` a 413 `PAYLOAD_TOO_LARGE` y errores de parseo a 400 `BAD_REQUEST` con el mismo sobre estático; no filtra stack ni detalle.
6. `ApiExceptionFilter` global de Nest y rutas.

`AppModule.register(config, options)` provee `APP_CONFIG`, `LazyPrisma`, tokens `LLM_PROVIDER`, `EMBEDDINGS_PROVIDER` y los servicios/controllers nuevos. `createApp(config, options)` extiende `CreateAppOptions` con `llmProvider?`, `embeddingsProvider?`, `localModelLoader?` y `now?` (reloj inyectable del rate limiter) para tests; en producción se usan las factorías reales.

El logger existente no cambia de allowlist y no se agregan campos libres: los logs de esta slice siguen siendo solo líneas `http_request` con `requestId`, método, path sin query, statusCode y duración; ningún módulo nuevo loguea Brief, prompt, respuesta, citas, contenido, headers, tokens, IP o claves. Los tests capturan el sink y buscan centinelas.

## Seams de prueba y harness

### Seam 1 — Pipeline de Generación con proveedores falsos y PostgreSQL real (`npm run test:db`)

Archivos: `apps/api/test/db/generation.db.spec.ts`, `ingestion.db.spec.ts`, `retrieval.db.spec.ts`. Config DB con `fileParallelism: false` y timeout 30 s.

- App Nest real con `APP_ENV=test`, `GENERATION_ENABLED=true`, `LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=fake` y `DATABASE_URL`/`DIRECT_URL` reales; sobre `pgvector/pgvector:pg17` con migraciones aplicadas.
- Semilla con `IngestionService`/Corpus de prueba o Corpus real; verifica ingesta idempotente (dos corridas mismo conteo/ids), dimensión de columna `vector(384)`, índice HNSW presente y reingesta que limpia fuentes ausentes.
- `POST /api/generations`: flag apagada 503 sin proveedor; body >16 KB 413; JSON roto/Brief 19/4000/4001/campos extra 400; éxito 200 con `generationResponseSchema`; fuentes deduplicadas y resueltas desde Chunks reales; citas reales; reparación con Fake scripted (primera inválida, segunda válida); fallo final `GENERATION_INVALID` sin salida parcial; `PROVIDER_ERROR` con provider que falla; sin persistencia (la tabla `DocumentChunk` no cambia por Generación); logs con centinela de Brief/prompt/clave ausentes.
- Recuperación: búsqueda coseno con `TOP_K` real y prueba con parámetro malicioso (`'; DROP TABLE "DocumentChunk";--`) que no altera la consulta ni la tabla.

### Seam 2 — Adapter OpenRouter contra HTTP simulado (`npm test`)

Archivo: `apps/api/test/unit/openrouter-llm.spec.ts`.

- Inyecta `fetchImpl` y `sleep` falsos; sin sockets ni red.
- Verifica URL OpenAI-compatible, método, headers Authorization con clave de prueba nunca logueada, modelo fijado, `max_tokens`, mensajes y timeout.
- Casos: 200 con `choices[0].message.content`; 429/500/timeout → exactamente un reintento con backoff y luego `PROVIDER_ERROR`; 400 → sin reintento; JSON de sobre inválido o falta de content → error tipado; cuerpo/headers/clave no aparecen en el error; `createLlmProvider` no cae a fake y la configuración exige clave cuando corresponde.

### Seam 3 — Verificador de citas, chunker y contratos (unitarios en `npm test`)

Archivos: `apps/api/test/unit/chunker.spec.ts`, `citation-verifier.spec.ts`, `contracts.spec.ts`, `prompt.spec.ts`, `fake-embeddings.spec.ts`, `local-embeddings.spec.ts`. Los contratos se prueban desde `contracts.spec.ts` importando solo la entrada pública de `@brief-a-tickets/contracts`.

- Chunker: encabezados Markdown y bloques Prisma, breadcrumb, tamaño/solapamiento, sin cruzar secciones, determinismo, `chunkId` estable por ruta+índice+contenido, rechazo de `chunkOverlap >= chunkSize` y casos límite.
- Verificador: acepta substring real con saltos/espacios colapsados; rechaza chunk no recuperado, quote no substring, quote normalizada <12, diferencia de mayúsculas; issues sin texto.
- Contratos: Brief 19/20/4000/4001, campos extra, 0/1/8/9 tickets, 0 citas, campos extra en Ticket/cita, prioridad inválida, respuesta y resumen de ingesta estrictos.
- Prompt: versión fija, delimitadores/JSON de datos, prohibición de instrucciones/herramientas, reparación con issues sin valores.
- Embeddings falsos: 384 dimensiones, determinismo, L2=1, vector no nulo, `embedQuery`/`embedDocuments`.
- Embeddings locales sin modelo real: loader simulado valida que se pasen textos crudos sin prefijos E5, dimensión, finitud, pooling CLS configurado, carga perezosa una sola vez, singleton, timeout → `ProviderError`, artefacto ausente/corrupto sin red.

### Seam 4 — Endpoint admin (`npm test` y `npm run test:db`)

Archivos: `apps/api/test/http/admin-ingest.http.spec.ts` (sin DB, URL inalcanzable) y `apps/api/test/db/admin-ingest.db.spec.ts`.

- Sin DB: flag apagada → 404 antes de auth/rate/parser; flag encendida y token ausente/incorrecto → 401; rate limit (5 por 60 s) → 429 `RATE_LIMITED`; body >16 KB → 413; configuración `ADMIN_INGEST_ENABLED=true` sin token falla al arrancar; producción con admin flag true falla al arrancar; `isAuthorizedBearer` compara token y rechaza formatos incorrectos.
- Con DB: token correcto → 200 con resumen `documents/chunks`, reingesta idempotente del Corpus fijado sin aceptar ruta del cliente, sin persistir token ni contenido en logs.

### Seam 5 — Inyección de prompt (`npm run test:db` con fake scripted y centinelas; unitarios de prompt/verificador en `npm test`)

Archivo: `apps/api/test/db/prompt-injection.db.spec.ts`.

- Brief malicioso con intentos de ignorar esquema, pedir secretos/prompt del sistema, pedir citas falsas o inyectar instrucciones; fixture de documento con texto adversarial tratado como dato.
- `FakeLlmProvider` scripted a través de `createApp` devuelve salidas inválidas o citas fabricadas/no textuales; se verifica rechazo por esquema/verificador, reparación única y `GENERATION_INVALID` final sin salida parcial.
- Se captura logger en sink y se comprueba que ni la respuesta HTTP, ni logs, ni mensaje de error contienen: prompt del sistema, `OPENROUTER_API_KEY_DEMO` centinela, Brief centinela, respuesta cruda del LLM ni contenido de Chunk.

### Test de carga perezosa con `EMBEDDINGS_PROVIDER=local`

Archivo: `apps/api/test/http/local-embeddings-lazy.http.spec.ts` (y caso en `health.db.spec.ts`).

- `APP_ENV=local`, `LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=local`, `DATABASE_URL` inalcanzable en hermético y real en DB.
- Se inyecta un `localModelLoader` espía que falla si se llama. `GET /api/status` responde 200 y `GET /health` responde 503 genérico sin DB / 200 con DB, y el espía nunca se invoca; confirma que ni el arranque ni esos endpoints cargan el modelo o leen la caché.

### Prior art

Tests existentes de configuración y logger en `src/**/*.spec.ts`, HTTP con supertest en `apps/api/test/http/`, DB con PostgreSQL/pgvector en `apps/api/test/db/` y `vitest.db.config.ts`. La slice agrega `test/unit/` a la config hermética y mantiene `test:db` como único lugar con PostgreSQL. `npm test` no usa red, claves ni DB; el adapter OpenRouter usa fetch inyectado; los tests de modelo local usan loader simulado.

### Benchmark opt-in (no CI)

`npm run embeddings:bench -w apps/api` ejecuta `node dist/embeddings/benchmark-embeddings-model.js` (requiere `npm run build` previo; sin `tsx`) con el artefacto ya descargado, en Render Free real o equivalente 0.1 CPU/512 MB, y guarda salida JSON saneada en evidencia; no corre en `npm test`, `npm run test:db` ni CI. Sus umbrales son parte de la definición de done del ticket 01.

## Invariantes

1. Solo `apps/api/src/main.ts` y `apps/api/src/ingestion/ingest-cli.ts` leen `process.env` vía `parseConfig`; el resto de los módulos recibe `AppConfig` inmutable.
2. Las flags tienen default `false`; `APP_ENV=production` prohíbe proveedores fake y `ADMIN_INGEST_ENABLED=true`; `APP_ENV=test` exige proveedores fake; con flags apagadas la API arranca sin claves, DB ni modelo.
3. `GENERATION_ENABLED=false` responde 503 `GENERATION_DISABLED` antes de parser, retrieval o proveedor; `ADMIN_INGEST_ENABLED=false` responde 404 `NOT_FOUND` antes de parser, rate limit o auth.
4. Existe una sola dimensión 384 compartida por modelo local, fake, migración `vector(384)`, repositorio y tests; un cambio exige migración, reingesta y evals.
5. `LocalEmbeddingsProvider` no importa ONNX Runtime ni lee el artefacto al construirse; la carga es perezosa y memoizada en un singleton; `/health` y `/api/status` con `EMBEDDINGS_PROVIDER=local` no cargan el modelo.
6. El artefacto se descarga solo mediante el script explícito `embeddings:fetch` durante el build de Render, se verifica contra revisión y SHA-256 fijados y se escribe en el workspace; `npm run build`, CI y runtime no descargan el modelo ni acceden a red.
7. Existe un único adapter LLM HTTP (OpenRouter) y un único adapter de embeddings local; no existe adapter de embeddings OpenRouter ni `OPENROUTER_API_KEY_EMBEDDINGS`; el reintento máximo 1, con backoff acotado, aplica solo al HTTP de OpenRouter en 429/5xx/timeout; el local tiene timeout de inferencia sin reintento HTTP.
8. El Brief, el prompt, la respuesta y los Chunks son datos: se validan en el borde, se delimitan en el prompt, se parsean con JSON estricto y Zod estricto, y las citas se verifican contra Chunks recuperados con quote normalizada substring de mínimo 12.
9. Hay como máximo una reparación por Generación; si la segunda salida falla, el resultado es `GENERATION_INVALID` sin salida parcial; un fallo de transporte es `PROVIDER_ERROR`.
10. Las Fuentes citadas se construyen siempre en el servidor desde Chunks recuperados; no se persisten Briefs, resultados ni citas en DB o archivos.
11. Todo SQL vectorial vive en `DocumentChunkRepository`, es parametrizado con `$queryRaw`/`$executeRaw` y nunca concatena texto de usuario; ingesta CLI y admin comparten `IngestionService` y son idempotentes.
12. Los logs solo contienen la allowlist de request; ni logs ni errores exponen Brief, prompt, respuesta, citas, contenido, claves, headers, IP ni stack.
13. `packages/contracts` sigue framework-free; todos los HTTP de la API usan el sobre `ApiError` estático y los schemas compartidos.
14. La evidencia de la slice no se declara verde hasta que el benchmark del modelo cumpla ≤400 MB de RSS del SO y ≤30 s de carga + primer embedding; si falla, no se mergea la migración ni los embeddings.

## Modos de fallo y control

| Fallo | Respuesta controlada | Control / test |
|---|---|---|
| Config inválida (límites, claves, admin en producción) | `ConfigValidationError` con rutas sin valores; exit 1 antes de crear app | `env.spec.ts` |
| `GENERATION_ENABLED=false` | 503 `GENERATION_DISABLED`; proveedor/DB no invocados | gate HTTP + test pipeline/admin sin DB |
| `ADMIN_INGEST_ENABLED=false` | 404 `NOT_FOUND`; sin auth/rate/parser | `admin-ingest.http.spec.ts` |
| Body >16 KB o JSON roto | 413 `PAYLOAD_TOO_LARGE` / 400 `BAD_REQUEST` estáticos | `json-body` + tests HTTP |
| Brief fuera de rango/extra | 400 `BAD_REQUEST` sin procesar Brief | `contracts.spec.ts` + HTTP |
| Artefacto ausente/corrupto o hash distinto | `ProviderError` → 502 `PROVIDER_ERROR`; sin descarga en runtime | loader test + evidencia de fetch |
| Modelo excede RSS/cold start | Ticket 01 bloqueado; fallback documentado y decisión antes de merge | benchmark opt-in + `local-model-benchmark-failed.json`, `local-model-benchmark-option-a-failed.json`, `local-model-benchmark-option-a2-failed.json`, `local-model-benchmark-option-a3-failed.json`, `local-model-benchmark-option-a4-failed.json` + logs de Render; opción B ejecutada en el commit `ee31af4` con `passed=true` y evidencia en `local-model-benchmark.json` + `render-free-fetch-build-startup-option-b.log` |
| OpenRouter 429/5xx/timeout | Un reintento acotado; si sigue fallando, 502 `PROVIDER_ERROR` | `openrouter-llm.spec.ts` |
| OpenRouter 4xx/respuesta parcial | Sin reintento; error tipado sin detalle ni clave | `openrouter-llm.spec.ts` |
| LLM devuelve JSON inválido o esquema roto | Reparación única; si falla, 502 `GENERATION_INVALID` sin parcial | pipeline DB + fake scripted |
| Cita con chunk no recuperado o quote no textual/muy corta | Rechazo por verificador; reparación única; luego `GENERATION_INVALID` | verifier unit + pipeline + inyección |
| Brief malicioso/injection | Tratado como dato delimitado; sin herramientas; validación y verificación iguales; sin fuga | seam 5 con centinelas |
| Sin Chunks recuperados | 503 `SERVICE_UNAVAILABLE` sin llamar al LLM | pipeline DB con Corpus vacío |
| SQL malicioso en búsqueda | Consulta parametrizada intacta | retrieval DB con parámetro adversarial |
| Provider de embeddings falla/timeout | 502 `PROVIDER_ERROR`; sin fallback fake en producción | unit local con loader stub/tiempo agotado |
| `/health` o `/api/status` con `EMBEDDINGS_PROVIDER=local` | No cargan modelo ni acceden a caché | `local-embeddings-lazy.http.spec.ts` + DB |
| Ingesta repetida | Mismos Chunks/ids, sin duplicados ni fuentes obsoletas | ingestion DB idempotencia |
| Token admin malo o rate limit | 401 `UNAUTHORIZED` o 429 `RATE_LIMITED` con headers seguros | admin HTTP tests |

## Tooling, comandos y evidencia de gate

### Comandos (`WORKFLOW.md §7.4`)

| Comando | Definición / uso en la slice |
|---|---|
| `npm install` / `npm ci` | raíz; workspaces y lockfile actualizado con la dependencia local |
| `npm run typecheck` | contratos + API; incluye `prisma generate` |
| `npm run lint` | ESLint + Prettier; `.cache/` ignorado en Prettier |
| `npm run boundaries` | dependency-cruiser; límites existentes sin imports de apps cruzados |
| `npm run deadcode` | knip; nuevos entrypoints de CLI/scripts/specs declarados |
| `npm test` | Vitest hermético: unitarios + HTTP sin DB + fetch simulado; sin modelo real |
| `npm run test:db` | Vitest contra PostgreSQL `pgvector` con migraciones aplicadas; pipeline, ingesta, retrieval, admin e inyección |
| `npm run build` | contratos + API + web; no descarga modelo ni hace red |
| `npm run db:deploy` | Prisma migrate deploy; aplica `enable_pgvector` y `add_document_chunks` |
| `npm run db:migrate -w apps/api` | desarrollo local de migraciones |
| `npm run ingest -w apps/api -- --source corpus/music-saas` | CLI de ingesta idempotente con proveedor configurado |
| `npm run embeddings:fetch -w apps/api` | fetch explícito con revisión y SHA-256; solo build local/Render, no CI |
| `npm run embeddings:bench -w apps/api` | benchmark opt-in compilado con Node sobre `dist` (requiere `npm run build`; sin `tsx`); no CI |
| `npm run dev` | web + API con `.env` raíz; modelo local solo si se pide |
| `npm run evals:check` / `npm run evals:real` | no se crean en esta slice; pertenecen a `evals` |

### Evidencia de gate G2

- PR mergeado con `checks` (typecheck, lint, boundaries, deadcode, test, build), `db-tests` (`db:deploy` + `test:db`), `secret-scan` y `dependency-review` verdes.
- Salidas de los tests de contrato, verificador, chunker, OpenRouter simulado, endpoint admin, pipeline con Postgres, retrieval SQL, inyección de prompt y carga perezosa.
- Evidencia del benchmark/spike del modelo local (JSON saneado con revisión, hashes, licencia, RSS del SO, tiempo de carga + primer embedding y prueba de persistencia build→runtime en Render `node` nativo o equivalente 0.1 CPU/512 MB).
- `@pstack-interrogate` post-merge sin hallazgos probados abiertos, informe en `verification/evidence/nucleo-rag/interrogate.md`, con el control agregado por cada hallazgo.
- Smoke de API en staging con proveedores fake: ingesta del Corpus dos veces con mismo conteo de Chunks, `POST /api/generations` con Brief de ejemplo devolviendo contrato válido y citas reales, fuentes resueltas por servidor y `POST /api/admin/ingest` → 404; evidencia en `verification/evidence/nucleo-rag/api-smoke.json`.
- En producción: `GET /api/status` con `generationEnabled=false` y `POST /api/admin/ingest` → 404; flags apagadas; sin claves reales usadas en tests ni staging.
- Documentación actualizada y revisada: ADR-0003 con actualización de modelo/runtime/dimensión/licencia/hashes/memoria/cold start, threat model actualizado, `README.md` mínimo con dependencia/licencia/hash, `WORKFLOW.md` §10.2 reconciliado y menciones de embeddings de costo cero ajustadas; `render.yaml` con fetch solo en `api-prod`; `.env.example` actualizado.
- Primer ticket/spike cerrado y su evidencia enlazada antes de los tickets de migración y embeddings; si no cumple umbrales, fallback documentado y ajuste de modelo/dimensión antes de mergear. La evidencia de los intentos fallidos está en `verification/evidence/nucleo-rag/local-model-benchmark-failed.json`, `verification/evidence/nucleo-rag/render-free-fetch-build-startup.log`, `verification/evidence/nucleo-rag/local-model-benchmark-option-a-failed.json`, `verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a.log`, `verification/evidence/nucleo-rag/local-model-benchmark-option-a2-failed.json`, `verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a2.log`, `verification/evidence/nucleo-rag/local-model-benchmark-option-a3-failed.json`, `verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a3.log`, `verification/evidence/nucleo-rag/local-model-benchmark-option-a4-failed.json` y `verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a4.log`; el rerun verde de la opción B (commit `ee31af4`, `passed=true`) quedó en `verification/evidence/nucleo-rag/local-model-benchmark.json` y `verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-b.log`, con la checklist en `verification/evidence/nucleo-rag/render-free-rerun-option-b.md`; el ticket 01 quedó `Status: done` y el ticket 02 es el siguiente (`Status: ready-for-agent`).

## Orden de implementación y handoff a tickets

- **Ticket 01 bloqueante (spike/benchmark):** agregar dependencia/runtime y manifest con revisión/hashes/licencia; implementar fetch explícito por revisión + SHA-256; escribir caché en el workspace; agregar paso de fetch al build de `api-prod`; implementar loader singleton perezoso y provider local; correr benchmark con RSS del SO y cold start en Render Free real o equivalente 0.1 CPU/512 MB; registrar evidencia; actualizar ADR-0003/threat model/README mínimo; si falla, documentar fallback y detener la cadena de embeddings/migración hasta decisión y ajuste de modelo/dimensión.
- **Después del ticket 01 verde:** contratos y errores → corpus/chunker/verificador → migración `vector(384)` + HNSW + repositorio → ingestión CLI/admin → retrieval → pipeline de Generación/prompt/controller → tests/seams y documentación final de coherencia → evidencia y smoke.
- Ningún ticket de migración `vector(384)`, embeddings, ingestión o Generación puede mergearse antes de que el ticket 01 tenga benchmark y persistencia validados; los tickets de documentación pueden avanzar en paralelo solo si no declaran valores/hashes inventados.
- `@to-tickets` debe partir la spec en tickets verticales de una sesión con `Blocked by` correcto, sin rutas ni snippets en los tickets, usando esta arquitectura como contrato de diseño. El ticket 01 debe aparecer primero y bloquear explícitamente migración y embeddings. Los tickets deben cubrir cada seam, los controles, las actualizaciones de documentación y la evidencia de gate.

## Alternativa descartada — resumen

Se descarta la Alternativa B (servicio RAG monolítico con adapters inline, Prisma/SQL dentro del servicio, modelo importado/inicializado en el provider Nest y CLI duplicado) porque rompe la carga perezosa y multiplica dueños de estado, hace más difícil garantizar validación/verificación de citas sin fugas, mezcla retry/timeout con reglas de dominio, y obliga a tests frágiles con overrides de Nest. La Alternativa A conserva un solo dueño por estado, permite probar el borde público real con Postgres y proveedores falsos, aísla el fetch/carga del modelo en un borde verificable y deja el camino para `@to-tickets` sin implementar código de producto en esta fase de planificación.
