# Reruns del benchmark en Render Free — opciones A, A2, A3 y A4

- **Estado:** el rerun de la opción A se ejecutó el 2026-12-29 en el commit `c225f5d` en `nucleo-rag-bench-tmp` y falló ambos umbrales; el rerun de la opción A2 se ejecutó el 2026-12-29 en el commit `6e30176` en Render Free temporal y falló solo por RSS pico; el rerun de la opción A3 se ejecutó el 2026-12-29 en el commit `28473e9` en Render Free temporal y falló solo por RSS pico; el rerun de la opción A4 se ejecutó el 2026-12-29 en el commit `097f3bc` en Render Free temporal y falló solo por RSS pico. La evidencia real de A4 está guardada y A, A2, A3 y A4 quedaron agotadas y fallidas. El dueño aprobó la opción B; su rerun real está pendiente en [render-free-rerun-option-b.md](render-free-rerun-option-b.md).
- **Rama:** `slice/nucleo-rag`.
- **Fecha:** 2026-12-29.
- **Alcance:** solo las opciones A, A2, A3 y A4 del fallback del ticket 01 de `nucleo-rag`, sin cambios de modelo, revisión, hashes, dimensión 384, contratos ni umbrales durante esos reruns (modelo histórico `Xenova/multilingual-e5-small`). A y A2 se ejecutaron sin `graphOptimizationLevel`; A3 agregó solo `graphOptimizationLevel: "basic"` a los cinco valores de `sessionOptions` existentes; A4 cambia solo `graphOptimizationLevel` de `"basic"` a `"disabled"`, manteniendo los otros cinco valores. Con A, A2, A3 y A4 agotadas, el dueño aprobó la opción B con `ibm-granite/granite-embedding-97m-multilingual-r2` de 384 dimensiones, sin cambiar esquema `vector(384)`, contratos ni umbrales; B está implementada en código con rerun pendiente. C y D no están aprobadas.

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

## Siguiente paso: rerun de opción B

A, A2, A3 y A4 quedaron agotadas y fallidas; A no puede cumplir los umbrales 400 MB / 30000 ms sin cambiar de modelo. El dueño aprobó la opción B con `ibm-granite/granite-embedding-97m-multilingual-r2`, dimensión 384, sin cambiar contratos, esquema `vector(384)` ni umbrales. B está implementada en código y su benchmark real en Render Free está pendiente, sin declarar ningún pase. La checklist del rerun de B está en [render-free-rerun-option-b.md](render-free-rerun-option-b.md); los checks locales están en [option-b-local-checks.txt](option-b-local-checks.txt). El ticket 01 sigue `Status: ready-for-agent`, los tickets 02 a 14 siguen bloqueados y no se mergea a `main` sin benchmark verde y aprobación.

Checks locales previos al rerun de A4: [option-a4-local-checks.txt](option-a4-local-checks.txt).

## Límite de este archivo

No agregar métricas estimadas ni resultados de ejemplo. El resultado real del primer intento está en `local-model-benchmark-failed.json`, el del rerun de opción A en `local-model-benchmark-option-a-failed.json`, el del rerun de opción A2 en `local-model-benchmark-option-a2-failed.json`, el del rerun de opción A3 en `local-model-benchmark-option-a3-failed.json` y el del rerun de opción A4 en `local-model-benchmark-option-a4-failed.json`; ninguno es evidencia de la opción B. Los umbrales siguen en 400 MB y 30000 ms.
