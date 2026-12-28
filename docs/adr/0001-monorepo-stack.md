# ADR-0001: Monorepo npm workspaces y stack base

- Estado: aceptada
- Fecha: 28-dic-2026
- Slice: `fundaciones`

## Contexto

Brief a Tickets Técnicos nace como un repositorio público sin código de producto. El proyecto necesita una base ejecutable para construir después el RAG, la Generación, la Demo pública y la Evaluación, sin rehacer contratos, configuración, seguridad ni deploy. El presupuesto de infraestructura es USD 0 al mes y el repo es público, así que los checks tienen que ser herméticos, reproducibles y baratos.

La arquitectura de la slice fija dos condiciones fuertes. La API debe arrancar y responder `GET /api/status` aunque la base no esté disponible. La configuración y los logs deben tener un único dueño, con validación en el borde y una allowlist verificable por tests.

## Decisión

Se adopta un monorepo con npm workspaces, Node 24 y un único `package-lock.json` versionado. Los workspaces son:

- `apps/web`: Next.js 16, React 19 y Tailwind CSS 4. En esta slice es una portada estática y accesible, sin lógica de negocio, sin llamadas a proveedores y sin persistencia.
- `apps/api`: NestJS 12, TypeScript, Prisma 6 y Zod 4. Expone la API HTTP y concentra configuración, logging, acceso a datos y manejo de errores.
- `packages/contracts`: paquete framework-free con Zod como única dependencia. Define los esquemas y tipos compartidos de salud, estado y errores. Se compila a `dist/` con declaraciones y se consume solo por su entrada pública.

`evals/` queda reservado para su slice. No se crea vacío ni con scripts stub.

La persistencia usa PostgreSQL con la extensión `pgvector`. `docker-compose.yml` levanta `pgvector/pgvector:pg17` para desarrollo y los tests de base usan la misma imagen en CI. La migración inicial contiene solo `CREATE EXTENSION IF NOT EXISTS vector`. Las tablas de dominio, Chunks y columnas vectoriales llegan en `nucleo-rag`.

La API sigue la alternativa A de `.scratch/fundaciones/architecture.md`:

- `apps/api/src/main.ts` es el único módulo que lee `process.env`. `apps/api/src/config/env.ts` valida el entorno una vez con Zod y devuelve un `AppConfig` inmutable. `provideAppConfig` lo inyecta bajo el token `APP_CONFIG`. Las flags `GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED` y `ADMIN_INGEST_ENABLED` tienen default `false`. `APP_ENV=production` prohíbe proveedores `fake` y `APP_ENV=test` los exige. Con las flags apagadas no se exige ninguna clave de proveedor.
- `createApp(config, options?)` es el composition root. Crea la app Nest con `logger: false`, aplica `helmet`, configura CORS con los orígenes exactos de `WEB_ORIGIN` sin credenciales, instala el middleware de request logging y registra `ApiExceptionFilter`.
- `LazyPrisma` crea el cliente de Prisma en el primer acceso. No conecta en el constructor ni en `onModuleInit`. `GET /api/status` no toca Prisma. `GET /health` ejecuta `SELECT 1`, verifica la extensión `vector` y responde 503 con un error genérico si algo falla.
- El logger propio `createJsonLogger` emite una línea JSON por evento con una allowlist de campos (`timestamp`, `level`, `event`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `code`). Descarta cualquier otro campo y nunca registra headers, bodies, query, IP, Briefs, prompts, respuestas, claves ni `DATABASE_URL`. Se prueba por su API pública con un sink en memoria.
- Todo error HTTP sale como `{ error: { code, message } }` con un mensaje estático seguro. `packages/contracts` define los contratos de `/health`, `/api/status` y errores, y la API los consume.

El tooling base es TypeScript estricto (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`) con `tsconfig.base.json`, ESLint 9 en flat config y Prettier integrados en `npm run lint`, Vitest para tests, dependency-cruiser para límites de import y knip para código muerto. Los scripts raíz canónicos son `typecheck`, `lint`, `boundaries`, `deadcode`, `test`, `test:db`, `build`, `db:deploy` y `dev`. `db:migrate` y `start` viven en el workspace de API; `start` ejecuta `node dist/main.js`. Los scripts raíz construyen contratos antes de typecheck, test o build, y los scripts de API ejecutan `prisma generate` antes de typecheck, test, build o dev. La instalación usa `npm ci` en CI y en Render; el desarrollo local admite `npm install`.

Los límites de import se verifican con `.dependency-cruiser.cjs`: `packages/contracts` solo depende de `zod`, la API y la web no se importan entre sí, los consumidores usan la entrada pública de contratos y `env.ts` no importa Nest ni Prisma. `npm run deadcode` falla si knip encuentra archivos, exports o dependencias sin uso.

GitHub Actions ejecuta `.github/workflows/ci.yml` en `pull_request` y en push a `main` y `staging`, con `permissions: contents: read` de base y sin secretos de proveedores. El job `secret-scan` agrega solo `pull-requests: read` (lectura) porque `gitleaks-action@v3` lista los commits del PR por API y sin ese permiso recibe 403. Los jobs son `checks` (typecheck, lint, boundaries, deadcode, test y build), `db-tests` (servicio `pgvector/pgvector:pg17`, migración y `test:db`), `secret-scan` (gitleaks con `GITHUB_TOKEN`) y `dependency-review` (solo en PR). Dependabot actualiza npm y GitHub Actions cada semana en grupos. Las variables y proveedores de IA se rigen por `docs/adr/0003-openrouter-ia-y-secretos.md`.

La decisión prioriza un solo lockfile y contratos compartidos, un borde de configuración puro, arranque sin base y un logger verificable por su API pública. Los tres workspaces mantienen límites explícitos entre web, API y contratos sin sumar un orquestador externo.

## Consecuencias

- Un solo `npm ci` instala todo y los scripts raíz invocan los mismos comandos en local y en CI.
- Los contratos públicos tienen una única definición en `packages/contracts`. Un cambio de forma se hace ahí y ambos lados fallan en typecheck si no se actualizan.
- La API puede bootear sin base y `/api/status` no depende de Prisma. Un fallo de DB queda aislado en `/health` y en los endpoints que usen datos.
- La configuración y los logs tienen un único dueño y se pueden probar sin levantar el contenedor de Nest ni capturar stdout.
- El orden de build importa: contratos antes que API y web, y `prisma generate` antes de compilar o testear la API. Los scripts raíz encapsulan ese orden. Invocar un script de workspace suelto sin construir contratos puede fallar por tipos no encontrados.
- La app web y la API comparten repo y lockfile, pero mantienen toolchains separados. Next.js y NestJS duplican algunas dependencias de desarrollo en el árbol de workspaces.
- Las reglas de import agregan mantenimiento al `.dependency-cruiser.cjs`, aunque evitan ciclos y acoplamientos entre apps.
- No se usa `@nestjs/config`, `PrismaService` eager ni el `LoggerService` de Nest. Esa decisión es deliberada y sigue la alternativa A de la arquitectura.

## Alternativas consideradas

- **Polyrepo con un repo por app.** Aísla despliegues, pero duplica contratos, versiones de herramientas y CI. Un cambio de contrato exigiría publicar paquetes o coordinar dos PRs.
- **Un solo paquete con carpetas `web/`, `api/` y `shared/`.** Es más simple, pero npm workspaces ya resuelve la separación de dependencias y los límites de paquete sin agregar herramientas. dependency-cruiser sigue siendo necesario en ambos casos.
- **pnpm o Yarn workspaces.** Aportan instalaciones más estrictas o rápidas, pero agregan una herramienta externa. npm viene con Node 24 y alcanza para tres workspaces.
- **Turborepo o Nx.** Aportan grafo de tareas y caché, que no compensan la configuración extra para tres workspaces pequeños. El orden de build se resuelve con scripts npm explícitos.
- **Nest estándar con `@nestjs/config`, `PrismaService` eager y `LoggerService`.** Es el patrón habitual de Nest, pero la conexión eager de Prisma rompe el arranque sin base, y la allowlist de logs queda repartida en strings y contextos. La alternativa A concentra cada estado en un dueño.
- **Servicio vectorial externo como Pinecone.** El PRD pide PostgreSQL con `pgvector`, y un servicio extra suma costo y riesgo de secretos. `pgvector` resuelve la recuperación dentro de la misma base.
- **Scripts de build ad hoc sin workspaces.** Evita la noción de workspace, pero duplica versiones y vuelve difusos los límites entre web, API y contratos.
