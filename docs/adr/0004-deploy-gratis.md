# ADR-0004: Deploy gratuito con Vercel, Render y Neon

- Estado: aceptada
- Fecha: 28-dic-2026
- Slice: `fundaciones`

## Contexto

El proyecto tiene un presupuesto de infraestructura de USD 0 al mes. Aun así necesita dos ambientes públicos para el smoke y la verificación: staging y producción. También necesita una base PostgreSQL con `pgvector` por ambiente y una rama separada para las evaluaciones reales.

La API es NestJS con procesos de larga duración y Prisma, no una función serverless. El frontend es Next.js. Los proveedores de IA no se usan en el deploy de humo porque todas las flags arrancan apagadas y la API debe bootear sin claves.

## Decisión

El deploy completo usa planes gratuitos:

| Pieza          | Servicio y plan                       | Rama o ambiente                             | Notas                                                                    |
| -------------- | ------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------ |
| Web            | Vercel Hobby                          | Producción en `main` y preview en `staging` | Root Directory `apps/web`, `NEXT_PUBLIC_API_URL` por ambiente            |
| API producción | Render Free Web Service `api-prod`    | `main`                                      | Definido en `render.yaml`, health check `/health`                        |
| API staging    | Render Free Web Service `api-staging` | `staging`                                   | Definido en `render.yaml`, health check `/health`                        |
| Base de datos  | Neon Free PostgreSQL con `pgvector`   | Ramas `main`, `staging` y `eval`            | `main` para producción, `staging` para staging, `eval` para `evals:real` |

`render.yaml` declara los dos web services con `plan: free`, `autoDeploy: true` y `healthCheckPath: /health`. Ambos usan:

- Build: `npm ci --include=dev && npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api && npm run db:deploy`.
- Start: `npm start -w @brief-a-tickets/api`, que ejecuta `node dist/main.js`.
- `DATABASE_URL`, `DIRECT_URL` y `WEB_ORIGIN` con `sync: false`, para cargarlas en el panel de Render.

`npm run db:deploy` ejecuta `prisma migrate deploy` en el build de cada servicio con `DATABASE_URL`/`DIRECT_URL` inyectadas por Render. La migración inicial es idempotente (`CREATE EXTENSION IF NOT EXISTS vector`), así que cada rama nueva de Neon (`main` o `staging`) queda lista antes de que el health check llame a `/health`. Se mantiene `plan: free`: `preDeployCommand` de Render no está disponible en el plan gratuito, mientras que el build corre en cada deploy y aplica la migración pendiente. En W2 se confirma en los logs del build que la migración se aplicó o está al día antes del smoke.

Las variables no sensibles del blueprint son:

- `api-prod`: `APP_ENV=production`, `LLM_PROVIDER=openrouter`, `EMBEDDINGS_PROVIDER=local` y las cuatro flags en `false`.
- `api-staging`: `APP_ENV=staging`, `LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=fake` y las cuatro flags en `false`.

`OPENROUTER_API_KEY_DEMO` no se declara en el blueprint. Con las flags apagadas no hace falta y el arranque no falla por su ausencia. Las claves de proveedor se cargan en el panel cuando una slice las necesite. El blueprint no contiene secretos, claves ni connection strings.

La rama `staging` se crea desde `main` y avanza solo por fast-forward desde `main`. Vercel publica la web de staging como preview de esa rama y Render despliega `api-staging` al recibir push. Neon mantiene las ramas separadas para que staging y `evals:real` no toquen los datos de producción.

### Deploy de humo y W2

La configuración de cuentas, branch protection, settings de seguridad, variables de panel y servicios se hace en W2. Es un paso humano posterior al merge de `fundaciones` y previo al smoke. Antes del smoke, los logs del build de Render tienen que mostrar que `npm run db:deploy` aplicó la migración o informó que no hay migraciones pendientes. El smoke corre con las flags apagadas y sin claves de proveedor:

- `GET /health` en staging y producción responde 200 con `{ "db": "ok", "pgvector": true }`.
- `GET /api/status` en ambos ambientes devuelve `{ "generationEnabled": false, "demoKeyEnabled": false, "byokEnabled": false }`.
- El log JSON de `/health` en staging muestra solo campos de la allowlist.
- La portada web carga en staging y producción.

Si Render está despertando, el smoke espera hasta 90 segundos y reintenta. Las salidas de `curl`, el log JSON y las capturas se guardan en `verification/evidence/fundaciones/` sin secretos.

### Cold start de Render Free

Render Free duerme el servicio después de un período de inactividad y el primer request despierta el proceso. El cold start se acepta como parte del plan gratuito. La web muestra un estado de carga amigable y el flujo de Generación tiene un mensaje de "despertando" cuando la API tarda en responder.

No se agrega keep-alive preventivo. La mitigación entra solo si la medición del flujo completo en producción rompe el KR de menos de 2 minutos. Si eso pasa, se registra el cambio en este ADR con una de dos opciones: keep-alive diurno con un monitor gratuito cada 10 minutos durante una ventana de unas 16 horas, unas 480 de las 750 horas gratuitas de Render, o mover la API a un servicio gratuito sin sleep. La primera opción se anota en el tablero.

### Rollback

El rollback de una capacidad se hace apagando su flag en el panel de Render o en el blueprint, sin desplegar código. `GENERATION_ENABLED=false` apaga toda la Generación. `DEMO_KEY_ENABLED=false` y `BYOK_ENABLED=false` apagan los caminos correspondientes. Las flags ya están en `false` en staging y producción durante `fundaciones`.

El rollback de un deploy se hace revirtiendo el merge en la rama correspondiente o redesplegando un commit anterior desde el panel. En producción, el deploy de humo no habilita ninguna función sensible. La ingesta admin queda siempre apagada en producción.

## Consecuencias

- El costo mensual de web, API y base es USD 0 en los planes gratuitos.
- La API y la base pueden dormir o arrancar en frío. La primera request puede tardar más que en un plan pago. El KR de menos de 2 minutos se mide antes de decidir una mitigación.
- Hay dos servicios de API en Render Free y un servicio de web en Vercel Hobby. Los límites de cada plan gratuito pueden cambiar y se revisan si el uso crece.
- Las ramas de Neon separan staging, producción y evaluaciones. Un error en staging no modifica la base de producción, aunque todas dependen del mismo proyecto de Neon y de los límites del plan gratuito.
- Los secretos y las connection strings viven en los paneles de Render, Vercel y Neon, no en el repo. `render.yaml` solo declara nombres y valores no sensibles.
- El deploy depende de pasos humanos de W2. Hasta que se ejecuten, el repo tiene el blueprint y la documentación, pero no los servicios conectados.
- El smoke con flags apagadas prueba que la app arranca sin claves de proveedor y que `/health` valida base y `pgvector` en los dos ambientes.
- El rollback por flags es inmediato dentro del panel. El rollback de código depende de la rama y del redeploy automático de Vercel y Render.

## Alternativas consideradas

- **Render para todo, incluida la web.** Ahorra un proveedor, pero Vercel Hobby maneja Next.js y previews por rama con menos configuración. Render Free para la API ya está fijado por el blueprint.
- **API serverless en Vercel Functions.** Prisma con `pgvector`, procesos de Generación largos y rate limit en memoria encajan mal con funciones efímeras. Además cambiaría la arquitectura ya aprobada.
- **Planes pagos de Render, Railway o Fly.io.** Eliminan el cold start, pero rompen el presupuesto de USD 0.
- **Un solo ambiente sin staging.** Ahorra configuración, pero impide probar el flujo con Proveedores falsos y verificar el deploy antes de producción. La rama `staging` del repo y la rama `staging` de Neon existen para eso.
- **Supabase u otro PostgreSQL gestionado.** Puede servir, pero el contrato del proyecto ya fija Neon Free con ramas `main`, `staging` y `eval`. Cambiar de proveedor no aporta una ventaja que justifique la migración.
- **Mitigar el cold start desde el día uno con keep-alive.** Consume horas gratuitas y agrega un monitor antes de medir el problema. La decisión es medir y mitigar solo si se rompe el KR.
