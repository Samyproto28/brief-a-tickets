# Rerun del benchmark en Render Free — opción A

- **Estado:** checklist pendiente de ejecución del dueño; no hay resultados nuevos en este archivo.
- **Rama:** `slice/nucleo-rag`.
- **Fecha:** 2026-12-29.
- **Alcance:** solo la opción A del fallback del ticket 01 de `nucleo-rag`, aprobada por el dueño e implementada en código. Sin cambios de modelo, revisión, hashes, dimensión 384, contratos ni umbrales. Las opciones B, C y D no están aprobadas ni implementadas.

## Antes del rerun

Checks locales previos al rerun (base `a56022c` más cambios de la opción A): `verification/evidence/nucleo-rag/option-a-local-checks.txt`.

- [ ] Desplegar la rama `slice/nucleo-rag` en el commit que incluye la opción A y anotar el SHA real desplegado en la evidencia.
- [ ] Usar el mismo servicio Render Free con 0.1 CPU y 512 MB. Decidir si se reutiliza `nucleo-rag-bench-tmp` o se crea otro servicio según si `nucleo-rag-bench-tmp` todavía existe en Render y apunta a la rama `slice/nucleo-rag`.
- [ ] Si se reutiliza `nucleo-rag-bench-tmp`, conservar sus comandos y variables del intento anterior y solo redesplegar el commit nuevo. Si se crea un servicio nuevo, configurar el build command mínimo para el benchmark: `npm ci --include=dev && npm run build -w @brief-a-tickets/contracts && npm run build -w @brief-a-tickets/api && npm run embeddings:fetch -w @brief-a-tickets/api`, sin `db:deploy` porque el benchmark no necesita base de datos.
- [ ] Configurar `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` en el servicio, como en `api-prod`.
- [ ] Mantener el start command temporal: `npm run embeddings:bench -w @brief-a-tickets/api && npm start -w @brief-a-tickets/api`.
- [ ] Conservar las variables de entorno que ya tenía el servicio; si se crea uno nuevo, mantener las mismas variables necesarias para `npm start` sin copiar secretos a la evidencia ni al chat.

## Durante el rerun

- [ ] Confirmar en los logs de build que el fetch terminó y que verificó los hashes de los archivos del manifiesto.
- [ ] Confirmar que el JSON del benchmark incluye el campo top-level `sessionOptions` con los valores efectivamente usados: `executionMode: "sequential"`, `intraOpNumThreads: 1`, `interOpNumThreads: 1`, `enableCpuMemArena: false` y `enableMemPattern: false`, sin `graphOptimizationLevel`.
- [ ] Registrar el exit code del benchmark y si `npm start` llegó a ejecutarse.

## Guardar la evidencia real

- [ ] Si el benchmark pasa, guardar el JSON real completo en `verification/evidence/nucleo-rag/local-model-benchmark.json`. No editar umbrales ni inventar valores; registrar las métricas reales solo a partir de ese JSON.
- [ ] Si el benchmark falla, guardar el JSON real completo en `verification/evidence/nucleo-rag/local-model-benchmark-option-a-failed.json`. No tocar los umbrales ni pasar a la opción B sin decisión del dueño; el ticket 01 sigue `Status: ready-for-agent` y no se desbloquean migración ni embeddings.
- [ ] Copiar en la evidencia el bloque del build/fetch con los hashes verificados, la línea del comando de arranque y el JSON completo del benchmark.
- [ ] Si falla, copiar el error y el exit code. Si arranca, copiar la salida del reinicio y del arranque.
- [ ] Saneear los logs antes de guardarlos: sin secretos, claves, connection strings ni datos sensibles, y reemplazar el ID de instancia por `<render-instance-id>`.

## Límite de este archivo

No agregar métricas estimadas ni resultados de ejemplo. El resultado previo real está en `verification/evidence/nucleo-rag/local-model-benchmark-failed.json` y corresponde al intento sin la opción A; no es evidencia de este rerun.
