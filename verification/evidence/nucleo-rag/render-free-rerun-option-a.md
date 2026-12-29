# Reruns del benchmark en Render Free — opciones A, A2, A3 y A4

- **Estado:** el rerun de la opción A se ejecutó el 2026-12-29 en el commit `c225f5d` en `nucleo-rag-bench-tmp` y falló ambos umbrales; el rerun de la opción A2 se ejecutó el 2026-12-29 en el commit `6e30176` en Render Free temporal y falló solo por RSS pico; el rerun de la opción A3 se ejecutó el 2026-12-29 en el commit `28473e9` en Render Free temporal y falló solo por RSS pico; el rerun de la opción A4 está pendiente de ejecución del dueño.
- **Rama:** `slice/nucleo-rag`.
- **Fecha:** 2026-12-29.
- **Alcance:** solo las opciones A, A2, A3 y A4 del fallback del ticket 01 de `nucleo-rag`, sin cambios de modelo, revisión, hashes, dimensión 384, contratos ni umbrales. A y A2 se ejecutaron sin `graphOptimizationLevel`; A3 agregó solo `graphOptimizationLevel: "basic"` a los cinco valores de `sessionOptions` existentes; A4 cambia solo `graphOptimizationLevel` de `"basic"` a `"disabled"`, manteniendo los otros cinco valores. Las opciones B, C y D no están aprobadas ni implementadas.

## Resultado del rerun de opción A (2026-12-29)

- [x] Desplegar la rama `slice/nucleo-rag` en el commit que incluye la opción A: desplegado `c225f5d` en `nucleo-rag-bench-tmp`.
- [x] Usar el servicio Render Free `nucleo-rag-bench-tmp` con 0.1 CPU y 512 MB.
- [x] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y el build con `npm run build -w @brief-a-tickets/api`; el build terminó con éxito y el fetch descargó y verificó los 5 archivos (`downloaded=true`).
- [x] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- [x] Confirmar que el JSON del benchmark incluye `sessionOptions` con los cinco valores exactos, sin `graphOptimizationLevel`: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`.
- [x] Registrar exit code y arranque: `passed=false`, exit code 1; `npm start` no llegó a ejecutarse.
- [x] Registrar métricas reales: `peakRssMb=422.06` MB > 400 MB (22.06 MB sobre) y `loadAndFirstEmbeddingMs=33402.74` ms > 30000 ms (3402.74 ms sobre); `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` en `true`.
- [x] Guardar el JSON real completo en [local-model-benchmark-option-a-failed.json](local-model-benchmark-option-a-failed.json) y el log saneado en [render-free-fetch-build-startup-option-a.log](render-free-fetch-build-startup-option-a.log). No se tocaron los umbrales ni se pasó a la opción B.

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
- [x] Guardar el JSON real completo en [local-model-benchmark-option-a2-failed.json](local-model-benchmark-option-a2-failed.json) y el log saneado en [render-free-fetch-build-startup-option-a2.log](render-free-fetch-build-startup-option-a2.log). No se tocaron los umbrales ni se pasó a la opción B.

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
- [x] Guardar el JSON real completo en [local-model-benchmark-option-a3-failed.json](local-model-benchmark-option-a3-failed.json) y el log saneado en [render-free-fetch-build-startup-option-a3.log](render-free-fetch-build-startup-option-a3.log). No se tocaron los umbrales ni se pasó a la opción B.

## Rerun pendiente de opción A4

A4 cambia solo `graphOptimizationLevel` de `"basic"` a `"disabled"` en `LOCAL_MODEL_SESSION_OPTIONS`, manteniendo los otros cinco valores (`executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`). El benchmark se mantiene compilado con Node sobre `apps/api/dist/embeddings/benchmark-embeddings-model.js` (`node dist/embeddings/benchmark-embeddings-model.js`, sin `tsx`) y requiere `npm run build` en el build command. Sin cambios de modelo, revisión, hashes, dimensión 384, contratos ni umbrales; los umbrales siguen en 400 MB y 30000 ms. Las opciones B, C y D no están aprobadas.

Checks locales previos al rerun de A4: [option-a4-local-checks.txt](option-a4-local-checks.txt).

### Antes del rerun A4

- [ ] Desplegar la rama `slice/nucleo-rag` en el commit que incluye A4 y anotar el SHA real desplegado en la evidencia.
- [ ] Reutilizar el servicio Render Free temporal si sigue existiendo y apunta a la rama `slice/nucleo-rag`; si no, crear un servicio Render Free de 0.1 CPU y 512 MB con el build command mínimo que incluya el build de la API para que `dist` tenga el benchmark compilado: `npm ci --include=dev && npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api && npm run embeddings:fetch -w @brief-a-tickets/api`, sin `db:deploy`.
- [ ] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y las variables de entorno existentes del servicio; si se crea uno nuevo, conservar las necesarias para `npm start` sin copiar secretos a la evidencia ni al chat.
- [ ] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.

### Durante el rerun A4

- [ ] Confirmar en los logs de build que se ejecutó `npm run build -w @brief-a-tickets/api`, que el fetch terminó y que verificó los hashes de los archivos del manifiesto.
- [ ] Confirmar que los logs muestran `node dist/embeddings/benchmark-embeddings-model.js` y ninguna invocación de `tsx` para `embeddings:bench`.
- [ ] Confirmar que el JSON del benchmark incluye `sessionOptions` con los seis valores exactos: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`, `graphOptimizationLevel: "disabled"`.
- [ ] Registrar el exit code del benchmark y si `npm start` llegó a ejecutarse.

### Guardar la evidencia real del rerun A4

- [ ] Si el benchmark pasa, guardar el JSON real completo en `verification/evidence/nucleo-rag/local-model-benchmark.json`. No editar umbrales ni inventar valores; registrar las métricas reales solo a partir de ese JSON.
- [ ] Si el benchmark falla, guardar el JSON real completo en `verification/evidence/nucleo-rag/local-model-benchmark-option-a4-failed.json`. No tocar los umbrales ni pasar a la opción B sin decisión del dueño; el ticket 01 sigue `Status: ready-for-agent` y no se desbloquean migración ni embeddings.
- [ ] Copiar en la evidencia el bloque del build/fetch con los hashes verificados, la línea del comando de arranque y el JSON completo del benchmark.
- [ ] Si falla, copiar el error y el exit code. Si arranca, copiar la salida del reinicio y del arranque.
- [ ] Guardar el log saneado en `verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a4.log` y agregar la excepción `!verification/evidence/nucleo-rag/render-free-fetch-build-startup-option-a4.log` en `.gitignore` (pendiente para ese rerun).
- [ ] Sanaear los logs antes de guardarlos: sin secretos, claves, connection strings ni datos sensibles, y reemplazar el ID de instancia por `<render-instance-id>`.

## Límite de este archivo

No agregar métricas estimadas ni resultados de ejemplo. El resultado real del primer intento está en `local-model-benchmark-failed.json`, el del rerun de opción A en `local-model-benchmark-option-a-failed.json`, el del rerun de opción A2 en `local-model-benchmark-option-a2-failed.json` y el del rerun de opción A3 en `local-model-benchmark-option-a3-failed.json`; ninguno es evidencia de A4. Los umbrales siguen en 400 MB y 30000 ms.
