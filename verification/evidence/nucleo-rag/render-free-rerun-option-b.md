# Rerun del benchmark en Render Free — opción B (modelo Granite)

- **Estado:** opción B aprobada por el dueño y ejecutada en Render Free el 2026-12-29 en `nucleo-rag-bench-tmp` con el commit `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303`; benchmark real con `passed=true`; evidencia guardada y aprobada.
- **Rama:** `slice/nucleo-rag`.
- **Fecha:** 2026-12-29.
- **Alcance:** solo la opción B del fallback del ticket 01 de `nucleo-rag`: reemplaza el modelo local por `ibm-granite/granite-embedding-97m-multilingual-r2` manteniendo dimensión 384, contratos, esquema `vector(384)`, umbrales 400 MB / 30000 ms, los seis `sessionOptions` de A4 y el benchmark compilado con Node sobre `dist` sin `tsx`. No se cambiaron umbrales, dimensión, contratos ni migración.
- **Contexto:** A, A2, A3 y A4 se ejecutaron y fallaron en Render Free con el modelo histórico `Xenova/multilingual-e5-small` (A4 con el commit `097f3bc` falló solo por RSS pico: `peakRssMb=402.96` MB > 400 MB y `loadAndFirstEmbeddingMs=23893.34` ms <= 30000 ms). A no puede cumplir los umbrales sin cambiar de modelo. Ver [render-free-rerun-option-a.md](render-free-rerun-option-a.md). El rerun de B con el modelo Granite se ejecutó después el 2026-12-29 en Render Free y pasó los umbrales.

## Modelo y compatibilidad

- Modelo: `ibm-granite/granite-embedding-97m-multilingual-r2`.
- Revisión fijada: `d0638e6c9b1f30388df3fd3187951b547c422883`.
- Licencia: `Apache-2.0` (`cardData.license = apache-2.0` en Hugging Face).
- Arquitectura: ModernBERT (`ModernBertModel`), máximo 32768 tokens, tokenizer de ~180K tokens, 384 dimensiones, cuantización q8, pooling CLS (`1_Pooling/config.json` con `pooling_mode_cls_token=true`) y normalización L2.
- Prefijos: ninguno. `config_sentence_transformers.json` tiene prompts query/document vacíos; no se aplican `query: ` ni `passage: ` ni prefijos E5.
- ONNX: el archivo publicado en Hugging Face es `onnx/model_quint8_avx2.onnx` (98,247,878 bytes) y se descarga desde ese `path` fuente, pero se escribe y verifica en la caché local como `onnx/model_quantized.onnx` (`cachePath`), porque `@huggingface/transformers` `3.8.1` mapea `dtype: "q8"` al sufijo `_quantized`. La verificación estática de `3.8.1` confirma soporte de `ModernBertModel` como modelo encoder-only y `pooling: "cls"` en el pipeline `feature-extraction`; el rerun real en Render Free verificó `architecture: "ModernBertModel"`, `pooling: "cls"`, dimensión 384 y validación L2.

## Manifiesto fijado (7 archivos, 123565093 bytes)

| Archivo fuente (`path`)             | Archivo en caché (`cachePath`)      | Bytes    | SHA-256                                                            |
| ----------------------------------- | ----------------------------------- | -------- | ------------------------------------------------------------------ |
| `1_Pooling/config.json`             | `1_Pooling/config.json`             | 313      | `8bc5c9a40814fcf48d2fbe7cfeff4bee6736c3c2a823ba0ce098985c59d12ab7` |
| `config.json`                       | `config.json`                       | 1216     | `de948b0bdc6f356afad7a84b276d8dd7e7fe10fb9add1bb5e610621c28e41ebc` |
| `config_sentence_transformers.json` | `config_sentence_transformers.json` | 283      | `93a59cbc7d82a47a7148719d9b21c0f2f111121e495b3918143184f4cd0ea25e` |
| `onnx/model_quint8_avx2.onnx`       | `onnx/model_quantized.onnx`         | 98247878 | `a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e` |
| `special_tokens_map.json`           | `special_tokens_map.json`           | 871      | `013787ee251ff611722479197c00853b62113ad303cb0a36524231783c676c69` |
| `tokenizer.json`                    | `tokenizer.json`                    | 25301672 | `4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f` |
| `tokenizer_config.json`             | `tokenizer_config.json`             | 12860    | `6ed69389e30a8ecabfce2f9ebcdf0c908b34056f24d994340f2f216521c057d5` |

## Configuración del benchmark

- Umbrales sin cambios: RSS pico <= 400 MB y carga + primer embedding <= 30000 ms. `passed` exige además dimensión 384, L2, `noPrefixesVerified` y determinismo.
- `sessionOptions` sin cambios (los seis de A4): `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`, `graphOptimizationLevel: "disabled"`.
- Benchmark compilado con Node sobre `dist`: `node dist/embeddings/benchmark-embeddings-model.js` (sin `tsx`), script `npm run embeddings:bench -w @brief-a-tickets/api`. Requiere `npm run build` previo en el build command.
- El benchmark imprime JSON con `model`, `revision`, `architecture` (`ModernBertModel`), `pooling` (`cls`), `dimension` (384), `quantization` (`q8`), `sessionOptions` (seis valores A4), `license` (`Apache-2.0`), `hashesVerified`, `files` con `path` y `cachePath`, `baselineProcessRssMb`, `peakRssMb`, `peakRssBytes`, `vmHwmMb`, `processRssMb`, `memorySource`, `loadAndFirstEmbeddingMs`, `dimensionVerified`, `normalizedL2`, `noPrefixesVerified` (no `prefixesVerified`), `deterministic`, `thresholds` (`maxPeakRssMb: 400`, `maxLoadAndFirstEmbeddingMs: 30000`) y `passed`.
- Checks locales previos: [option-b-local-checks.txt](option-b-local-checks.txt).

## Antes del rerun B

- [x] Desplegar la rama `slice/nucleo-rag` en el commit que incluye la opción B y anotar el SHA real desplegado en la evidencia: desplegado `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303` en `nucleo-rag-bench-tmp`.
- [x] Usar un servicio Render Free temporal de 0.1 CPU y 512 MB: se usó `nucleo-rag-bench-tmp` con el build command mínimo que incluye contratos, API y fetch (`npm ci --include=dev && npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api && npm run embeddings:fetch -w @brief-a-tickets/api`, sin `db:deploy`).
- [x] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y las variables de entorno existentes del servicio; los logs entregados no contienen secretos.
- [x] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.

## Durante el rerun B

- [x] Confirmar en los logs de build que se ejecutó `npm run build -w @brief-a-tickets/api` y que el fetch descargó y verificó los 7 archivos del manifiesto (`downloaded=true`), con `cacheDir` `/opt/render/project/src/apps/api/.cache/embeddings`, mostrando `path` `onnx/model_quint8_avx2.onnx` y `cachePath` `onnx/model_quantized.onnx`.
- [x] Confirmar que los logs muestran `node dist/embeddings/benchmark-embeddings-model.js` y ninguna invocación de `tsx` para `embeddings:bench`.
- [x] Confirmar que el JSON del benchmark incluye el modelo Granite, la revisión `d0638e6c9b1f30388df3fd3187951b547c422883`, arquitectura `ModernBertModel`, pooling `cls`, dimensión 384, cuantización `q8`, licencia `Apache-2.0`, `hashesVerified`, `dimensionVerified`, `normalizedL2`, `noPrefixesVerified` y `deterministic` en `true`, `sessionOptions` con los seis valores A4 y los umbrales 400 MB / 30000 ms.
- [x] Registrar el resultado del benchmark y si `npm start` llegó a ejecutarse: `passed=true`; el encadenado `&&` continuó con `npm start`, que ejecutó `node dist/main.js`; servicio live y `GET /api/status` 200 (los logs no imprimen un exit code numérico separado).

## Guardar la evidencia real del rerun B

- [x] El benchmark pasó: se guardó el JSON real completo en [local-model-benchmark.json](local-model-benchmark.json) con `passed=true`. No se editaron umbrales ni se inventaron valores; las métricas se registran solo a partir de ese JSON.
- [x] El caso de fallo no aplica: el benchmark de B pasó con `passed=true`; no existe `local-model-benchmark-option-b-failed.json`.
- [x] Se copió en [render-free-fetch-build-startup-option-b.log](render-free-fetch-build-startup-option-b.log) el bloque del build/fetch con los 7 archivos y hashes verificados (`downloaded=true`), la línea del comando de arranque y el JSON completo del benchmark.
- [x] El benchmark se ejecutó con `node dist/embeddings/benchmark-embeddings-model.js` sin `tsx` y `npm start` llegó a ejecutarse con `npm start -w @brief-a-tickets/api` (`node dist/main.js`); servicio live y `GET /api/status` 200.
- [x] Log saneado guardado en [render-free-fetch-build-startup-option-b.log](render-free-fetch-build-startup-option-b.log) (la excepción `!verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-b.log` ya está en `.gitignore`).
- [x] Log saneado antes de guardarlo: sin secretos, claves, connection strings ni datos sensibles; los logs entregados no incluyen ID de instancia ni secretos.

## Resultado real del rerun B (2026-12-29)

- **Entorno y commit:** Render Free temporal `nucleo-rag-bench-tmp`, 0.1 CPU y 512 MB, commit `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303` en `slice/nucleo-rag`.
- **Fetch en build:** el build ejecutó `npm ci --include=dev && npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api && npm run embeddings:fetch -w @brief-a-tickets/api`; `npm run embeddings:fetch` descargó y verificó los 7 archivos con `downloaded=true` en `/opt/render/project/src/apps/api/.cache/embeddings`, incluido `path` `onnx/model_quint8_avx2.onnx` → `cachePath` `onnx/model_quantized.onnx`.
- **Build:** `npm ci` terminó sin vulnerabilidades, `contracts` y `api` compilaron, el build subió y terminó con `Build successful 🎉`.
- **Benchmark:** el start command ejecutó `npm run embeddings:bench -w @brief-a-tickets/api`, que corrió `node dist/embeddings/benchmark-embeddings-model.js` sin `tsx`. El JSON real está en [local-model-benchmark.json](local-model-benchmark.json):
  - Modelo `ibm-granite/granite-embedding-97m-multilingual-r2`, revisión `d0638e6c9b1f30388df3fd3187951b547c422883`, arquitectura `ModernBertModel`, pooling `cls`, dimensión 384, cuantización `q8`, licencia `Apache-2.0`, `hashesVerified=true`.
  - Los 7 archivos del manifiesto con `path` y `cachePath` (incluido `onnx/model_quint8_avx2.onnx` → `onnx/model_quantized.onnx`).
  - `sessionOptions` con los seis valores de A4: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`, `graphOptimizationLevel: "disabled"`.
  - `baselineProcessRssMb=50.94`, `peakRssMb=391.27` <= 400 (margen 8.73 MB), `peakRssBytes=410271744`, `vmHwmMb=391.27`, `processRssMb=384.89`, `memorySource: "VmHWM+process.memoryUsage.rss"`.
  - `loadAndFirstEmbeddingMs=17898.88` <= 30000 (margen 12101.12 ms).
  - `dimensionVerified=true`, `normalizedL2=true`, `noPrefixesVerified=true`, `deterministic=true`.
  - `thresholds`: `maxPeakRssMb=400`, `maxLoadAndFirstEmbeddingMs=30000`; `passed=true`.
- **Arranque y estado:** tras el benchmark, el encadenado `&&` ejecutó `npm start -w @brief-a-tickets/api`, que corrió `node dist/main.js`. El servicio quedó live y los logs muestran `GET /api/status` con `statusCode=200` (incluidos los health checks posteriores) y `HEAD /`/`GET /` con 404 esperados.
- **Persistencia build→runtime:** el fetch corrió durante el build y el runtime verificó los hashes de los 7 archivos desde la caché local con `hashesVerified=true`. Los logs entregados no incluyen una captura separada de tráfico de red, así que la evidencia respalda que el artefacto del build estuvo presente y verificó en runtime, sin afirmar ausencia total de red más allá de lo que muestran los logs.
- **Evidencia:** [local-model-benchmark.json](local-model-benchmark.json) y [render-free-fetch-build-startup-option-b.log](render-free-fetch-build-startup-option-b.log).
- **Estado del ticket:** con B aprobada y su benchmark real `passed=true`, el ticket 01 pasó a `Status: done`; el ticket 02 quedó habilitado como siguiente según dependencias (`Status: ready-for-agent`). Los tickets 02 a 14 siguen sin implementar, G2 no está alcanzado y no se mergea a `main` en este cierre. Las evaluaciones de calidad no están hechas y quedan para la slice `evals`. C y D no son necesarias ni están aprobadas.

## Límite de este archivo

No agregar métricas estimadas ni resultados de ejemplo. El resultado real de B está en [local-model-benchmark.json](local-model-benchmark.json) y [render-free-fetch-build-startup-option-b.log](render-free-fetch-build-startup-option-b.log): `passed=true`, RSS pico 391.27 MB <= 400 MB y carga + primer embedding 17898.88 ms <= 30000 ms. Las opciones A, A2, A3 y A4 están agotadas y fallidas con el modelo histórico E5 y su evidencia histórica se conserva en [render-free-rerun-option-a.md](render-free-rerun-option-a.md). Los umbrales siguen en 400 MB y 30000 ms; cualquier cambio requiere decisión del dueño. El ticket 01 quedó `Status: done`, el ticket 02 es el siguiente (`Status: ready-for-agent`) y G2 sigue pendiente; las evaluaciones de calidad quedan para la slice `evals`.
