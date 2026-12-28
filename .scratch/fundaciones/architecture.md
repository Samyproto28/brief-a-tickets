# Arquitectura — fundaciones

Slice: `fundaciones` · Tag de inicio: `fundaciones-start` · Estado: propuesta aprobada para implementación
Spec de referencia: `.scratch/fundaciones/spec.md`

No existen todavía `GLOSSARY.md` ni `docs/adr/`: se crean en esta slice. El vocabulario y las decisiones de referencia son los de la spec y `WORKFLOW.md`; los términos de dominio se usarán según el glosario inicial que se commitea en la slice.

## Alternativas de arquitectura

### Alternativa A — Límites puros y composición explícita (elegida)

- La configuración vive en un módulo puro (`apps/api/src/config/env.ts`) que recibe la fuente de entorno, valida con Zod una sola vez y devuelve un `AppConfig` inmutable. El único punto que lee `process.env` es `apps/api/src/main.ts`; el resto de la API depende del token `APP_CONFIG`.
- `apps/api/src/app.ts` expone `createApp(config, options?)` como composition root: crea la app Nest con logger propio, aplica `helmet`, CORS por allowlist, filtro global de errores y middleware de request logging. El módulo raíz recibe la configuración ya validada.
- Prisma se encapsula en un proveedor perezoso (`LazyPrisma`): el cliente se construye y consulta recién en el primer acceso, que en esta slice ocurre únicamente al atender `/health`. `/api/status` y el arranque no tocan la base.
- El logger es un módulo propio con una API pública tipada (`createJsonLogger`) y un sink inyectable. La allowlist se aplica en el logger, no en un `LoggerService` de Nest ni en strings libres.
- Los contratos públicos de salud, estado y errores viven en `packages/contracts`, sin dependencias de Nest, Next ni Prisma.
- Las pruebas usan el borde más alto: HTTP contra la app Nest con Postgres real para `/health` (job `db-tests`) y HTTP sin DB, config pura y logger por API pública para el resto (`npm test`).

### Alternativa B — Nest estándar con `@nestjs/config`, `PrismaService` eager y `LoggerService` (descartada)

- `ConfigModule.forRoot({ isGlobal: true, validate })` con Zod; cada feature inyecta `ConfigService` y lee secciones con `get(...)`. La configuración queda dispersa en los consumidores y el objeto validado no tiene un único tipo de dominio claro.
- `PrismaService extends PrismaClient implements OnModuleInit` con `onModuleInit() { await this.$connect(); }`, el patrón habitual de Nest. Conecta al arrancar y contradice el requisito de bootear y servir `/api/status` sin base de datos; habría que agregar una excepción o condicional para esquivar el lifecycle.
- El logger implementa `LoggerService` (`log(message, context)`) con mensajes y contextos string; la allowlist de campos queda dependiente de cómo cada llamador arme el string/objeto, y testearla exige espiar el logger de Nest o capturar stdout. El riesgo de filtrar un objeto completo en `context` es mayor.
- La app se construye con `Test.createTestingModule({ imports: [AppModule] })` y overrides globales; el borde HTTP queda acoplado al contenedor de Nest y a variables de entorno globales.

### Decisión y rationale

Se elige **A**. Cada pieza tiene un solo dueño: el entorno lo posee el módulo de configuración, la conexión a DB la posee `LazyPrisma`, el formato y la allowlist los posee el logger, y los contratos públicos los posee `packages/contracts`. `createApp` hace explícita la composición y permite bootear la app en tests HTTP sin DB. Evita la conexión eager de Prisma, hace testeable la allowlist por su API pública y mantiene los límites de import limpios. La alternativa B es más convencional en Nest, pero pelea contra dos requisitos explícitos de la spec (arranque sin DB y logger con allowlist verificable) y agrega una capa de configuración dispersa sin beneficio para este tamaño.

## Layout del monorepo

```text
.
├── package.json                       # workspaces, scripts canónicos raíz
├── package-lock.json
├── tsconfig.base.json
├── eslint.config.mjs
├── .prettierrc.json / .prettierignore
├── .dependency-cruiser.cjs
├── knip.json
├── docker-compose.yml                 # servicio db con pgvector/pgvector:pg17
├── .env.example                       # placeholders locales, sin secretos
├── render.yaml                        # api-prod (main) y api-staging (staging), plan Free
├── CONSTRAINTS.md
├── GLOSSARY.md
├── LICENSE                            # MIT
├── SECURITY.md                        # borrador
├── docs/
│   ├── adr/0001-monorepo-stack.md
│   ├── adr/0002-demo-key-y-byok.md
│   ├── adr/0003-openrouter-ia-y-secretos.md
│   ├── adr/0004-deploy-gratis.md
│   ├── adr/0005-repo-publico-y-licencia.md
│   └── security/threat-model.md       # v1
├── .github/
│   ├── workflows/ci.yml               # checks, db-tests, secret-scan, dependency-review
│   └── dependabot.yml                 # npm + github-actions, semanal, agrupado
├── packages/
│   └── contracts/                     # @brief-a-tickets/contracts
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── health.ts
│           ├── status.ts
│           └── errors.ts
├── apps/
│   ├── web/                           # @brief-a-tickets/web
│   │   ├── package.json
│   │   ├── next.config.ts
│   │   ├── postcss.config.mjs
│   │   ├── tsconfig.json
│   │   ├── vitest.config.ts
│   │   └── src/app/
│   │       ├── layout.tsx
│   │       ├── page.tsx               # portada mínima, estática y accesible
│   │       └── globals.css
│   └── api/                           # @brief-a-tickets/api
│       ├── package.json
│       ├── tsconfig.json
│       ├── tsconfig.build.json
│       ├── vitest.config.ts           # tests herméticos
│       ├── vitest.db.config.ts        # tests con Postgres real
│       ├── prisma/
│       │   ├── schema.prisma
│       │   └── migrations/
│       │       ├── migration_lock.toml
│       │       └── 20261228000000_enable_pgvector/migration.sql
│       ├── src/
│       │   ├── main.ts
│       │   ├── app.ts
│       │   ├── app.module.ts
│       │   ├── config/
│       │   │   ├── env.ts
│       │   │   ├── app-config.ts
│       │   │   ├── index.ts
│       │   │   └── env.spec.ts
│       │   ├── logging/
│       │   │   ├── logger.ts
│       │   │   ├── http-request-logger.middleware.ts
│       │   │   ├── index.ts
│       │   │   └── logger.spec.ts
│       │   ├── database/
│       │   │   ├── lazy-prisma.ts
│       │   │   └── index.ts
│       │   ├── health/
│       │   │   ├── health.controller.ts
│       │   │   └── health.service.ts
│       │   ├── status/
│       │   │   ├── status.controller.ts
│       │   │   └── status.service.ts
│       │   └── http/
│       │       ├── api-http.exception.ts
│       │       └── api-exception.filter.ts
│       └── test/
│           ├── http/status.http.spec.ts
│           └── db/health.db.spec.ts
```

`evals/` no se crea en esta slice. Las guías y prompts de trabajo no viven en el repo de producto.

## Contratos compartidos — `packages/contracts`

Paquete framework-free: solo depende de `zod`. Se compila a `dist/` con declaraciones; la API y la web lo consumen por su entrada pública, nunca por archivos internos.

- `packages/contracts/src/status.ts`
  - `statusResponseSchema`: objeto `.strict()` con exactamente `generationEnabled`, `demoKeyEnabled` y `byokEnabled`, todos booleanos.
  - `type StatusResponse = z.infer<typeof statusResponseSchema>`.
- `packages/contracts/src/health.ts`
  - `healthOkSchema`: objeto `.strict()` con `db: z.literal("ok")` y `pgvector: z.literal(true)`.
  - `type HealthOk = z.infer<typeof healthOkSchema>`.
  - El 503 usa el sobre de error común, no un contrato de diagnóstico.
- `packages/contracts/src/errors.ts`
  - `apiErrorCodeSchema = z.enum(["BAD_REQUEST", "NOT_FOUND", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"])`; los códigos nuevos los agregan las slices que introduzcan esos errores.
  - `apiErrorSchema`: objeto `.strict()` con forma `{ error: { code, message } }`; `message` es un texto estático corto y seguro, nunca un mensaje de excepción cruda.
  - `type ApiErrorCode`, `type ApiError`.
- `packages/contracts/src/index.ts` reexporta los tres módulos.

Invariantes del paquete: sin dependencias de apps, Nest, Next, Prisma o Node; sin estado; los esquemas son la única definición de las respuestas públicas de esta slice.

## Configuración y flags

### Rutas reales del módulo

- `apps/api/src/config/env.ts`: esquema Zod, tipos, `parseConfig` y `ConfigValidationError`. Único lugar que conoce los nombres de variables de entorno.
- `apps/api/src/config/app-config.ts`: token `APP_CONFIG` y `provideAppConfig(config)` para inyectar el objeto ya validado en Nest.
- `apps/api/src/config/index.ts`: superficie pública del módulo (`parseConfig`, `AppConfig`, `APP_CONFIG`, `provideAppConfig`, `ConfigValidationError`, tipos).
- `apps/api/src/config/env.spec.ts`: tests unitarios del borde de configuración.
- `.env.example` (raíz): plantilla local sin secretos, coherente con el esquema.

### Tipos y firmas

```ts
// apps/api/src/config/env.ts
export type EnvSource = Record<string, string | undefined>;
export type AppEnv = "local" | "test" | "staging" | "production";
export type LlmProvider = "fake" | "openrouter";
export type EmbeddingsProvider = "fake" | "local";

export interface FeatureFlags {
  readonly generationEnabled: boolean;
  readonly demoKeyEnabled: boolean;
  readonly byokEnabled: boolean;
  readonly adminIngestEnabled: boolean;
}

export interface AppConfig {
  readonly appEnv: AppEnv;
  readonly port: number;
  readonly flags: FeatureFlags;
  readonly llm: {
    readonly provider: LlmProvider;
    readonly model: string;
    readonly apiKeyDemo: string | undefined;
  };
  readonly embeddings: {
    readonly provider: EmbeddingsProvider;
  };
  readonly webOrigins: readonly string[];
  readonly database: {
    readonly url: string;
    readonly directUrl: string;
  };
}

export interface ConfigIssue {
  readonly path: string;
  readonly message: string;
}

export class ConfigValidationError extends Error {
  readonly issues: readonly ConfigIssue[];
}

export function parseConfig(source: EnvSource): AppConfig;
```

```ts
// apps/api/src/config/app-config.ts
export const APP_CONFIG: unique symbol;
export function provideAppConfig(config: AppConfig): Provider;
```

`provideAppConfig` congela el objeto y lo provee bajo `APP_CONFIG`. `main.ts` es el único que llama a `parseConfig(process.env)`; ningún otro módulo lee `process.env` en la API.

### Reglas de validación

| Variable | Default | Regla |
|---|---|---|
| `APP_ENV` | `local` | enum `local \| test \| staging \| production` |
| `PORT` | `3001` | entero 1–65535 |
| `GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED`, `ADMIN_INGEST_ENABLED` | `false` | booleano estricto `"true"`/`"false"`; ausente = default; otro valor falla |
| `LLM_PROVIDER` | `fake` | enum `fake \| openrouter`; `APP_ENV=production` prohíbe `fake`; `APP_ENV=test` exige `fake` |
| `EMBEDDINGS_PROVIDER` | `fake` | enum `fake \| local`; `APP_ENV=production` prohíbe `fake`; `APP_ENV=test` exige `fake`; no hay valor `openrouter` obligatorio ni lectura de `OPENROUTER_API_KEY_EMBEDDINGS` |
| `LLM_MODEL` | `google/gemma-4-26b-a4b-it:free` | string no vacío; el valor de dev queda pinneado en `.env.example` y ADR-0003 hasta `evals`/ADR-0006 |
| `OPENROUTER_API_KEY_DEMO` | ausente | string opcional; vacío equivale a ausente; nunca se exige con las flags apagadas |
| `WEB_ORIGIN` | — | requerido; uno o más orígenes separados por coma, `http`/`https`, sin comodines, path, query ni hash; se normaliza a `origin` sin barra final |
| `DATABASE_URL` | — | requerido; URL `postgresql://` o `postgres://` válida; valida sintaxis, no conectividad |
| `DIRECT_URL` | — | requerido; misma validación de sintaxis que `DATABASE_URL` |
| `OPENROUTER_API_KEY_EVALS` | — | no se lee en la API; es secreto del workflow manual de evals |
| `NEXT_PUBLIC_API_URL` | — | se documenta en `.env.example` para la web/Vercel; no se valida en el arranque de la API y la portada mínima no lo usa |

Reglas cruzadas:
- `APP_ENV=production` + cualquier proveedor `fake` (LLM o embeddings) es error de arranque. Como `EMBEDDINGS_PROVIDER` solo admite `fake | local`, producción usa `local` como valor no-fake previsto para embeddings de costo cero; su implementación concreta se valida en `nucleo-rag`.
- `APP_ENV=test` exige ambos proveedores `fake`; la suite hermética no puede pedir un proveedor real.
- `ConfigValidationError.issues` contiene solo `path` y un mensaje sin el valor recibido; nunca imprime ni devuelve claves, `DATABASE_URL` ni otros valores. `main.ts` captura el error, escribe las rutas inválidas en stderr y termina con código 1 antes de crear la app.
- El caso de falla de `/health` usa una URL sintácticamente válida pero inalcanzable (por ejemplo, loopback a un puerto sin listener), no un valor que rompa la validación de config.

`.env.example` contiene: `APP_ENV=local`, `PORT=3001`, `DATABASE_URL` y `DIRECT_URL` locales apuntando al compose, `WEB_ORIGIN=http://localhost:3000`, `NEXT_PUBLIC_API_URL=http://localhost:3001`, `LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=fake`, `LLM_MODEL=google/gemma-4-26b-a4b-it:free`, `OPENROUTER_API_KEY_DEMO=` vacío y las cuatro flags en `false`. No contiene `OPENROUTER_API_KEY_EMBEDDINGS`.

## Logger JSON con allowlist

### Rutas y API pública

- `apps/api/src/logging/logger.ts`: logger y allowlist.
- `apps/api/src/logging/http-request-logger.middleware.ts`: middleware de request que emite una línea por respuesta.
- `apps/api/src/logging/index.ts`: exports públicos.
- `apps/api/src/logging/logger.spec.ts`: tests por API pública con sink en memoria.

```ts
// apps/api/src/logging/logger.ts
export type LogLevel = "info" | "warn" | "error";
export type LogEventName = "http_request";
export interface LogSink { write(line: string): void; }

export interface HttpRequestLogFields {
  requestId?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
  code?: string;
}

export interface JsonLogger {
  info(event: LogEventName, fields?: HttpRequestLogFields): void;
  warn(event: LogEventName, fields?: HttpRequestLogFields): void;
  error(event: LogEventName, fields?: HttpRequestLogFields): void;
}

export function createJsonLogger(options?: {
  sink?: LogSink;
  now?: () => Date;
}): JsonLogger;
```

Campos permitidos en la línea JSON: `timestamp`, `level`, `event`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `code`. `timestamp` la genera el logger en ISO 8601; `level` y `event` los fija el método/constante, no el llamador; el resto se copia solo si es del tipo primitivo esperado. Cualquier campo extra que llegue en el objeto de entrada se ignora antes de serializar; no se serializan objetos anidados ni `Error`. El sink por defecto escribe en stdout; el formato es una línea JSON por evento (`JSON.stringify(...) + "\n"`, que escapa saltos de línea).

El middleware de request genera un `requestId` propio, mide duración, y al terminar la respuesta emite `http_request` con `method`, `path` sin query string, `statusCode` y `durationMs`. No registra headers, body, query, IP, usuario, mensajes de error ni stack. En Nest se configura `logger: false` para no superponer el logger por defecto.

Invariante: ningún logger acepta texto libre como campo. La prueba pública pasa un objeto con campos prohibidos y centinelas (`brief`, `prompt`, `response`, `headers`, `apiKey`, `databaseUrl`, `email`) y verifica que cada línea parsea como JSON, que sus claves son subconjunto de la allowlist y que ningún centinela aparece en la salida.

## Base de datos, Prisma perezoso y migración

### Rutas y tipos

- `apps/api/src/database/lazy-prisma.ts`: proveedor perezoso de Prisma.
- `apps/api/src/database/index.ts`: exports.
- `apps/api/prisma/schema.prisma`: datasource PostgreSQL con `url = env("DATABASE_URL")` y `directUrl = env("DIRECT_URL")`; generator de cliente; sin modelos de dominio todavía.
- `apps/api/prisma/migrations/20261228000000_enable_pgvector/migration.sql`: `CREATE EXTENSION IF NOT EXISTS vector;` como única sentencia de la migración inicial.
- `docker-compose.yml`: servicio `db` con `pgvector/pgvector:pg17`, credenciales locales, puerto 5432 y healthcheck; sin servicios de app.

```ts
// apps/api/src/database/lazy-prisma.ts
export class LazyPrisma implements OnModuleDestroy {
  constructor(@Inject(APP_CONFIG) config: AppConfig);
  getClient(): PrismaClient; // crea el cliente en el primer acceso
  async onModuleDestroy(): Promise<void>; // desconecta solo si el cliente fue creado
}
```

`LazyPrisma` no extiende `PrismaClient`, no crea el cliente en el constructor y no implementa `onModuleInit`. `getClient()` construye el cliente con `config.database.url` la primera vez que se llama; `onModuleDestroy` es no-op si nunca se creó. `/api/status` no inyecta ni llama a `LazyPrisma`; el arranque de la app puede completarse con una `DATABASE_URL` inalcanzable.

La migración se aplica con `npm run db:deploy` (Prisma migrate deploy en el workspace de API); en desarrollo local se usa `npm run db:migrate -w apps/api`. El compose y el servicio CI usan la misma imagen `pgvector/pgvector:pg17`; la extensión se crea en la migración, no en el health check ni en un seed.

## API HTTP: composición, errores, health y status

### Rutas y módulos

- `apps/api/src/main.ts`: lee y valida entorno, crea la app y escucha en `PORT`; no imprime valores de entorno.
- `apps/api/src/app.ts`: `createApp(config, options?)` y composición de `helmet`, CORS, filtro de errores y request logger.
- `apps/api/src/app.module.ts`: `AppModule.register(config)` con controllers y providers; provee `APP_CONFIG` y `LazyPrisma`.
- `apps/api/src/http/api-http.exception.ts`: excepción HTTP con código y mensaje seguros.
- `apps/api/src/http/api-exception.filter.ts`: filtro global que serializa todo error como `ApiError`.
- `apps/api/src/health/health.controller.ts` y `health.service.ts`.
- `apps/api/src/status/status.controller.ts` y `status.service.ts`.

### Firmas y composición

```ts
// apps/api/src/app.ts
export interface CreateAppOptions {
  logger?: JsonLogger;
}
export function createApp(config: AppConfig, options?: CreateAppOptions): Promise<INestApplication>;

// apps/api/src/health/health.service.ts
export class HealthService {
  constructor(private readonly database: LazyPrisma);
  check(): Promise<HealthOk>; // 200 ok; cualquier fallo se traduce a ApiHttpException 503 genérica
}

// apps/api/src/status/status.service.ts
export class StatusService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig);
  getStatus(): StatusResponse; // mapea solo las tres flags públicas
}
```

`createApp` crea un `JsonLogger` si no se inyecta uno, registra `AppModule.register(config)`, crea la app Nest con `logger: false`, aplica `helmet()`, configura CORS con `origin: [...config.webOrigins]` y `credentials: false`, instala el middleware de request logging y registra `ApiExceptionFilter` como filtro global. No hay prefijo global: el controlador de salud expone `GET /health` en la raíz y el de estado expone `GET /api/status`.

### Contrato de `/health`

- `GET /health` público, sin autenticación ni DB en el arranque de la app.
- Ejecuta `SELECT 1` y verifica la existencia de la extensión `vector` en `pg_extension` con una consulta constante y parametrizada (sin input de usuario).
- Si ambos chequeos pasan: HTTP 200, cuerpo `{ "db": "ok", "pgvector": true }` que cumple `healthOkSchema`.
- Si falla la conexión, `SELECT 1` o la extensión: HTTP 503 con el sobre `{ "error": { "code": "SERVICE_UNAVAILABLE", "message": "Service unavailable" } }` (`apiErrorSchema`). El `catch` de `HealthService` no propaga el error de Prisma al filtro ni al cuerpo; no hay stack, causa, connection string, detalle de Prisma ni nombre de tabla/extensión en la respuesta.
- El fallo de base no se loguea con su mensaje crudo: el middleware solo registra método, path, status y duración.

### Contrato de `/api/status`

- `GET /api/status` público, sin DB y sin provider keys; el servicio solo lee `config.flags`.
- Devuelve exactamente `{ generationEnabled, demoKeyEnabled, byokEnabled }` con booleanos; nunca incluye `ADMIN_INGEST_ENABLED` ni `APP_ENV`, `LLM_PROVIDER`, orígenes o URLs.
- Si la base está apagada o la `DATABASE_URL` es inalcanzable, la app bootea y `/api/status` responde 200; `LazyPrisma` no se toca en este camino.

### Modelo de errores HTTP seguro

`ApiError` es el único formato de error de la API: `{ error: { code, message } }`, estricto. `ApiExceptionFilter` captura toda excepción y decide:

- `ApiHttpException` propia: usa su status, código y mensaje estáticos permitidos.
- `HttpException` de Nest/Express: ignora `exception.message` y mapea el status a un código estático permitido (`400 -> BAD_REQUEST`, `404 -> NOT_FOUND`, `503 -> SERVICE_UNAVAILABLE`); cualquier otro estado no controlado se convierte en `INTERNAL_ERROR` 500.
- Cualquier otro error (incluidos errores de Prisma): HTTP 500 `{ "error": { "code": "INTERNAL_ERROR", "message": "Internal server error" } }`; nunca se serializa stack, cause, detalles de Prisma, connection string ni ruta de archivo.

`helmet` se aplica con su configuración segura por defecto; CORS solo autoriza los orígenes exactos de `config.webOrigins`, sin comodines y sin credenciales. Los orígenes no autorizados no reciben `Access-Control-Allow-Origin`.

## Seams de prueba y harness

### Seam 1 — Salud API/DB en `db-tests` (Postgres real con pgvector)

- Archivo: `apps/api/test/db/health.db.spec.ts`, ejecutado por `apps/api/vitest.db.config.ts`.
- El job `db-tests` levanta `pgvector/pgvector:pg17`, define `DATABASE_URL`/`DIRECT_URL` hacia ese servicio, ejecuta `npm run db:deploy` y luego `npm run test:db`.
- Test de éxito: crea la app con la config real, hace HTTP `GET /health`, verifica 200 y valida el cuerpo con `healthOkSchema`; presupone la migración aplicada.
- Test de falla: crea una app con una `DATABASE_URL` sintácticamente válida pero inalcanzable (loopback a puerto cerrado), hace HTTP `GET /health`, verifica 503, valida con `apiErrorSchema` y comprueba ausencia de strings internos (`stack`, `Prisma`, `postgresql://`, `DATABASE_URL`, credenciales). No ejecuta `DROP EXTENSION` ni toca la extensión de la base compartida.
- Único seam que toca PostgreSQL y único lugar donde se ejercita Prisma real en esta slice.

### Seam 2 — Config, flags, logger y HTTP sin DB (`npm test`)

- Archivos:
  - `apps/api/src/config/env.spec.ts`
  - `apps/api/src/logging/logger.spec.ts`
  - `apps/api/test/http/status.http.spec.ts`
- `apps/api/vitest.config.ts` incluye `src/**/*.spec.ts` y `test/http/**/*.spec.ts`; no usa base de datos ni red.
- Config (Zod): defaults de las cuatro flags en false; entorno inválido falla con `ConfigValidationError` sin exponer valores; `APP_ENV=production` + `fake` falla; `APP_ENV=test` exige `fake`; arranque sin claves con flags apagadas; `EMBEDDINGS_PROVIDER=local` se acepta en producción con flags apagadas; no se exige `OPENROUTER_API_KEY_EMBEDDINGS` ni `EMBEDDINGS_PROVIDER=openrouter`; `WEB_ORIGIN` inválido o con comodín falla.
- Logger: se instancia `createJsonLogger({ sink, now })` por su API pública; se llama con un objeto que además contiene campos prohibidos y valores centinela; se parsea cada línea y se afirma que las claves son subconjunto de la allowlist y que ningún centinela aparece.
- Superficie HTTP sin DB: se crea la app con config de test y una `DATABASE_URL` inalcanzable; `GET /api/status` responde 200 con exactamente las tres flags (default false) y valida `statusResponseSchema`; headers de `helmet` presentes; CORS permite el origen de `WEB_ORIGIN` y no autoriza otro; la app no consulta Prisma ni falla por DB.
- Las pruebas de contratos se ejercitan a través de estas respuestas HTTP; no se agrega un seam aparte para `packages/contracts`.

No se agrega seam de navegador/E2E: la portada se valida con `npm run build` y con el smoke HTTP/captura de staging y producción. La evidencia de gate (CI, `gh api`, settings, `curl`, log JSON de `/health` en staging y capturas web) queda fuera de los seams, según la spec.

## Límites de import, tooling y scripts

### Reglas de límites (`.dependency-cruiser.cjs`)

- `packages/contracts` solo puede importar `zod`; prohibido importar desde `apps/*`, Nest, Next, Prisma o Node.
- `apps/api` puede importar `packages/contracts` por su entrada pública y sus propios módulos; prohibido importar `apps/web`.
- `apps/web` puede importar `packages/contracts` cuando lo necesite y sus propios módulos; prohibido importar `apps/api`.
- Prohibidos los ciclos y los imports desde `dist/` o `node_modules` internos.
- `apps/api/src/config/env.ts` no importa Nest ni Prisma; la configuración es un borde puro.

### Tooling base

- `tsconfig.base.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`; cada workspace extiende la base.
- `eslint.config.mjs`: ESLint 9 flat config para TypeScript/React/Next; `npm run lint` incluye Prettier (`prettier --check`). Sin supresiones nuevas sin aprobación del dueño.
- `knip.json`: detecta archivos, exports y dependencias sin uso; `npm run deadcode` falla si hay hallazgos.
- `packages/contracts` se compila a `dist/` con `.d.ts`; los scripts raíz construyen contratos antes de typecheck/test/build de API y web para que las declaraciones estén disponibles. `prisma generate` se ejecuta como paso previo al typecheck/build de API.
- El script `dev` raíz usa `concurrently` para web + API y carga el `.env` de la raíz; CI/Render inyectan variables de entorno directamente. Los scripts locales que necesitan `.env` (`dev`, `test:db`, migraciones) lo cargan desde la raíz; nunca se versiona.

### Scripts canónicos (`WORKFLOW.md §7.4`)

| Comando | Definición | Comportamiento |
|---|---|---|
| `npm install` / `npm ci` | raíz | workspaces con lockfile; `ci` instala exacto |
| `npm run typecheck` | raíz + workspaces | `prisma generate` si falta, build de contratos y `tsc --noEmit` por workspace |
| `npm run lint` | raíz | ESLint 9 + Prettier `format:check` sobre todo el repo |
| `npm run boundaries` | raíz | `depcruise` con `.dependency-cruiser.cjs` sobre `apps` y `packages` |
| `npm run deadcode` | raíz | `knip` con `knip.json` |
| `npm test` | raíz + workspaces | Vitest hermético; API incluye config, logger y HTTP sin DB; sin red/claves/DB |
| `npm run test:db` | raíz + workspace API | Vitest con `vitest.db.config.ts` contra Postgres + pgvector; requiere migración aplicada |
| `npm run build` | raíz + workspaces | contratos → API (`tsc`/`nest build` a `dist`) → web (`next build`) |
| `npm run db:deploy` | raíz + workspace API | `prisma migrate deploy` en `apps/api` |
| `npm run db:migrate -w apps/api` | workspace API | `prisma migrate dev` en `apps/api` |
| `npm run dev` | raíz | `concurrently` web + API con `.env` raíz |
| `start` (workspace API) | `apps/api/package.json` | `node dist/main.js` para Render |

Los comandos `ingest`, `evals:check` y `evals:real` no se crean ni se stubean en esta slice.

## Plan de controles

| Riesgo | Control de arquitectura | Archivos/config reales | Comando §7.4 / check | Evidencia |
|---|---|---|---|---|
| Calidad base rota (tipos, lint, imports, dead code, build) | TS estricto, ESLint/Prettier, dependency-cruiser, knip, build ordenado | `tsconfig.base.json`, `eslint.config.mjs`, `.dependency-cruiser.cjs`, `knip.json`, `package.json` | `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode`, `npm test`, `npm run build` (job `checks`) | Check `checks` verde en el PR |
| Config/flags inseguras | Zod en el borde, defaults false, producción sin fake, test con fake, arranque sin claves, sin `OPENROUTER_API_KEY_EMBEDDINGS` | `apps/api/src/config/env.ts`, `apps/api/src/config/app-config.ts`, `.env.example` | `npm test` (unitarios) + smoke `/api/status` | `npm test` verde; `GET /api/status` con tres flags false en staging/prod |
| Fuga por logs | Logger JSON con allowlist y middleware sin headers/body/query/IP/mensajes de error | `apps/api/src/logging/logger.ts`, `apps/api/src/logging/http-request-logger.middleware.ts` | `npm test` (API pública) + log JSON en staging | `npm test` verde; log JSON de `/health` en staging |
| Migración/DB/pgvector | Migración con `CREATE EXTENSION IF NOT EXISTS vector`, LazyPrisma, health con `SELECT 1` y chequeo de extensión, 503 genérica | `apps/api/prisma/migrations/20261228000000_enable_pgvector/migration.sql`, `apps/api/src/database/lazy-prisma.ts`, `apps/api/src/health/health.service.ts`, `apps/api/test/db/health.db.spec.ts` | `npm run db:deploy && npm run test:db` (job `db-tests`) | Check `db-tests` verde; `/health` 200 y 503 probados |
| Exposición HTTP/errores | `ApiError` estricto, filtro global seguro, helmet, CORS por `WEB_ORIGIN`, contratos estrictos | `packages/contracts/src/errors.ts`, `packages/contracts/src/status.ts`, `packages/contracts/src/health.ts`, `apps/api/src/http/api-exception.filter.ts`, `apps/api/src/app.ts` | `npm test` (HTTP sin DB) + smoke `curl` | Tests verdes; headers/CORS/status verificados; respuestas sin extras |
| Arranque sin DB | `LazyPrisma` sin conexión en constructor/onModuleInit; `/api/status` no toca Prisma | `apps/api/src/database/lazy-prisma.ts`, `apps/api/src/status/status.service.ts`, `apps/api/src/app.module.ts` | `npm test` (HTTP con URL inalcanzable) | `GET /api/status` 200 con DB apagada; test verde |
| Secretos y cadena de suministro | CI fork-safe, permisos base `contents: read` y `pull-requests: read` de solo lectura en `secret-scan`, sin secretos ni providers, gitleaks, dependency-review en PR, Dependabot agrupado, `.env*` ignorado | `.github/workflows/ci.yml`, `.github/dependabot.yml`, `.env.example` | Jobs `secret-scan`, `dependency-review`; branch protection en W2 | Checks verdes; `gh api` de branch protection y capturas de settings de seguridad |
| Deploy gratis y flags apagadas | Blueprint Render con `api-prod` (main) y `api-staging` (staging) plan Free, health check `/health`, sin secretos; Vercel root `apps/web`; arranque con flags false sin claves | `render.yaml`, `.env.example` | Smoke posterior a W2: `GET /health` y `GET /api/status` en staging/prod | `curl` de health/status, log JSON de `/health` en staging, capturas web staging/prod en evidencia |
| Decisiones, vocabulario y barra de calidad | ADRs 0001–0005, `CONSTRAINTS.md`, threat model v1, `GLOSSARY.md`, `LICENSE` MIT, `SECURITY.md` borrador | `docs/adr/0001`–`0005`, `docs/security/threat-model.md`, `CONSTRAINTS.md`, `GLOSSARY.md`, `LICENSE`, `SECURITY.md` | Revisión del dueño en el PR; `@code-review` desde `fundaciones-start` | Archivos commiteados y enlazados en el tablero |

## Invariantes

1. Solo `apps/api/src/main.ts` lee `process.env`; el resto de la API consume `AppConfig` validado e inmutable vía `APP_CONFIG`.
2. Las cuatro flags son false si faltan; `APP_ENV=production` rechaza cualquier proveedor fake; `APP_ENV=test` exige proveedores fake; con flags apagadas no se exige ninguna clave de proveedor.
3. La configuración no lee ni exige `OPENROUTER_API_KEY_EMBEDDINGS` ni `EMBEDDINGS_PROVIDER=openrouter`; el valor no-fake de embeddings es `local`, cuya implementación se valida en `nucleo-rag`.
4. `GET /api/status` devuelve exclusivamente las tres flags públicas, nunca el flag de admin, y responde sin base de datos; el arranque no abre conexión a DB.
5. `GET /health` responde 200 `{db: "ok", pgvector: true}` solo si `SELECT 1` y la extensión `vector` existen; cualquier fallo es 503 con `ApiError` genérico sin detalles internos.
6. Ningún error HTTP 5xx serializa stack, cause, mensaje de Prisma, connection string ni detalles internos; el filtro global es el único camino de salida de errores.
7. Los logs son JSON de una línea por evento y solo contienen campos de la allowlist; nunca headers, body, query, IP, briefs, prompts, respuestas, claves, `DATABASE_URL`, PII ni stack.
8. `helmet` está activo; CORS solo acepta orígenes exactos de `WEB_ORIGIN`, sin comodines ni credenciales.
9. `packages/contracts` no depende de apps, Nest, Next ni Prisma; los esquemas públicos son estrictos y la API los consume.
10. CI no usa secretos, red externa ni proveedores; los permisos base son `contents: read` y solo `secret-scan` agrega `pull-requests: read` de lectura para listar los commits del PR; `dependency-review` solo corre en PR; `secret-scan` usa `GITHUB_TOKEN`; `db-tests` es el único job que toca Postgres real.
11. El blueprint de Render no contiene secretos; `api-prod` y `api-staging` son plan Free, con ramas `main` y `staging` y health check `/health`; el deploy de humo se hace con flags apagadas.

## Modos de fallo y respuesta

| Fallo | Respuesta controlada |
|---|---|
| Variable de entorno inválida | `parseConfig` lanza `ConfigValidationError` con rutas sin valores; `main.ts` sale con código 1 antes de crear la app |
| `APP_ENV=production` con proveedor fake | Falla de arranque con issue de configuración; no se crea la app |
| `DATABASE_URL` inalcanzable | La app bootea y `/api/status` responde 200; `/health` responde 503 `SERVICE_UNAVAILABLE` genérico |
| Extensión `vector` ausente | `/health` responde 503 `SERVICE_UNAVAILABLE`; no se expone si falló DB o extensión |
| Error no controlado en un handler | Filtro global responde 500 `INTERNAL_ERROR`; no se filtra el error original |
| Origen no autorizado | Sin cabecera CORS de allowlist; la API sigue respondiendo sin credenciales |
| Objeto de log con campos prohibidos | El logger ignora las claves fuera de allowlist y emite solo las permitidas |
| Migración no aplicada | Job `db-tests` falla en `db:deploy`/`test:db`; no se declara verde el gate |
| Falta de `.env` en local | Scripts que lo requieren fallan explícitamente; CI/Render usan variables inyectadas, nunca secretos en git |

## Alternativa descartada — resumen

Se descarta la alternativa B (`@nestjs/config` global + `PrismaService` eager + `LoggerService`) porque la conexión eager de Prisma viola el requisito de bootear y servir `/api/status` sin DB, obliga a una excepción no natural en el lifecycle de Nest y deja la configuración y la allowlist de logs repartidas en consumidores con tipos y strings más débiles. La alternativa A concentra cada estado en un dueño, hace explícito el composition root y permite los dos seams confirmados sin mocks de base de datos.
