# Reruns del benchmark en Render Free — opciones A, A2, A3 y A4

- **Estado:** el rerun de la opción A se ejecutó el 2026-12-29 en el commit `c225f5d` en `nucleo-rag-bench-tmp` y falló ambos umbrales; el rerun de la opción A2 se ejecutó el 2026-12-29 en el commit `6e30176` en Render Free temporal y falló solo por RSS pico; el rerun de la opción A3 se ejecutó el 2026-12-29 en el commit `28473e9` en Render Free temporal y falló solo por RSS pico; el rerun de la opción A4 se ejecutó el 2026-12-29 en el commit `097f3bc` en Render Free temporal y falló solo por RSS pico. La evidencia real de A4 está guardada y A, A2, A3 y A4 quedaron agotadas y fallidas. El dueño aprobó la opción B; su rerun real se ejecutó el 2026-12-29 en Render Free temporal `nucleo-rag-bench-tmp` con el commit `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303` y pasó con `passed=true`: `peakRssMb=391.27` MB <= 400 MB (margen 8.73 MB), `loadAndFirstEmbeddingMs=17898.88` ms <= 30000 ms (margen 12101.12 ms), `hashesVerified`, `dimensionVerified`, `normalizedL2`, `noPrefixesVerified` y `deterministic` en `true`, `npm start` con `node dist/main.js`, servicio live y `GET /api/status` 200; evidencia en [local-model-benchmark.json](local-model-benchmark.json), [render-free-fetch-build-startup-option-b.log](render-free-fetch-build-startup-option-b.log) y [render-free-rerun-option-b.md](render-free-rerun-option-b.md).
- **Rama:** `slice/nucleo-rag`.
- **Fecha:** 2026-12-29.
- **Alcance:** solo las opciones A, A2, A3 y A4 del fallback del ticket 01 de `nucleo-rag`, sin cambios de modelo, revisión, hashes, dimensión 384, contratos ni umbrales durante esos reruns (modelo histórico `Xenova/multilingual-e5-small`). A y A2 se ejecutaron sin `graphOptimizationLevel`; A3 agregó solo `graphOptimizationLevel: "basic"` a los cinco valores de `sessionOptions` existentes; A4 cambia solo `graphOptimizationLevel` de `"basic"` a `"disabled"`, manteniendo los otros cinco valores. Con A, A2, A3 y A4 agotadas, el dueño aprobó la opción B con `ibm-granite/granite-embedding-97m-multilingual-r2` de 384 dimensiones, sin cambiar esquema `vector(384)`, contratos ni umbrales; B se ejecutó el 2026-12-29 en Render Free temporal con el commit `ee31af4` y pasó con `passed=true` (`peakRssMb=391.27` MB <= 400 MB, margen 8.73 MB; `loadAndFirstEmbeddingMs=17898.88` ms <= 30000 ms, margen 12101.12 ms; `npm start` con `node dist/main.js` y `GET /api/status` 200), ver [render-free-rerun-option-b.md](render-free-rerun-option-b.md). C y D no son necesarias ni están aprobadas.

## Resultado del rerun de opción A (2026-12-29)

- [x] Desplegar la rama `slice/nucleo-rag` en el commit que incluye la opción A: desplegado `c225f5d` en `nucleo-rag-bench-tmp`.
- [x] Usar el servicio Render Free `nucleo-rag-bench-tmp` con 0.1 CPU y 512 MB.
- [x] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y el build con `npm run build -w @brief-a-tickets/api`; el build terminó con éxito y el fetch descargó y verificó los 5 archivos (`downloaded=true`).
- [x] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- [x] Confirmar que el JSON del benchmark incluye `sessionOptions` con los cinco valores exactos, sin `graphOptimizationLevel`: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`.
- [x] Registrar exit code y arranque: `passed=false`, exit code 1; `npm start` no llegó a ejecutarse.
- [x] Registrar métricas reales: `peakRssMb=422.06` MB > 400 MB (22.06 MB sobre) y `loadAndFirstEmbeddingMs=33402.74` ms > 30000 ms (3402.74 ms sobre); `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` en `true`.
- [x] Guardar el JSON real completo en [local-model-benchmark-option-a-failed.json](local-model-benchmark-option-a-failed.json) y el log saneado en [render-free-fetch-build-startup-option-a.log](render-free-fetch-build-startup-option-a.log). No se tocaron los umbrales ni se pasó a la opción B en ese momento.

## Resultado del rerun de opción A2 (2026-12-29)

- [x] Desplegar la rama `slice/nucleo-rag` en el commit que incluye A2: desplegado `6e30176` en Render Free temporal.
- [x] Usar un servicio Render Free temporal con 0.1 CPU y 512 MB.
- [x] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y el build con `npm run build -w @brief-a-tickets/api`; el build terminó con éxito.
- [x] Confirmar que el fetch descargó y verificó los 5 archivos del manifiesto (`downloaded=true`).
- [x] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- [x] Confirmar que los logs muestran `node dist/embeddings/benchmark-embeddings-model.js` y ninguna invocación de `tsx` para `embeddings:bench`.
- [x] Confirmar que el JSON del benchmark incluye `sessionOptions` con los cinco valores exactos y sin `graphOptimizationLevel`: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`.
- [x] Registrar exit code y arranque: `passed=false`, exit code 1; `npm start` no llegó a ejecutarse tras el benchmark fallido y el servicio se reinició con una segunda salida del comando que no detectó puertos abiertos.
- [x] Registrar métricas reales: `peakRssMb=408.41` MB > 400 MB (8.41 MB sobre) y `loadAndFirstEmbeddingMs=23796.37` ms <= 30000 ms; `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` en `true`.
- [x] Guardar el JSON real completo en [local-model-benchmark-option-a2-failed.json](local-model-benchmark-option-a2-failed.json) y el log saneado en [render-free-fetch-build-startup-option-a2.log](render-free-fetch-build-startup-option-a2.log). No se tocaron los umbrales ni se pasó a la opción B en ese momento.

## Resultado del rerun de opción A3 (2026-12-29)

- [x] Desplegar la rama `slice/nucleo-rag` en el commit que incluye A3: desplegado `28473e9` en Render Free temporal.
- [x] Usar un servicio Render Free temporal con 0.1 CPU y 512 MB.
- [x] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y el build con `npm run build -w @brief-a-tickets/api`; el build terminó con éxito.
- [x] Confirmar que el fetch descargó y verificó los 5 archivos del manifiesto (`downloaded=true`).
- [x] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- [x] Confirmar que los logs muestran `node dist/embeddings/benchmark-embeddings-model.js` y ninguna invocación de `tsx` para `embeddings:bench`.
- [x] Confirmar que el JSON del benchmark incluye `sessionOptions` con los seis valores exactos: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`, `graphOptimizationLevel: "basic"`.
- [x] Registrar exit code y arranque: `passed=false`, exit code 1; `npm start` no llegó a ejecutarse tras el benchmark fallido y el servicio se reinició con una segunda salida del comando que no detectó puertos abiertos.
- [x] Registrar métricas reales: `peakRssMb=404.04` MB > 400 MB (4.04 MB sobre), `vmHwmMb=404.04` MB, `processRssMb=403.21` MB, `peakRssBytes=423661568`, `baselineProcessRssMb=48.73` MB y `loadAndFirstEmbeddingMs=23083.53` ms <= 30000 ms; `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` en `true`.
- [x] Guardar el JSON real completo en [local-model-benchmark-option-a3-failed.json](local-model-benchmark-option-a3-failed.json) y el log saneado en [render-free-fetch-build-startup-option-a3.log](render-free-fetch-build-startup-option-a3.log). No se tocaron los umbrales ni se pasó a la opción B en ese momento.

## Resultado del rerun de opción A4 (2026-12-29)

- [x] Desplegar la rama `slice/nucleo-rag` en el commit que incluye A4: desplegado `097f3bc` en Render Free temporal.
- [x] Usar un servicio Render Free temporal con 0.1 CPU y 512 MB.
- [x] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y el build con `npm run build -w @brief-a-tickets/api`; el build terminó con éxito y el fetch descargó y verificó los 5 archivos del modelo histórico E5 (`downloaded=true`).
- [x] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- [x] Confirmar que los logs muestran `node dist/embeddings/benchmark-embeddings-model.js` y ninguna invocación de `tsx` para `embeddings:bench`.
- [x] Confirmar que el JSON del benchmark incluye `sessionOptions` con los seis valores exactos: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`, `graphOptimizationLevel: "disabled"`.
- [x] Registrar exit code y arranque: `passed=false`, exit code 1; `npm start` no llegó a ejecutarse tras el benchmark fallido y el servicio se reinició con una segunda salida del comando que no detectó puertos abiertos.
- [x] Registrar métricas reales: `peakRssMb=402.96` MB > 400 MB (2.96 MB sobre), `vmHwmMb=402.96` MB, `processRssMb=402.09` MB, `peakRssBytes=422531072`, `baselineProcessRssMb=50.71` MB y `loadAndFirstEmbeddingMs=23893.34` ms <= 30000 ms; `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` en `true`.
- [x] Guardar el JSON real completo en [local-model-benchmark-option-a4-failed.json](local-model-benchmark-option-a4-failed.json) y el log saneado en [render-free-fetch-build-startup-option-a4.log](render-free-fetch-build-startup-option-a4.log); se agregó la excepción `!verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a4.log` en `.gitignore`.
- [x] Sanaear los logs antes de guardarlos: sin secretos, claves, connection strings ni datos sensibles, y el ID de instancia reemplazado por `<render-instance-id>`.

## Resultado del rerun de opción B

A, A2, A3 y A4 quedaron agotadas y fallidas; A no puede cumplir los umbrales 400 MB / 30000 ms sin cambiar de modelo. El dueño aprobó la opción B con `ibm-granite/granite-embedding-97m-multilingual-r2`, dimensión 384, sin cambiar contratos, esquema `vector(384)` ni umbrales. El rerun real de B se ejecutó el 2026-12-29 en Render Free temporal `nucleo-rag-bench-tmp` (0.1 CPU/512 MB) con el commit `ee31af4ecbb6ae7e9b619bc1b5fadd4833c8e303` y pasó con `passed=true`: `peakRssMb=391.27` MB <= 400 MB (margen 8.73 MB), `vmHwmMb=391.27` MB, `processRssMb=384.89` MB, `peakRssBytes=410271744`, `baselineProcessRssMb=50.94` MB, `loadAndFirstEmbeddingMs=17898.88` ms <= 30000 ms (margen 12101.12 ms), `hashesVerified`, `dimensionVerified`, `normalizedL2`, `noPrefixesVerified` y `deterministic` en `true`, `sessionOptions` con los seis valores exactos de A4; el fetch en el build descargó y verificó los 7 archivos (`downloaded=true`, `/opt/render/project/src/apps/api/.cache/embeddings`, `onnx/model_quint8_avx2.onnx` → `onnx/model_quantized.onnx`), el benchmark corrió con `node dist/embeddings/benchmark-embeddings-model.js` sin `tsx`, y `npm start` ejecutó `node dist/main.js` con servicio live y `GET /api/status` 200. Evidencia en [local-model-benchmark.json](local-model-benchmark.json), [render-free-fetch-build-startup-option-b.log](render-free-fetch-build-startup-option-b.log) y [render-free-rerun-option-b.md](render-free-rerun-option-b.md); los checks locales están en [option-b-local-checks.txt](option-b-local-checks.txt). El fetch corrió en el build y el runtime verificó los hashes de los 7 archivos desde la caché local; los logs no incluyen captura separada de tráfico de red y no se afirma ausencia total de red más allá de eso. El ticket 01 quedó `Status: done`, el ticket 02 quedó habilitado como siguiente (`Status: ready-for-agent`), los tickets 02 a 14 siguen sin implementar, G2 no está alcanzado y no se mergea a `main` en este cierre; las evaluaciones de calidad quedan para `evals`.

Checks locales previos al rerun de A4: [option-a4-local-checks.txt](option-a4-local-checks.txt).

## Límite de este archivo

No agregar métricas estimadas ni resultados de ejemplo. El resultado real del primer intento está en `local-model-benchmark-failed.json`, el del rerun de opción A en `local-model-benchmark-option-a-failed.json`, el del rerun de opción A2 en `local-model-benchmark-option-a2-failed.json`, el del rerun de opción A3 en `local-model-benchmark-option-a3-failed.json` y el del rerun de opción A4 en `local-model-benchmark-option-a4-failed.json`; todos son evidencia histórica del modelo E5. El resultado real de la opción B está en [local-model-benchmark.json](local-model-benchmark.json) y [render-free-fetch-build-startup-option-b.log](render-free-fetch-build-startup-option-b.log), con `passed=true`. Los umbrales siguen en 400 MB y 30000 ms; cualquier cambio requiere decisión del dueño. El ticket 01 quedó `Status: done` y el ticket 02 es el siguiente (`Status: ready-for-agent`); G2 sigue pendiente y las evaluaciones de calidad quedan para `evals`.
