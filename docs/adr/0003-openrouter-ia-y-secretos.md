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

## Actualización `nucleo-rag` — ticket 01 (modelo local, artefacto y benchmark)

- **Fecha:** 2026-12-29
- **Estado:** decisión de modelo, runtime y artefacto registrada con hashes reales; la medición de memoria/cold start y la prueba de persistencia build→runtime en Render Free quedan pendientes de evidencia real en `verification/evidence/nucleo-rag/`. No se declaran umbrales cumplidos hasta ejecutar el benchmark.
- **Modelo:** `Xenova/multilingual-e5-small`, export ONNX q8 (`onnx/model_quantized.onnx`) de 384 dimensiones, máximo 512 tokens, multilingüe con español. Modelo base `intfloat/multilingual-e5-small` con licencia MIT verificada en Hugging Face (`cardData.license = mit`); la conversión ONNX de `Xenova` desciende de ese modelo base.
- **Runtime:** `@huggingface/transformers` `3.8.1` (Apache-2.0) con `onnxruntime-node` `1.21.0` (MIT) y `onnxruntime-web` (MIT) sobre ONNX Runtime Node CPU; pooling medio, normalización L2 y prefijos E5 `query: ` / `passage: `. `sharp` `0.35.6` (Apache-2.0) y `tar` `8.2.3` (BlueOak-1.0.0) quedan fijados por overrides del lockfile para no introducir avisos de seguridad en dependencias de runtime. CI y `render.yaml` fijan `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` para que la instalación use el binario CPU incluido y no descargue binarios CUDA.
- **Revisión fijada:** `761b726dd34fb83930e26aab4e9ac3899aa1fa78`.
- **Manifiesto versionado:** `apps/api/src/embeddings/local-model-manifest.ts`. Archivos, tamaños y SHA-256:

| Archivo                     | Bytes     | SHA-256                                                            |
| --------------------------- | --------- | ------------------------------------------------------------------ |
| `config.json`               | 658       | `cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1` |
| `onnx/model_quantized.onnx` | 118308185 | `f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193` |
| `special_tokens_map.json`   | 167       | `d05497f1da52c5e09554c0cd874037a083e1dc1b9cfd48034d1c717f1afc07a7` |
| `tokenizer.json`            | 17082730  | `0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39` |
| `tokenizer_config.json`     | 443       | `a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b` |

- **Fetch y caché:** `npm run embeddings:fetch -w apps/api` es el único descargador: usa HTTPS y solo dominios de Hugging Face, verifica tamaño y SHA-256 por archivo, escribe de forma atómica en `apps/api/.cache/embeddings/` (ignorada por git con `.cache/`) y no vuelve a descargar archivos que ya verifican. `render.yaml` lo ejecuta solo en el build de `api-prod`; `api-staging` sigue con proveedores falsos sin descarga. Ni `npm run build`, ni CI, ni `npm test`, ni el runtime descargan el modelo.
- **Carga y runtime:** `LocalEmbeddingsProvider` aplica prefijos E5 y valida dimensión 384 y valores finitos; `LazyLocalModelLoader` memoiza una promesa singleton (un fallo no deja promesa resuelta y se reintenta), carga el pipeline de forma perezosa y verifica presencia y hashes de la caché antes de importar `@huggingface/transformers`. La importación dinámica configura `allowRemoteModels=false`, `local_files_only=true` y sin caché de red. El cableado a la app y la prueba HTTP de `/health` y `/api/status` con `EMBEDDINGS_PROVIDER=local` corresponden al ticket 05 y no se declaran hechos acá.
- **Presupuesto y benchmark:** `npm run embeddings:bench -w apps/api` es opt-in, mide RSS del SO (`VmHWM` de `/proc/self/status` y `process.memoryUsage().rss`) y tiempo desde el inicio de la carga hasta el primer embedding, verifica dimensión 384, L2, prefijos E5 y determinismo, e imprime JSON saneado. Falla con exit code distinto de cero si el RSS pico supera 400 MB o si carga + primer embedding supera 30 s.
- **Mediciones reales y persistencia build→runtime:** **pendientes**. Deben obtenerse en Render Free real o un entorno equivalente de 0.1 CPU y 512 MB, con el fetch ejecutado en el build, la caché presente en el runtime sin red y la salida guardada en `verification/evidence/nucleo-rag/local-model-benchmark.json`. Si el benchmark no cumple los umbrales o no se demuestra la persistencia, este ticket se detiene, se documenta el fallback acá y en `.scratch/nucleo-rag/architecture.md`, y no se desbloquea la migración `vector(384)` ni ningún ticket de embeddings sin decisión del dueño y ajuste de modelo/dimensión.
- **Alcance de esta actualización:** solo el ticket 01 de `nucleo-rag` (modelo, artefacto, caché, loader y benchmark). No declara implementados ni activos controles de ingesta admin, Generación, verificador de citas, inyección de prompt, SQL de recuperación, rate limit, topes ni BYOK.

## Menciones diferidas de `WORKFLOW.md`

Este ADR y los ajustes de `fundaciones` alinean §1.2, §3.1, §7.3 (W1, W2 y W3), §7.5 y §11.5. Las siguientes menciones técnicas quedan anotadas para `nucleo-rag` y `evals`:

- **§10.2 y su prompt de planificación:** todavía describen un adaptador de embeddings de OpenRouter, `EMBEDDINGS_MODEL`, `FakeEmbeddingProvider` de 1536 dimensiones y `vector(1536)` con índice HNSW. En `nucleo-rag` se ajustan al puerto `EmbeddingsProvider` con implementaciones `fake` y `local`, un único adapter LLM de OpenRouter, el modelo y runtime local, las dimensiones vectoriales, la memoria y el cold start en Render Free y la dimensión del vector en la migración.
- **§10.3 y ADR-0006:** todavía mencionan `EMBEDDINGS_MODEL` y costo de embeddings en la calibración. En `evals` se registra el modelo local de embeddings, su dimensión y costo cero, y se calibra chunk, top-k y modelo LLM respetando los límites de modelos free.
- **§11.6:** todavía asume `EMBEDDINGS_PRICE_PER_MTOK`, embeddings pagos y límites de crédito de USD 5. En `nucleo-rag` y `evals` se ajustan topes, precios y kill switches para embeddings de costo cero y presupuesto USD 0, y se reconcilia el tope diario de demo con los límites del modelo free.
- **§14:** la fila de troubleshooting de embeddings de OpenRouter y dimensión distinta corresponde al proveedor pago anterior. En `nucleo-rag` se reemplaza por la guía de fallas y cambio de dimensión de los embeddings locales.
- **§10.4 y §10.6:** la contabilidad de `flujo-demo` todavía incluye `EMBEDDINGS_PRICE_PER_MTOK`. El prompt de operación de `lanzamiento` todavía nombra `OPENROUTER_API_KEY_EMBEDDINGS`, `EMBEDDINGS_MODEL` y `EMBEDDINGS_PROVIDER en openrouter`. Se ajustan en su slice con la implementación validada de `nucleo-rag` y las decisiones de `evals`.
- Las demás menciones de límite de crédito de USD 5 en secciones técnicas diferidas (§10.2, §10.3, §10.4, §11.2 y §11.6) se revisan junto con los topes y el presupuesto en `nucleo-rag` y `evals`.
