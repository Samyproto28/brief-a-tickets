# Reruns del benchmark en Render Free — opciones A y A2

- **Estado:** el rerun de la opción A se ejecutó el 2026-12-29 en el commit `c225f5d` en `nucleo-rag-bench-tmp` y falló ambos umbrales; el rerun de la opción A2 está pendiente de ejecución del dueño.
- **Rama:** `slice/nucleo-rag`.
- **Fecha:** 2026-12-29.
- **Alcance:** solo las opciones A y A2 del fallback del ticket 01 de `nucleo-rag`, sin cambios de modelo, revisión, hashes, dimensión 384, contratos, umbrales ni `sessionOptions` de la opción A. Las opciones B, C y D no están aprobadas ni implementadas.

## Resultado del rerun de opción A (2026-12-29)

- [x] Desplegar la rama `slice/nucleo-rag` en el commit que incluye la opción A: desplegado `c225f5d` en `nucleo-rag-bench-tmp`.
- [x] Usar el servicio Render Free `nucleo-rag-bench-tmp` con 0.1 CPU y 512 MB.
- [x] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y el build con `npm run build -w @brief-a-tickets/api`; el build terminó con éxito y el fetch descargó y verificó los 5 archivos (`downloaded=true`).
- [x] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- [x] Confirmar que el JSON del benchmark incluye `sessionOptions` con los cinco valores exactos, sin `graphOptimizationLevel`: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false`, `enableMemPattern: false`.
- [x] Registrar exit code y arranque: `passed=false`, exit code 1; `npm start` no llegó a ejecutarse.
- [x] Registrar métricas reales: `peakRssMb=422.06` MB > 400 MB (22.06 MB sobre) y `loadAndFirstEmbeddingMs=33402.74` ms > 30000 ms (3402.74 ms sobre); `hashesVerified`, `dimensionVerified`, `normalizedL2`, `prefixesVerified` y `deterministic` en `true`.
- [x] Guardar el JSON real completo en [local-model-benchmark-option-a-failed.json](local-model-benchmark-option-a-failed.json) y el log saneado en [render-free-fetch-build-startup-option-a.log](render-free-fetch-build-startup-option-a.log). No se tocaron los umbrales ni se pasó a la opción B.

## Rerun pendiente de opción A2

A2 mueve el benchmark a `apps/api/src/embeddings/benchmark-embeddings-model.ts` y lo ejecuta compilado con Node desde `apps/api/dist/embeddings/benchmark-embeddings-model.js` (`node dist/embeddings/benchmark-embeddings-model.js`, sin `tsx`). Requiere `npm run build` en el build command. Sin cambios de modelo, revisión, hashes, dimensión 384, contratos, umbrales ni `sessionOptions` de la opción A; sin `graphOptimizationLevel`.

Checks locales previos al rerun de A2: [option-a2-local-checks.txt](option-a2-local-checks.txt).

### Antes del rerun A2

- [ ] Desplegar la rama `slice/nucleo-rag` en el commit que incluye A2 y anotar el SHA real desplegado en la evidencia.
- [ ] Reutilizar `nucleo-rag-bench-tmp` si sigue existiendo y apunta a la rama `slice/nucleo-rag`; si no, crear un servicio Render Free de 0.1 CPU y 512 MB con el build command mínimo que incluya el build de la API para que `dist` tenga el benchmark compilado: `npm ci --include=dev && npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api && npm run embeddings:fetch -w @brief-a-tickets/api`, sin `db:deploy`.
- [ ] Mantener `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y las variables de entorno existentes del servicio; si se crea uno nuevo, conservar las necesarias para `npm start` sin copiar secretos a la evidencia ni al chat.
- [ ] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.

### Durante el rerun A2

- [ ] Confirmar en los logs de build que se ejecutó `npm run build -w @brief-a-tickets/api`, que el fetch terminó y que verificó los hashes de los archivos del manifiesto.
- [ ] Confirmar que los logs muestran `node dist/embeddings/benchmark-embeddings-model.js` y ninguna invocación de `tsx` para `embeddings:bench`.
- [ ] Confirmar que el JSON del benchmark incluye `sessionOptions` con los cinco valores exactos y sin `graphOptimizationLevel`.
- [ ] Registrar el exit code del benchmark y si `npm start` llegó a ejecutarse.

### Guardar la evidencia real del rerun A2

- [ ] Si el benchmark pasa, guardar el JSON real completo en `verification/evidence/nucleo-rag/local-model-benchmark.json`. No editar umbrales ni inventar valores; registrar las métricas reales solo a partir de ese JSON.
- [ ] Si el benchmark falla, guardar el JSON real completo en `verification/evidence/nucleo-rag/local-model-benchmark-option-a2-failed.json`. No tocar los umbrales ni pasar a la opción B sin decisión del dueño; el ticket 01 sigue `Status: ready-for-agent` y no se desbloquean migración ni embeddings.
- [ ] Copiar en la evidencia el bloque del build/fetch con los hashes verificados, la línea del comando de arranque y el JSON completo del benchmark.
- [ ] Si falla, copiar el error y el exit code. Si arranca, copiar la salida del reinicio y del arranque.
- [ ] Sanaear los logs antes de guardarlos: sin secretos, claves, connection strings ni datos sensibles, y reemplazar el ID de instancia por `<render-instance-id>`.

## Límite de este archivo

No agregar métricas estimadas ni resultados de ejemplo. El resultado real del primer intento está en `local-model-benchmark-failed.json` y el del rerun de opción A en `local-model-benchmark-option-a-failed.json`; ninguno es evidencia de A2. Los umbrales siguen en 400 MB y 30000 ms.
