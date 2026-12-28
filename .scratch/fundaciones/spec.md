# Spec — fundaciones

Status: ready-for-agent

## Problem Statement

El proyecto nace con PRD, runbook y tablero, pero sin código de producto ni baseline de ingeniería. Sin un esqueleto ejecutable y controles verificables, las slices posteriores de RAG, generación, demo y evals construirían sobre contratos, configuración, seguridad y deploy improvisados. Además, el repo es público, el deploy debe ser gratuito ($0/mes) y el dueño fijó un presupuesto de API de USD 0: los embeddings deben resolverse con una alternativa de costo cero, siempre server-side, sin una clave paga de OpenRouter.

Quien contribuya o evalúe el proyecto necesita poder instalar, correr los checks y levantar web, API y PostgreSQL con `pgvector` usando comandos canónicos. El operador necesita desplegar staging y producción en planes Free con las flags apagadas y una salud verificable. El equipo necesita que las decisiones técnicas, el vocabulario, el threat model y la barra de calidad estén escritos y alineados antes de incorporar funcionalidad de IA.

## Solution

La slice `fundaciones` entrega el esqueleto del monorepo (`apps/web`, `apps/api` y `packages/contracts`) con TypeScript estricto, lint, formato, límites de import, detección de código muerto, tests y build. La API arranca sin conexión eager a la base de datos, expone un estado público mínimo y verifica la salud real de PostgreSQL y de la extensión `vector`; el frontend es una portada mínima que compila y carga. La base se crea con una migración que habilita `pgvector`, y un compose local permite reproducirla.

El baseline de controles queda activo en CI con jobs requeridos para checks, tests de base con `pgvector`, escaneo de secretos y revisión de dependencias. El blueprint de Render define los servicios gratuitos de producción y staging, y el deploy de humo se valida con evidencia guardada y las flags apagadas. Las decisiones de stack, demo/BYOK, proveedores y embeddings de costo cero, deploy gratuito y repo público quedan en ADRs, acompañadas por `CONSTRAINTS.md`, threat model v1, glosario inicial, licencia MIT y borrador de `SECURITY.md`. No se implementa funcionalidad de generación, RAG ni demo.

## User Stories

1. Como contribuyente, quiero instalar todas las dependencias con `npm` workspaces y un lockfile único, para trabajar en web, API y contratos desde un solo repo.
2. Como contribuyente, quiero una portada mínima en Next.js con React y Tailwind que compile y cargue, para confirmar que el frontend arranca antes de construir la demo.
3. Como contribuyente, quiero una API NestJS con Prisma y Zod, para tener un backend tipado y con validación en el borde.
4. Como contribuyente, quiero un paquete de contratos compartidos con esquemas Zod y tipos inferidos, para que web y API no dupliquen las formas públicas de respuesta.
5. Como contribuyente, quiero TypeScript estricto en todos los workspaces, para detectar errores en desarrollo y no en runtime.
6. Como contribuyente, quiero ESLint 9 con flat config y Prettier integrados en `npm run lint`, para mantener un estilo consistente y detectar errores estáticos.
7. Como contribuyente, quiero límites de import verificados con dependency-cruiser, para evitar acoplamientos cruzados entre web, API y contratos.
8. Como contribuyente, quiero detección de código muerto con knip, para no acumular archivos, exports ni dependencias sin uso.
9. Como contribuyente, quiero Vitest disponible en cada workspace, para escribir tests rápidos y herméticos.
10. Como contribuyente, quiero scripts npm raíz con los nombres canónicos de `WORKFLOW.md §7.4` que aplican a esta slice, para ejecutar y que CI invoque exactamente los mismos comandos.
11. Como contribuyente local, quiero un `docker-compose.yml` con `pgvector/pgvector:pg17`, para levantar PostgreSQL con `pgvector` sin depender de un servicio pago.
12. Como contribuyente local, quiero una migración inicial que ejecute `CREATE EXTENSION IF NOT EXISTS vector`, para que la base quede lista para las slices de RAG.
13. Como contribuyente local, quiero ejecutar migraciones con `npm run db:migrate -w apps/api` en desarrollo y `npm run db:deploy` en CI/deploy, para aplicar siempre el mismo esquema.
14. Como operador de la API, quiero `GET /health` que ejecute `SELECT 1` y verifique la extensión `vector`, para saber si la base está disponible y lista para `pgvector`.
15. Como operador de la API, quiero que `GET /health` responda 200 con `{db: "ok", pgvector: true}` cuando todo está bien, para monitorear el servicio con un contrato explícito.
16. Como operador de la API, quiero que `GET /health` responda 503 con un cuerpo genérico sin errores internos, connection string ni detalles de Prisma cuando falla, para no filtrar información sensible.
17. Como revisor de seguridad, quiero que el caso de falla de `/health` se pruebe con una conexión inválida y sin romper la extensión de la base compartida, para validar el 503 de forma aislada.
18. Como dueño del proyecto, quiero `GET /api/status` público que devuelva solo `{generationEnabled, demoKeyEnabled, byokEnabled}`, para que la web conozca el estado de las funciones sin exponer configuración interna.
19. Como revisor de seguridad, quiero que las flags `GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED` y `ADMIN_INGEST_ENABLED` arranquen en false por defecto, para que ninguna función sensible quede habilitada por accidente.
20. Como revisor de seguridad, quiero validación de entorno con Zod al arrancar y falla rápida ante un entorno inválido, para detectar configuración rota antes de servir tráfico.
21. Como revisor de seguridad, quiero que `APP_ENV=production` rechace proveedores fake al arrancar, para que nunca se simule IA real en producción.
22. Como operador de deploy, quiero que la API arranque sin claves de proveedor cuando las flags están apagadas, para desplegar staging y producción antes de cargar claves.
23. Como operador de deploy, quiero que la app pueda bootear y servir `GET /api/status` sin conexión a la base de datos, para que el estado público no dependa de una conexión eager de Prisma.
24. Como revisor de seguridad, quiero un logger JSON estructurado con allowlist de campos, para que solo se registren campos permitidos.
25. Como revisor de seguridad, quiero que el logger descarte campos prohibidos y centinelas como brief, prompts, respuestas, headers, claves, `DATABASE_URL` o PII, para evitar fugas por logs.
26. Como revisor de seguridad, quiero probar el logger a través de su API pública, para verificar el comportamiento sin acoplarme a su implementación interna.
27. Como revisor de seguridad, quiero `helmet` activo en la API, para enviar headers de seguridad básicos desde el inicio.
28. Como revisor de seguridad, quiero CORS con allowlist derivada de `WEB_ORIGIN`, para que solo los orígenes autorizados consuman la API.
29. Como agente de CI, quiero un workflow con los jobs `checks`, `db-tests`, `secret-scan` y `dependency-review`, para que cada PR y cada push a `main`/`staging` corran los controles requeridos.
30. Como agente de CI, quiero que `checks` ejecute typecheck, lint, boundaries, deadcode, test y build, para bloquear regresiones de calidad base.
31. Como agente de CI, quiero que `db-tests` use un servicio `pgvector/pgvector:pg17`, aplique la migración y ejecute `npm run test:db`, para verificar la base real y `pgvector`.
32. Como agente de CI, quiero que `secret-scan` use `gitleaks-action@v3` con solo `GITHUB_TOKEN`, para detectar secretos sin exponer claves.
33. Como agente de CI, quiero que `dependency-review` corra solo en `pull_request`, para frenar dependencias vulnerables antes del merge.
34. Como contribuyente de un repo público, quiero que CI sea fork-safe, con permisos base `contents: read` y solo lectura adicional `pull-requests: read` en `secret-scan`, sin secretos y sin llamadas a proveedores externos, para que un PR externo no pueda robar secretos ni generar costos.
35. Como maintainer, quiero Dependabot semanal y agrupado para npm y GitHub Actions, para mantener dependencias actualizadas con PRs manejables.
36. Como dueño del proyecto, quiero un `.env.example` coherente con las variables reales, sin secretos, sin `OPENROUTER_API_KEY_EMBEDDINGS` y sin exigir `EMBEDDINGS_PROVIDER=openrouter`, para configurar el entorno local sin claves reales ni costos.
37. Como dueño del proyecto, quiero que ADR-0003 registre la decisión del 28-dic-2026 de presupuesto API USD 0 y embeddings de costo cero server-side, para que configuración, documentación y slices futuras no asuman embeddings pagos.
38. Como dueño del proyecto, quiero que en esta slice se ajusten las menciones de `WORKFLOW.md` que afectan decisiones y configuración de fundaciones, y se anote qué referencias técnicas se validan en `nucleo-rag`, para que el runbook no contradiga la decisión vigente.
39. Como operador de deploy, quiero un `render.yaml` con `api-prod` (rama `main`) y `api-staging` (rama `staging`) en plan Free, para desplegar ambos ambientes sin costo.
40. Como operador de deploy, quiero que el blueprint de Render use `/health` como health check y no contenga secretos embebidos, para monitorear el servicio y mantener las credenciales en los paneles.
41. Como dueño del proyecto, quiero ADRs 0001–0005, un `GLOSSARY.md` inicial, threat model v1, `CONSTRAINTS.md`, `LICENSE` MIT y `SECURITY.md` borrador, para dejar decisiones, vocabulario, calidad y seguridad documentados desde el inicio.
42. Como dueño del proyecto, quiero que `CONSTRAINTS.md` tenga piso de calidad, umbrales numéricos y comandos `Checked by`, para que la barra no dependa de juicio implícito.
43. Como dueño del proyecto, quiero threat model v1 con activos, fronteras de confianza, amenazas STRIDE, controles actuales y pendientes, y riesgos residuales, para revisar riesgos antes de construir RAG y generación.
44. Como operador, quiero evidencia de gate con checks de CI verdes, `gh api` de branch protection, capturas de settings de seguridad, `curl` de `/health` y `/api/status` en staging y producción, log JSON de `/health` en staging y capturas de la web en ambos ambientes, para probar el deploy de humo.
45. Como visitante, quiero que la portada mínima cargue en staging y producción, para comprobar que el esqueleto web está vivo aunque la demo no exista todavía.
46. Como responsable de slices futuras, quiero que fundaciones no incluya generación, RAG, UI de demo, login, cuentas, pagos ni evals, para que el alcance quede acotado y el baseline sea revisable.
47. Como contribuyente, quiero que la portada mínima no tenga lógica de negocio ni registre datos sensibles, para no sentar precedentes fuera de alcance.
48. Como revisor de seguridad, quiero que el archivo de ejemplo y la configuración validada no requieran claves de proveedor para arrancar con flags apagadas, para reducir la superficie de secretos en staging y producción.
49. Como dueño del proyecto, quiero que los tests de CI sean herméticos (sin red, claves reales ni proveedores externos), para que el repo público sea seguro y reproducible.
50. Como dueño del proyecto, quiero que la evidencia del gate quede enlazada desde el tablero, para que el cierre de la slice sea verificable sin depender del chat.

## Implementation Decisions

### Repo y tooling base

- Monorepo con npm workspaces: `apps/web`, `apps/api` y `packages/contracts`. `evals/` se reserva para su slice y no se crea vacío ni con scripts stub.
- TypeScript estricto en todos los workspaces con configuración base compartida.
- ESLint 9 en flat config y Prettier. `npm run lint` incluye el chequeo de formato. No se agregan `@ts-ignore`, `eslint-disable` ni tests `.skip` sin aprobación del dueño en el PR.
- Vitest en cada workspace. `npm test` es hermético: sin red, sin claves reales y sin base de datos. `npm run test:db` usa PostgreSQL real con `pgvector`.
- dependency-cruiser impone direcciones de dependencia: web y API pueden depender de contratos; contratos no depende de apps; web y API no se importan entre sí; sin ciclos.
- knip detecta archivos, exports y dependencias sin uso; el comando falla si hay hallazgos.
- Scripts npm con los nombres exactos de `WORKFLOW.md §7.4` para esta slice: `typecheck`, `lint`, `boundaries`, `deadcode`, `test`, `test:db`, `build`, `db:deploy`, `db:migrate` (en el workspace de API) y `dev` (web + API con `.env`). Los comandos `ingest`, `evals:check` y `evals:real` se agregarán en sus slices; no se stubean.
- Node 24 y npm con lockfile versionado; CI instala con `npm ci`.

### Web

- `apps/web` usa Next.js, React y Tailwind CSS con una portada mínima, semántica y accesible.
- La portada no implementa flujo de demo, no llama a proveedores, no persiste datos ni registra datos sensibles. Debe compilar en `npm run build` y cargar en staging y producción.

### API, configuración y contratos

- `apps/api` usa NestJS, Prisma y Zod. `packages/contracts` define los esquemas Zod y tipos inferidos para las respuestas públicas de salud y estado; la API los consume. No se agregan contratos de generación o tickets en esta slice.
- `GET /health` público ejecuta `SELECT 1` y verifica que la extensión `vector` esté instalada. Si ambos chequeos pasan responde 200 con `{db: "ok", pgvector: true}`. Si falla la base o la extensión responde 503 con un cuerpo JSON genérico, sin errores internos, stack, connection string ni detalles de Prisma. La conexión a la base se establece solo al atender el request; no hay conexión eager de Prisma al arrancar.
- `GET /api/status` es público, no requiere base de datos y devuelve únicamente `{generationEnabled, demoKeyEnabled, byokEnabled}` a partir de la configuración validada. Nunca expone `ADMIN_INGEST_ENABLED` ni otros valores de entorno. Las tres flags son false por defecto.
- Condición de arquitectura: la aplicación debe poder bootear y servir `GET /api/status` sin base de datos disponible; el cliente Prisma se inicializa de forma perezosa y no consulta ni conecta en el arranque.
- Validación de entorno con Zod al arrancar, con falla rápida ante configuración inválida:
  - `APP_ENV` con valores reconocidos para local, test, staging y production (default local).
  - Flags `GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED` y `ADMIN_INGEST_ENABLED`, booleanas y con default false.
  - `LLM_PROVIDER` y `EMBEDDINGS_PROVIDER` validados; `APP_ENV=production` prohíbe proveedores fake. En entorno de test los proveedores fake son obligatorios. Con las flags apagadas no se exige ninguna clave de proveedor.
  - `EMBEDDINGS_PROVIDER` no exige `openrouter`: la configuración admite el camino de embeddings gratuito server-side previsto en ADR-0003; la implementación concreta se valida en `nucleo-rag`.
  - `WEB_ORIGIN` validado como origen(es) permitido(s) para CORS; sin comodines.
  - `DATABASE_URL` y `DIRECT_URL` para Prisma; `PORT` para la API; `NEXT_PUBLIC_API_URL` documentada en `.env.example` para la web/Vercel, no validada en el arranque de la API ni usada por la portada mínima; su validación y consumo quedan diferidos a `flujo-demo`.
  - `OPENROUTER_API_KEY_DEMO` opcional mientras las flags estén apagadas. `OPENROUTER_API_KEY_EVALS` es un secreto del workflow manual de evals, no una variable necesaria para el arranque de la API.
  - `LLM_MODEL` con el modelo free pinneado `google/gemma-4-26b-a4b-it:free` para dev, provisorio hasta `evals`/ADR-0006; sin alias flotantes.
- `.env.example` contiene solo placeholders no secretos, con las flags en false, `APP_ENV=local`, los valores locales de base y web, y coherencia con la decisión USD 0: sin `OPENROUTER_API_KEY_EMBEDDINGS` y sin exigir `EMBEDDINGS_PROVIDER=openrouter`.
- Logger JSON estructurado con allowlist estricta de campos. El logger se prueba a través de su API pública. Nunca incluye headers, bodies, briefs, prompts, respuestas, claves, `DATABASE_URL`, IPs ni PII; los campos no permitidos se descartan antes de emitir. Los logs de la API son una línea JSON por evento.
- Seguridad HTTP: `helmet` activo en la API; CORS restringido a la allowlist derivada de `WEB_ORIGIN`. Sin credenciales ni comodines.
- En esta slice no existen endpoints de generación, ingesta admin, BYOK operativo, rate limiting, topes diarios ni llamadas a proveedores externos.

### Base de datos y migraciones

- Prisma con datasource PostgreSQL.
- Migración inicial idempotente con `CREATE EXTENSION IF NOT EXISTS vector`; no crea todavía tablas de dominio, chunks ni columnas vectoriales (eso pertenece a `nucleo-rag`).
- `docker-compose.yml` define un servicio PostgreSQL con imagen `pgvector/pgvector:pg17`, healthcheck y credenciales locales de desarrollo; sirve para contribuyentes y tests locales. La base de staging de Neon sigue siendo la alternativa local documentada.
- `db:deploy` ejecuta `prisma migrate deploy` en API para CI y deploy; `db:migrate` queda disponible para desarrollo local.

### CI, cadena de suministro y Dependabot

- Workflow CI (`.github/workflows/ci.yml`) con triggers `pull_request` y `push` a `main` y `staging`.
- Permisos base `contents: read`; el job `secret-scan` agrega solo `pull-requests: read` (lectura) porque `gitleaks-action@v3` lista los commits del PR por API y sin ese permiso recibe 403; sin secretos en jobs de PR; sin `pull_request_target`; sin llamadas a proveedores externos ni red en tests.
- Job `checks`: `npm ci`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode`, `npm test` y `npm run build`. Node 24.
- Job `db-tests`: servicio `pgvector/pgvector:pg17` con healthcheck, `npm ci`, `npm run db:deploy`, `npm run test:db`; sin claves de proveedores.
- Job `secret-scan`: `gitleaks/gitleaks-action@v3` usando solo `GITHUB_TOKEN`; gratis en cuentas personales.
- Job `dependency-review`: `actions/dependency-review-action` solo cuando el evento es `pull_request`; sin secretos.
- `.github/dependabot.yml`: actualizaciones semanales y agrupadas para npm y GitHub Actions.
- Branch protection y settings de seguridad de GitHub se configuran en W2 (después del merge de la slice) y son evidencia del gate: PR obligatorio, checks requeridos `checks`, `db-tests`, `secret-scan` y `dependency-review`, conversaciones resueltas, squash, sin force-push; secret scanning, push protection, private vulnerability reporting y Dependabot alerts activos.

### Deploy de humo

- `render.yaml` es un Blueprint de Render con dos web services: `api-prod` siguiendo `main` y `api-staging` siguiendo `staging`, ambos plan Free. Cada uno usa el workspace de API, ejecuta el build/start de producción, tiene health check en `/health` y toma las variables de entorno desde el blueprint/panel sin secretos embebidos.
- W2 conecta Render, Vercel (web con root directory `apps/web`, producción en `main` y preview/rama `staging`) y Neon (ramas `main`, `staging`, `eval`). En Render se cargan `DATABASE_URL`, `DIRECT_URL`, `WEB_ORIGIN`, `APP_ENV`, proveedores y las cuatro flags en false; en staging los proveedores son fake y en producción no.
- La app debe arrancar con flags apagadas aunque no existan claves de proveedor; la falta de claves reales no bloquea el deploy de humo.
- Smoke posterior a W2: `GET /health` en staging y producción responde 200 con `{db: "ok", pgvector: true}`; `GET /api/status` devuelve las tres flags en false en ambos ambientes; el log JSON de `/health` en staging muestra la allowlist en runtime; las webs de staging y producción cargan. Se guardan salidas de `curl`, log JSON y capturas en `verification/evidence/fundaciones/`. Se permite esperar hasta 90 s si Render está despertando.

### Riesgo → control

| Riesgo | Control | Comando, check o evidencia |
|---|---|---|
| Calidad base rota: tipos, lint, imports cruzados, código muerto, build | TypeScript estricto, ESLint 9 + Prettier, límites de import con dependency-cruiser, knip y builds por workspace | Job `checks` con `typecheck`, `lint`, `boundaries`, `deadcode`, `test` y `build` en verde |
| Migración o base mal configurada; extensión `vector` ausente | Migración inicial con `CREATE EXTENSION IF NOT EXISTS vector`, Prisma migrate deploy, compose local con `pgvector/pgvector:pg17` y servicio del mismo tipo en CI | Job `db-tests`: `db:deploy` + `test:db` contra Postgres real; `/health` 200 y su 503 genérico con conexión inválida sin romper la extensión compartida |
| Configuración y flags inseguras: defaults activos, env inválido, fake en producción, arranque dependiente de claves o DB | Validación Zod al arrancar, flags false por defecto, `APP_ENV=production` prohíbe fake, arranque sin claves con flags apagadas, Prisma perezoso para servir `/api/status` sin DB | Tests unitarios y HTTP sin DB en `npm test`; `/api/status` con las tres flags en false en staging y producción |
| Fuga por logs: secretos, briefs, prompts, respuestas, headers, `DATABASE_URL` o PII | Logger JSON con allowlist estricta, probado por API pública con campos prohibidos y centinelas | `npm test` en verde; log JSON de `/health` en staging demuestra la allowlist en runtime |
| Exposición HTTP: headers ausentes, CORS abierto, status con campos extra | `helmet`, CORS por allowlist desde `WEB_ORIGIN`, contrato público de `/api/status` con solo tres flags y sin flag de admin | Tests HTTP sin DB en `npm test`; `curl` de `/api/status` en staging y producción; contrato compartido del paquete de contratos |
| Secretos y cadena de suministro: repo público, PRs de fork, dependencias vulnerables, secretos en git | CI fork-safe con `pull_request`, permisos base `contents: read` y `pull-requests: read` de solo lectura en `secret-scan`, sin secretos, sin `pull_request_target` ni llamadas a proveedores; gitleaks con `GITHUB_TOKEN`; dependency-review solo en PR; Dependabot agrupado semanal; `.env*` ignorado y `.env.example` sin secretos; branch protection y settings en W2 | Checks `secret-scan` y `dependency-review` verdes; salida de `gh api` de branch protection y capturas de secret scanning, push protection, private vulnerability reporting y Dependabot alerts |
| Deploy gratuito frágil o con flags encendidas | Blueprint Render con `api-prod`/`api-staging` plan Free y health check `/health`; Vercel y Neon conectados en W2; flags false; rollback por flags o revert del deploy | Deploy de humo: `curl` de `/health` y `/api/status` en staging y producción, log JSON de `/health` en staging y capturas de la web en staging y producción guardados como evidencia |
| Deriva de decisiones, vocabulario o alcance | ADRs 0001–0005 (ADR-0003 con la decisión de embeddings de costo cero), `GLOSSARY.md`, `CONSTRAINTS.md`, threat model v1, `SECURITY.md` borrador, `LICENSE` MIT y spec como alcance | Revisión del dueño en el PR; archivos commiteados y enlazados en el tablero |
| Deriva por embeddings pagos o configuración incoherente | ADR-0003 registra presupuesto API USD 0, embeddings de costo cero server-side, sin `OPENROUTER_API_KEY_EMBEDDINGS` y sin `EMBEDDINGS_PROVIDER=openrouter` obligatorio; `.env.example` y validación coherentes; ajuste documentado de `WORKFLOW.md` | Revisión del dueño en el PR; tests de configuración que no exigen clave de embeddings ni proveedor OpenRouter para embeddings |

### Decisiones, documentación y alcance normativo

- ADR-0001: monorepo npm workspaces, stack Next.js/React/Tailwind, NestJS/TypeScript/Prisma/Zod, PostgreSQL + pgvector, GitHub Actions y tooling base.
- ADR-0002: demo key + BYOK. Dos caminos: demo con clave server-side bajo rate limit por IP, tope diario de generaciones, tope de gasto y kill switch, sin registro; BYOK opcional con clave del visitante solo en memoria de la pestaña y header de la request, nunca persistida ni logueada. `GENERATION_ENABLED=false` apaga todo; si la demo está agotada o apagada, BYOK puede seguir.
- ADR-0003: OpenRouter para LLM, proveedores fake deterministas para tests/staging y secretos fuera de git/logs/paneles. Registra la decisión del dueño del 28-dic-2026: presupuesto de API USD 0, embeddings de costo cero server-side (por ejemplo, modelo local/ONNX en la API; sin `OPENROUTER_API_KEY_EMBEDDINGS`), únicas claves OpenRouter `OPENROUTER_API_KEY_DEMO` y `OPENROUTER_API_KEY_EVALS`, sin crédito cargado; `LLM_MODEL` free pinneado en dev (`google/gemma-4-26b-a4b-it:free`) hasta `evals`/ADR-0006; límites de modelos free de OpenRouter (50 requests/día, 20/min) anotados. `EMBEDDINGS_PROVIDER=openrouter` no es obligatorio; la implementación concreta de embeddings, dimensiones del vector y cold start en Render Free se validan en `nucleo-rag`.
- ADR-0004: deploy gratuito ($0/mes) con Vercel Hobby (web), Render Free (`api-prod` y `api-staging`) y Neon Free (ramas `main`, `staging`, `eval`). Cold start aceptado con estado de carga; mitigación solo si la medición rompe el KR de menos de 2 minutos. Rollback por flags o revert del deploy.
- ADR-0005: repo público `brief-a-tickets`, licencia MIT, tracker local markdown, documentación en español, código e identificadores en inglés, Conventional Commits en inglés y reporte privado de vulnerabilidades.
- `CONSTRAINTS.md`: piso de calidad con umbrales numéricos (0 errores de tipos, 0 errores de lint/formato, 0 violaciones de límites de import, 0 hallazgos de código muerto, 0 tests herméticos fallidos, 0 tests de DB fallidos, 0 fallos de build, 0 secretos detectados), umbrales de producto pre-registrados de `WORKFLOW.md §11.3` (validez de esquema 100 %, validez estructural de citas 100 %, corrección de citas ≥85 %, inyección de prompt 100 %), comandos `Checked by` asociados a cada uno y reglas de juicio de `WORKFLOW.md §11.7`. Los controles de evals se marcan como pendientes hasta la slice `evals`; no se declaran verdes antes de existir.
- `docs/security/threat-model.md` v1: owner, activos, fronteras de confianza, amenazas STRIDE con controles actuales y controles diferidos a slices posteriores (generación, RAG, rate limit, topes, BYOK operativo, admin ingest), y riesgos residuales aceptados. No afirma que existan controles aún no implementados.
- `GLOSSARY.md` inicial: Brief, Generación, Ticket técnico, Fuente citada, Chunk, Corpus, Demo, BYOK, Kill switch, Tope diario, Evaluación, Set dev, Hold-out sellado, Proveedor falso, Camino demo y Camino BYOK, con el vocabulario usado en docs y specs.
- `LICENSE` MIT y `SECURITY.md` borrador con reporte privado de vulnerabilidades por GitHub, alcance y prohibición de incluir secretos en reportes.
- Ajustes de coherencia con la decisión del dueño del 28-dic-2026:
  - En esta slice se ajustan las menciones de `WORKFLOW.md` que fijan decisiones o configuración de fundaciones: §1.2 (IA/proveedor y Embeddings y claves), §3.1 (resultado de IA configurable), §7.3 W1/W2/W3 (variables de proveedores, claves y entorno), §7.5 (proveedores por ambiente) y §11.5 (inventario de claves). Se eliminan referencias a `OPENROUTER_API_KEY_EMBEDDINGS` y a `EMBEDDINGS_PROVIDER=openrouter` obligatorio, y se alinea `.env.example` y ADR-0003.
  - En `nucleo-rag` (y `evals` donde corresponda) se ajustan y validan las menciones técnicas dependientes de la implementación elegida: §10.2 y su prompt (adaptador de embeddings, modelo, `FakeEmbeddingProvider` y dimensiones vectoriales), §10.3/ADR-0006 (modelo de embeddings y calibración), §11.6 (topes, precios y `EMBEDDINGS_PRICE_PER_MTOK`), §14 (troubleshooting de embeddings) y la validación de memoria/cold start en Render Free y dimensiones del vector en la migración.

## Testing Decisions

Un buen test verifica comportamiento observable en el borde más alto posible, no detalles de implementación. Los tests de `npm test` son herméticos: sin red, sin claves reales, sin proveedores externos y sin base de datos. Los tests de `npm run test:db` usan PostgreSQL real con `pgvector` y son los únicos que tocan base de datos. No se agregan tests de navegador en esta slice.

### Seams de prueba

1. **Salud API/DB — job `db-tests`.** Se prueba el borde HTTP de la API contra PostgreSQL real con `pgvector` y la migración aplicada. Verifica que `GET /health` responde 200 con `{db: "ok", pgvector: true}` cuando `SELECT 1` y la extensión `vector` están OK, y que responde 503 con un cuerpo genérico sin errores internos, connection string ni detalles de Prisma cuando el chequeo falla. El caso de falla usa una conexión inválida, sin romper ni quitar la extensión de la base compartida. Es el único seam de integración con base de datos y corre en `db-tests` (`db:deploy` + `test:db`) y en local contra Docker o Neon.
2. **Configuración, flags, logs y superficie pública — tests unitarios y HTTP sin DB (`npm test`).** Sin base de datos ni red:
   - validación de entorno en el borde de arranque con Zod: flags apagadas por defecto, entorno inválido falla rápido, `APP_ENV=production` rechaza proveedor fake, arranque sin claves con flags apagadas y configuración que no exige `OPENROUTER_API_KEY_EMBEDDINGS` ni `EMBEDDINGS_PROVIDER=openrouter`;
   - logger probado a través de su API pública: entrada con campos prohibidos y centinelas (brief, prompt, respuesta, headers, clave, `DATABASE_URL`, PII) solo emite campos de la allowlist en JSON estructurado;
   - borde HTTP de la API sin DB: la app bootea y sirve `GET /api/status` sin conexión eager de Prisma, devuelve exclusivamente `{generationEnabled, demoKeyEnabled, byokEnabled}` con default false y nunca el flag de admin; headers de `helmet` presentes; CORS permitido solo para los orígenes de `WEB_ORIGIN`.
   Condición de arquitectura asociada: la aplicación debe poder bootear y servir `/api/status` sin base de datos; el logger se prueba por su API pública, no por funciones privadas.

### Evidencia de gate (no es un seam de prueba)

- Links de los checks requeridos en verde en el PR: `checks`, `db-tests`, `secret-scan` y `dependency-review`.
- Salida de `gh api` sobre branch protection (PR obligatorio, checks requeridos, conversaciones resueltas, squash, sin force-push) y capturas de settings: secret scanning, push protection, private vulnerability reporting y Dependabot alerts.
- Deploy de humo en staging y producción: salidas de `curl` de `GET /health` (200 con DB y pgvector OK) y `GET /api/status` (tres flags en false), log JSON de `/health` en staging mostrando la allowlist en runtime, y captura de la portada web en staging y en producción, guardados como evidencia de la slice.
- Revisión del dueño de `CONSTRAINTS.md`, threat model v1, `GLOSSARY.md`, ADRs 0001–0005, `LICENSE` y `SECURITY.md`; archivos commiteados y enlazados en el tablero.

### Prior art

El repo es greenfield y no tiene tests existentes. Esta slice establece el prior art: tests unitarios Vitest por workspace; tests HTTP contra la app Nest sin DB para la superficie pública; tests de integración separados en el script `test:db` contra PostgreSQL real; y comandos de baseline ejecutados por CI. No se crea un seam de navegador/E2E; la skill `verify` y sus feature files llegan en `flujo-demo`.

## Out of Scope

- Generación de tickets, RAG, chunking, recuperación por similitud, prompts, citas, proveedores LLM/embeddings reales, adaptadores de proveedores y contratos de generación/tickets.
- Implementación concreta de embeddings de costo cero, modelo, dimensiones vectoriales, memoria y cold start en Render Free; se validan en `nucleo-rag`.
- UI de demo, selección de briefs, panel de fuentes, exportación a Markdown, estados de generación y accesibilidad de flujo completo.
- Login, cuentas, sesiones, pagos, facturación, colaboración en tiempo real, integración con GitHub Issues, subida de archivos o repositorios y multi-idioma del RAG.
- Arnés de evals, briefs, hold-out, calibración, ADR-0006 y `evals:check`/`evals:real`.
- Flujo BYOK operativo, rate limit, topes diarios, presupuesto, kill switches en runtime, endpoint admin de ingesta y lógica de generación; en esta slice solo existen flags configuradas en false y las decisiones documentadas en ADRs.
- Integración real con OpenRouter o cualquier proveedor externo, claves reales en CI y tests con red.
- Creación de la skill `verify`, tests de navegador, README final, `CONTRIBUTING.md`, video demo, release y tag `v1.0.0`.
- Ajustes de `WORKFLOW.md` dependientes de la implementación de embeddings que se validan en `nucleo-rag`/`evals` (ver Implementation Decisions).
- Configuración efectiva de branch protection, settings de GitHub, servicios de Render/Vercel/Neon y carga de secretos: son pasos humanos de W2 posteriores al merge, aunque su evidencia es requisito del gate G1.

## Further Notes

- Estado de git: rama `slice/fundaciones` creada desde `main` con el tag `fundaciones-start` en el commit base. Prerrequisitos G0 y W1 cumplidos; W2 se ejecuta después del merge de la slice y antes del smoke.
- Handoff a `@pstack-architect`: debe diseñar la forma del monorepo antes de código, con dos alternativas, elección justificada y guardado de `.scratch/fundaciones/architecture.md`. Debe respetar estas condiciones: `/api/status` y arranque sin DB con Prisma perezoso; contrato exacto de `/health` con falla 503 genérica y test por conexión inválida; logger con allowlist probado por API pública; validación de entorno Zod con flags false por defecto, fake prohibido en producción y embeddings sin `OPENROUTER_API_KEY_EMBEDDINGS` ni `EMBEDDINGS_PROVIDER=openrouter` obligatorio; límites de import; comandos canónicos de `WORKFLOW.md §7.4` y evidencia de gate.
- Handoff a `@to-tickets`: partir esta spec en tickets verticales, demostrables y de una sesión, con `Blocked by` correcto y usando `architecture.md` como contrato de diseño. Cada ticket debe incluir su guardrail/test y comando o evidencia de done, sin rutas ni snippets.
- La cadena de planificación se cierra en este mismo chat con `@pstack-architect` y `@to-tickets`; después se commitean spec, arquitectura y tickets en `slice/fundaciones`, se pushea la rama, se abre PR draft contra `main` y se actualiza `.scratch/SPRINT.md`.
- La evidencia del gate G1 debe estar sanitizada: sin secretos, claves, connection strings, prompts crudos ni PII. Los valores operativos viven solo en `.env*` ignorados y en los paneles; nunca en el repo, el chat o la evidencia.
