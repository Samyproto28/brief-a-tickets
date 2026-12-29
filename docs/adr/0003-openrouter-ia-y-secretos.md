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
- **Estado:** decisión de modelo, runtime y artefacto registrada con hashes reales. El primer benchmark real del 2026-12-29 en Render Free falló solo por RSS pico: 447.73 MB > 400 MB. El dueño aprobó solo la opción A del fallback, implementada en `c225f5d` con los mismos modelo, revisión, hashes, dimensión, contratos y umbrales; su rerun real del 2026-12-29 en Render Free falló ambos umbrales (`peakRssMb=422.06` MB > 400 MB y `loadAndFirstEmbeddingMs=33402.74` ms > 30000 ms). La opción A2 quedó implementada en código: el benchmark se compila con `npm run build` y se ejecuta con Node sobre `dist` (`node dist/embeddings/benchmark-embeddings-model.js`, sin `tsx`), con el mismo modelo, revisión, hashes, dimensión, contratos, umbrales y `sessionOptions`; el rerun real de A2 está pendiente. El ticket 01 sigue `Status: ready-for-agent` y no se declaran umbrales cumplidos ni se desbloquean migración o embeddings.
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
- **Carga y runtime:** `LocalEmbeddingsProvider` aplica prefijos E5 y valida dimensión 384 y valores finitos; `LazyLocalModelLoader` memoiza una promesa singleton (un fallo no deja promesa resuelta y se reintenta), carga el pipeline de forma perezosa y verifica presencia y hashes de la caché antes de importar `@huggingface/transformers`. La importación dinámica configura `allowRemoteModels=false`, `local_files_only=true` y sin caché de red. La opción A del fallback, aprobada por el dueño, pasa `session_options` al `pipeline` con `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false` y `enableMemPattern: false`, sin `graphOptimizationLevel`; mantiene el mismo modelo, revisión, hashes, dimensión, contratos y umbrales. El cableado a la app y la prueba HTTP de `/health` y `/api/status` con `EMBEDDINGS_PROVIDER=local` corresponden al ticket 05 y no se declaran hechos acá.
- **Presupuesto y benchmark:** `npm run embeddings:bench -w apps/api` es opt-in, ejecuta el benchmark compilado con Node sobre `dist` (`node dist/embeddings/benchmark-embeddings-model.js`, requiere `npm run build` previo y no usa `tsx`, para que su runtime coincida con el de producción), mide RSS del SO (`VmHWM` de `/proc/self/status` y `process.memoryUsage().rss`) y tiempo desde el inicio de la carga hasta el primer embedding, verifica dimensión 384, L2, prefijos E5 y determinismo, e imprime JSON saneado con `sessionOptions` para trazar la opción A ejecutada. Falla con exit code distinto de cero si el RSS pico supera 400 MB o si carga + primer embedding supera 30 s.
- **Mediciones reales y persistencia build→runtime (2026-12-29):** en Render Free real temporal, 0.1 CPU y 512 MB, commit `7583a3c`, el build terminó con éxito y el fetch dejó el artefacto. El benchmark en runtime falló con `passed=false` y exit code 1 solo por RSS pico: `peakRssMb=447.73` MB y `vmHwmMb=447.73` MB contra `maxPeakRssMb=400` MB, 47.73 MB sobre el umbral. El tiempo pasó: `loadAndFirstEmbeddingMs=25599.64` ms contra `maxLoadAndFirstEmbeddingMs=30000` ms. `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` dieron `true`. El benchmark en runtime verificó los hashes de los 5 archivos del manifiesto. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto del build estuvo presente y verificó en runtime, sin afirmar más allá de eso. La evidencia está en `verification/evidence/nucleo-rag/local-model-benchmark-failed.json` y `verification/evidence/nucleo-rag/render-free-fetch-build-startup.log`. El ticket 01 sigue en `Status: ready-for-agent` y no se marca `done`; no se desbloquean los tickets 02 a 14 ni se mergea a `main` sin decisión del dueño.
- **Rerun real de la opción A (2026-12-29):** en `nucleo-rag-bench-tmp`, Render Free real temporal de 0.1 CPU y 512 MB, commit `c225f5d`, el build terminó con éxito y el fetch descargó y verificó los 5 archivos. El benchmark en runtime falló con `passed=false` y exit code 1 porque falló ambos umbrales: `peakRssMb=422.06` MB y `vmHwmMb=422.06` MB contra `maxPeakRssMb=400` MB, 22.06 MB sobre el umbral; `loadAndFirstEmbeddingMs=33402.74` ms contra `maxLoadAndFirstEmbeddingMs=30000` ms, 3402.74 ms sobre el umbral. Ejecutó `sessionOptions` con los cinco valores exactos de la opción A (`executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`), sin `graphOptimizationLevel`. `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` dieron `true`. Como el benchmark salió con exit code 1, `npm start` no llegó a ejecutarse en ese intento. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto del build estuvo presente y verificó en runtime, sin afirmar más allá de eso. La evidencia está en `verification/evidence/nucleo-rag/local-model-benchmark-option-a-failed.json` y `verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a.log`. El ticket 01 sigue en `Status: ready-for-agent`, no se marca `done` y no se desbloquean los tickets 02 a 14 ni se mergea a `main` sin decisión del dueño.
- **Alcance de esta actualización:** solo el ticket 01 de `nucleo-rag` (modelo, artefacto, caché, loader y benchmark). No declara implementados ni activos controles de ingesta admin, Generación, verificador de citas, inyección de prompt, SQL de recuperación, rate limit, topes ni BYOK.

### Resultado real del benchmark y fallback: opción A ejecutada y fallida; A2 implementada

No se cambió modelo, dimensión, umbral ni contrato. El dueño aprobó solo la opción A, que quedó implementada en `c225f5d` y se ejecutó en el rerun real del 2026-12-29 en Render Free; el rerun falló ambos umbrales y no se desbloquean migración ni embeddings. La opción A2 quedó implementada en código: el benchmark se compila con `npm run build` y se ejecuta con Node sobre `dist` (`node dist/embeddings/benchmark-embeddings-model.js`, sin `tsx`), con el mismo modelo, revisión, hashes, dimensión, contratos, umbrales y `sessionOptions`, alineando su runtime con el de producción; el rerun real de A2 en Render Free está pendiente y no se afirma que pase los umbrales. Las opciones B, C y D no están aprobadas ni implementadas y siguen pendientes. Las opciones están documentadas con el mismo detalle en `.scratch/nucleo-rag/architecture.md`; la checklist del rerun de A2 está en `verification/evidence/nucleo-rag/render-free-rerun-option-a.md`.

| Opción                                                                                    | Impacto                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Riesgo                                                                                                                                                               | Recomendación                                                                                                                               |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Optimización de memoria de ONNX Runtime con el mismo modelo, artefacto y dimensión 384 | **Rerun ejecutado y fallido; A2 implementada.** `@huggingface/transformers` `3.8.1` recibe `session_options` en `pipeline` con `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`; sin `graphOptimizationLevel` en este primer intento. El rerun real del 2026-12-29 en `nucleo-rag-bench-tmp` con `c225f5d` falló ambos umbrales: `peakRssMb=422.06` MB > 400 MB (22.06 MB sobre) y `loadAndFirstEmbeddingMs=33402.74` ms > 30000 ms (3402.74 ms sobre). A2 alinea el runtime del benchmark con producción compilándolo con Node sobre `dist` (sin `tsx`), con el mismo modelo, revisión, hashes, dimensión, contratos, umbrales y `sessionOptions`; rerun A2 pendiente.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | A no alcanzó; A2 busca descontar el overhead de `tsx` (~15.5 MB de RSS base en medición local sin modelo) sin cambiar el modelo. Requiere rerun real en Render Free. | Implementada A2; falta rerun real de A2 en Render Free. No garantizada.                                                                     |
| B. Cambio de modelo o cuantización                                                        | `Xenova/multilingual-e5-small` en revisión `761b726dd34fb83930e26aab4e9ac3899aa1fa78` ya usa q8/quantized de 118308185 bytes. Las variantes publicadas q4 (aproximadamente 399 MB), q4f16 (aproximadamente 205 MB), fp16 (aproximadamente 235 MB) y bnb4 (aproximadamente 379 MB) son más grandes, así que q4 no es ahorro de memoria. Si A2 no alcanza, evaluar un modelo multilingüe más chico de 384 dimensiones con artefacto ONNX int8. Candidato a verificar, no decidido: repositorio oficial de Hugging Face `ibm-granite/granite-embedding-97m-multilingual-r2` (Apache-2.0, 384 dimensiones), con archivo ONNX int8 `onnx/model_quint8_avx2.onnx` de 98,247,878 bytes (~98 MB) y `tokenizer.json` de 25,301,672 bytes (~25 MB), frente a `onnx/model_quantized.onnx` de 118,308,185 bytes y `tokenizer.json` de 17,082,730 bytes del E5 q8 actual. El artefacto total del candidato es solo ~12 MB más chico y no hay medición de RSS, así que no se afirma que vaya a pasar el umbral. Requiere verificar compatibilidad con `@huggingface/transformers` `3.8.1` (arquitectura ModernBERT, pooling/prefijos y tokenizer), fijar revisión, hashes y licencia, y correr benchmark real. Si mantiene 384 dimensiones, conserva esquema y contratos, pero cambia manifiesto, fetch, artefacto y calidad, y exige evals. | Ganancia de RSS no medida. Calidad y runtime distintos.                                                                                                              | Pendiente de decisión; solo después del rerun de A2 y con benchmark real.                                                                   |
| C. Ajuste de dimensión o contratos                                                        | Si un modelo nuevo tiene otra dimensión o se trunca, hay que cambiar `EMBEDDING_DIMENSION`, migración `vector(n)`, repositorio, contratos, tests, reingesta y evals. La dimensión del vector es despreciable frente al RSS de carga del modelo, así que no resuelve por sí sola el fallo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Alto impacto y riesgo; cambia alcance, esquema y datos.                                                                                                              | Pendiente de decisión; no usarla como arreglo de memoria. Solo si el modelo elegido la exige y el dueño aprueba el cambio de alcance y ADR. |
| D. Alternativas de runtime o deploy                                                       | WASM u otro runtime, sidecar o cambiar de plan o servicio. Mayor complejidad y posible contradicción con Render Free, presupuesto USD 0 y ADR-0004.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Alto; cambia arquitectura y operación.                                                                                                                               | Pendiente de decisión; no recomendada antes del rerun de A2 o B. Requiere decisión y ADR del dueño.                                         |

Decisiones necesarias del dueño:

- Ejecutar el rerun real de A2 en Render Free, incluida la reutilización del servicio temporal si sigue existiendo o el acceso a los logs.
- Elegir B si el rerun de A2 no alcanza los umbrales.
- Aprobar cualquier cambio de modelo, dimensión, contrato o umbral antes de implementarlo.
- No implementar B, C ni D sin aprobación.

## Menciones diferidas de `WORKFLOW.md`

Este ADR y los ajustes de `fundaciones` alinean §1.2, §3.1, §7.3 (W1, W2 y W3), §7.5 y §11.5. Las siguientes menciones técnicas quedan anotadas para `nucleo-rag` y `evals`:

- **§10.2 y su prompt de planificación:** todavía describen un adaptador de embeddings de OpenRouter, `EMBEDDINGS_MODEL`, `FakeEmbeddingProvider` de 1536 dimensiones y `vector(1536)` con índice HNSW. En `nucleo-rag` se ajustan al puerto `EmbeddingsProvider` con implementaciones `fake` y `local`, un único adapter LLM de OpenRouter, el modelo y runtime local, las dimensiones vectoriales, la memoria y el cold start en Render Free y la dimensión del vector en la migración.
- **§10.3 y ADR-0006:** todavía mencionan `EMBEDDINGS_MODEL` y costo de embeddings en la calibración. En `evals` se registra el modelo local de embeddings, su dimensión y costo cero, y se calibra chunk, top-k y modelo LLM respetando los límites de modelos free.
- **§11.6:** todavía asume `EMBEDDINGS_PRICE_PER_MTOK`, embeddings pagos y límites de crédito de USD 5. En `nucleo-rag` y `evals` se ajustan topes, precios y kill switches para embeddings de costo cero y presupuesto USD 0, y se reconcilia el tope diario de demo con los límites del modelo free.
- **§14:** la fila de troubleshooting de embeddings de OpenRouter y dimensión distinta corresponde al proveedor pago anterior. En `nucleo-rag` se reemplaza por la guía de fallas y cambio de dimensión de los embeddings locales.
- **§10.4 y §10.6:** la contabilidad de `flujo-demo` todavía incluye `EMBEDDINGS_PRICE_PER_MTOK`. El prompt de operación de `lanzamiento` todavía nombra `OPENROUTER_API_KEY_EMBEDDINGS`, `EMBEDDINGS_MODEL` y `EMBEDDINGS_PROVIDER en openrouter`. Se ajustan en su slice con la implementación validada de `nucleo-rag` y las decisiones de `evals`.
- Las demás menciones de límite de crédito de USD 5 en secciones técnicas diferidas (§10.2, §10.3, §10.4, §11.2 y §11.6) se revisan junto con los topes y el presupuesto en `nucleo-rag` y `evals`.
