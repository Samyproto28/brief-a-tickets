# ADR-0003: OpenRouter para LLM, embeddings de costo cero y secretos

- **Estado:** aceptada
- **Fecha:** 2026-12-28
- **Slice:** `fundaciones`, con validación técnica en `nucleo-rag` y `evals`
- **Relacionados:** ADR-0002, ADR-0004, ADR-0006 (planificada), `WORKFLOW.md` §1.2, §3.1, §7.3, §7.5 y §11.5

## Contexto

El repositorio es público y el dueño fijó el 28-dic-2026 un presupuesto de API de USD 0. No se carga crédito en OpenRouter. La demo pública necesita un LLM para generar tickets y embeddings para RAG con pgvector. Los embeddings pagos de OpenRouter con `openai/text-embedding-3-small` y una clave dedicada `OPENROUTER_API_KEY_EMBEDDINGS` contradicen ese presupuesto.

El MVP mantiene dos caminos de generación, clave demo server-side y BYOK, y un deploy gratuito en Render Free. Los tests y staging no pueden usar red, claves reales ni generar costos.

## Decisión

### Presupuesto y embeddings de costo cero

Los embeddings se generan siempre server-side con costo cero. No se usa una API paga de embeddings. La implementación concreta puede ser un modelo local o ONNX ejecutado en la API. La elección de modelo, runtime, dimensiones vectoriales, memoria y cold start en Render Free se validan en `nucleo-rag`.

No existe la variable `OPENROUTER_API_KEY_EMBEDDINGS`. La configuración de la API no la lee, no la exige y `.env.example` no la incluye. En el camino BYOK también se usan los embeddings server-side de costo cero. La clave del visitante solo autoriza el LLM de esa request.

`EMBEDDINGS_PROVIDER` es un enum de dos valores:

- `fake`: vectorizador determinista, sin red, para tests y staging.
- `local`: implementación de costo cero prevista para producción y dev manual, sujeta a validación en `nucleo-rag`.

`EMBEDDINGS_PROVIDER=openrouter` no es obligatorio y no existe en el contrato de configuración. Cualquier valor fuera de `fake | local` falla la validación al arrancar.

### OpenRouter para LLM

OpenRouter se usa solo para LLM. Cuando se conecte el proveedor real, entra por un único adapter OpenAI-compatible detrás del puerto `LlmProvider`. No se agregan embeddings de OpenRouter al adapter ni un segundo proveedor de LLM en producción.

Las únicas claves OpenRouter del proyecto son:

- `OPENROUTER_API_KEY_DEMO`: clave server-side del camino demo. Se carga en el panel de Render de producción en W3 y en `.env` local si se prueba el proveedor real. Con las flags apagadas no se exige.
- `OPENROUTER_API_KEY_EVALS`: clave separada para el workflow manual `evals-real.yml`. Vive como GitHub Secret del environment `evals` y no es una variable de arranque de la API. La API no la lee.

Ambas claves son distintas y no tienen crédito cargado. El presupuesto de API del proyecto es USD 0.

### Modelo LLM y límites de modelos free

En dev, `LLM_MODEL` queda pinneado en `google/gemma-4-26b-a4b-it:free` hasta que la slice `evals` elija el modelo de producción en ADR-0006. No se usan alias flotantes. El default del esquema de configuración y `.env.example` usan ese mismo valor.

Los modelos free de OpenRouter tienen límites de 50 requests por día y 20 por minuto. Esos límites condicionan la grilla de calibración de `evals` y el tope de generaciones de la demo en `lanzamiento`. Si el modelo free no alcanza los umbrales o cambia su disponibilidad, `evals` prueba otro modelo fijado y lo registra en ADR-0006. El modelo de producción se fija por evidencia de `evals`, no por un alias móvil.

### Proveedores por entorno

| Ambiente     | `LLM_PROVIDER`                           | `EMBEDDINGS_PROVIDER`                                     | `APP_ENV`    | Claves de proveedor                                                                      |
| ------------ | ---------------------------------------- | --------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------- |
| Local        | `fake` por defecto u `openrouter` manual | `fake` por defecto o `local` manual                       | `local`      | `OPENROUTER_API_KEY_DEMO` opcional en `.env`, sin clave de embeddings                    |
| Test         | `fake` obligatorio                       | `fake` obligatorio                                        | `test`       | Ninguna                                                                                  |
| Staging      | `fake`                                   | `fake`                                                    | `staging`    | Ninguna                                                                                  |
| Producción   | `openrouter`                             | `local`                                                   | `production` | `OPENROUTER_API_KEY_DEMO` cuando W3 habilite la demo, sin clave de embeddings            |
| Evals reales | `openrouter`                             | `local`, la misma implementación de costo cero que la API | No aplica    | `OPENROUTER_API_KEY_EVALS` como GitHub Secret del workflow manual, no variable de la API |

Reglas de validación:

- `APP_ENV=production` prohíbe proveedores `fake` de LLM y de embeddings al arrancar.
- `APP_ENV=test` exige proveedores `fake` de LLM y de embeddings.
- Con las cuatro flags (`GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED`, `ADMIN_INGEST_ENABLED`) en `false`, la API arranca y sirve `GET /api/status` sin claves de proveedor.
- `OPENROUTER_API_KEY_DEMO` es opcional y un valor vacío equivale a ausente.
- `OPENROUTER_API_KEY_EVALS` no se lee en la API.

`render.yaml` sigue estas reglas. `api-staging` usa `LLM_PROVIDER=fake` y `EMBEDDINGS_PROVIDER=fake`. `api-prod` usa `LLM_PROVIDER=openrouter` y `EMBEDDINGS_PROVIDER=local`. Las cuatro flags quedan en `false` en ambos servicios. El blueprint no embebe claves.

### Secretos

Los secretos quedan fuera de git, logs, respuestas de error, capturas, evidencia y del chat. Lugares permitidos:

- `.env`, `.env.staging` y `.env.production` locales están ignorados por git. `.env.example` se versiona con placeholders no secretos, flags en `false`, `APP_ENV=local`, `LLM_PROVIDER=fake`, `EMBEDDINGS_PROVIDER=fake`, `LLM_MODEL=google/gemma-4-26b-a4b-it:free` y `OPENROUTER_API_KEY_DEMO=` vacío. No contiene `OPENROUTER_API_KEY_EMBEDDINGS`.
- Los paneles de Render, Vercel y GitHub guardan los valores de deploy. `render.yaml` no contiene secretos y declara `sync: false` para `DATABASE_URL`, `DIRECT_URL` y `WEB_ORIGIN`. W3 carga `OPENROUTER_API_KEY_DEMO` en el panel de Render de producción. `OPENROUTER_API_KEY_EVALS` y `EVAL_DATABASE_URL` viven en GitHub Secrets para el workflow manual de evals.
- La clave BYOK del visitante vive solo en memoria de la pestaña y en el header de esa request. Nunca se guarda en env, base de datos, logs ni git, y nunca se persiste.

Controles de fuga:

- El logger JSON usa una allowlist de campos. Emite una línea por evento con `timestamp`, `level`, `event`, `requestId`, `method`, `path`, `statusCode`, `durationMs` y `code`. No registra headers, body, query, briefs, prompts, respuestas, claves, `DATABASE_URL` ni PII.
- El filtro global de errores devuelve `{ error: { code, message } }` con códigos y mensajes estáticos. No serializa stack, causa, detalles de Prisma, connection strings ni secretos.
- Los errores de validación de configuración exponen solo rutas y mensajes, nunca valores recibidos.
- `secret-scan` en CI usa gitleaks y GitHub mantiene push protection. El repo público no lleva secretos en el historial.

### Configuración y `.env.example`

El esquema Zod de `apps/api/src/config/env.ts` y la plantilla `.env.example` coinciden con esta decisión:

- `APP_ENV` con default `local`.
- `LLM_PROVIDER` con default `fake` y enum `fake | openrouter`.
- `EMBEDDINGS_PROVIDER` con default `fake` y enum `fake | local`.
- `LLM_MODEL` con default `google/gemma-4-26b-a4b-it:free`.
- `OPENROUTER_API_KEY_DEMO` opcional.
- Las cuatro flags con default `false`.
- Sin lectura de `OPENROUTER_API_KEY_EVALS` ni de `OPENROUTER_API_KEY_EMBEDDINGS`.

Los tests de `apps/api/src/config/env.spec.ts` cubren este contrato. Verifican los defaults, el rechazo de `fake` en producción, la obligación de `fake` en `test`, el arranque de producción con `LLM_PROVIDER=openrouter` y `EMBEDDINGS_PROVIDER=local` sin claves, el rechazo de `EMBEDDINGS_PROVIDER=openrouter` y la ausencia total de `OPENROUTER_API_KEY_EMBEDDINGS` en la configuración parseada.

## Consecuencias

- El presupuesto de API queda en USD 0. No hay crédito cargado ni una clave pagada de embeddings que rotar o filtrar.
- Los límites de 50 requests por día y 20 por minuto de los modelos free condicionan `evals` y la demo. Si la demo se agota, BYOK permite seguir según ADR-0002.
- Los embeddings locales pueden sumar memoria y latencia de arranque en Render Free. `nucleo-rag` mide y registra el impacto. Un cambio de modelo o de dimensión requiere migración de la columna `vector`, reingesta del corpus y nuevas evals.
- Los proveedores `fake` deterministas mantienen herméticos los tests y gratuitos staging y CI.
- Si en el futuro hace falta otro proveedor de embeddings, se registra en una actualización de este ADR, se implementa detrás del mismo puerto `EmbeddingsProvider`, se migra la dimensión si cambia y se re-evalúa. No se cambia el modelo en silencio.

## Menciones diferidas de `WORKFLOW.md`

Este ADR y los ajustes de `fundaciones` alinean §1.2, §3.1, §7.3 (W1, W2 y W3), §7.5 y §11.5. Las siguientes menciones técnicas quedan anotadas para `nucleo-rag` y `evals`:

- **§10.2 y su prompt de planificación:** todavía describen un adaptador de embeddings de OpenRouter, `EMBEDDINGS_MODEL`, `FakeEmbeddingProvider` de 1536 dimensiones y `vector(1536)` con índice HNSW. En `nucleo-rag` se ajustan al puerto `EmbeddingsProvider` con implementaciones `fake` y `local`, un único adapter LLM de OpenRouter, el modelo y runtime local, las dimensiones vectoriales, la memoria y el cold start en Render Free y la dimensión del vector en la migración.
- **§10.3 y ADR-0006:** todavía mencionan `EMBEDDINGS_MODEL` y costo de embeddings en la calibración. En `evals` se registra el modelo local de embeddings, su dimensión y costo cero, y se calibra chunk, top-k y modelo LLM respetando los límites de modelos free.
- **§11.6:** todavía asume `EMBEDDINGS_PRICE_PER_MTOK`, embeddings pagos y límites de crédito de USD 5. En `nucleo-rag` y `evals` se ajustan topes, precios y kill switches para embeddings de costo cero y presupuesto USD 0, y se reconcilia el tope diario de demo con los límites del modelo free.
- **§14:** la fila de troubleshooting de embeddings de OpenRouter y dimensión distinta corresponde al proveedor pago anterior. En `nucleo-rag` se reemplaza por la guía de fallas y cambio de dimensión de los embeddings locales.
- **§10.4 y §10.6:** la contabilidad de `flujo-demo` todavía incluye `EMBEDDINGS_PRICE_PER_MTOK`. El prompt de operación de `lanzamiento` todavía nombra `OPENROUTER_API_KEY_EMBEDDINGS`, `EMBEDDINGS_MODEL` y `EMBEDDINGS_PROVIDER en openrouter`. Se ajustan en su slice con la implementación validada de `nucleo-rag` y las decisiones de `evals`.
- Las demás menciones de límite de crédito de USD 5 en secciones técnicas diferidas (§10.2, §10.3, §10.4, §11.2 y §11.6) se revisan junto con los topes y el presupuesto en `nucleo-rag` y `evals`.
