# 06: Ingesta idempotente compartida y CLI segura

**What to build:** Un único servicio de ingesta compartido carga el Corpus en orden determinista, normaliza rutas y texto, chunkifica, genera embeddings en lotes secuenciales acotados, reemplaza atómicamente los Chunks de cada fuente y al final elimina los Chunks de fuentes ausentes del Corpus. Repetir la ingesta del mismo Corpus produce la misma cantidad de Chunks y los mismos `chunkId`, sin duplicados ni huérfanos. El CLI de ingesta recibe la fuente del Corpus, parsea la configuración validada, usa la misma factoría de proveedores y el mismo servicio que usará el endpoint admin, cierra la conexión de base de datos en `finally` e imprime un resumen JSON agregado con documentos y Chunks procesados; ante error imprime un mensaje estático seguro y sale con código distinto de cero, sin contenido, rutas sensibles, vectores ni secretos. El script de ingesta puede cargar el `.env` raíz si existe y en CI/Render usa solo variables de entorno inyectadas. El CLI debe funcionar tanto desde fuentes TypeScript como desde el build compilado de la API.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 03 — Corpus sintético de SaaS musical y chunker determinista; 04 — Migración `vector(384)`, índice HNSW cosine y repositorio único de Chunks; 05 — Embeddings falsos, selección de proveedor y carga perezosa sin modelo en salud.

Status: ready-for-agent

- [ ] La carga del Corpus es determinista, en UTF-8 con separadores POSIX, y funciona desde el código fuente y desde el build compilado.
- [ ] La ingesta usa embeddings por lotes secuenciales acotados, reemplazo transaccional por fuente y limpieza de fuentes obsoletas.
- [ ] Reingestar el mismo Corpus dos veces deja el mismo conteo y los mismos `chunkId`, sin duplicados ni fuentes ausentes.
- [ ] El CLI valida configuración, cierra la conexión en `finally` y muestra solo el resumen agregado seguro o error estático con exit code 1.
- [ ] Guardrail/evidencia: `npm run test:db` con ingesta repetida, comparación de conteo/IDs, limpieza de fuentes ausentes y fallo de proveedor controlado; ejecución real del CLI dos veces contra base de prueba; `npm test` para carga de Corpus/CLI y checks canónicos `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salidas reales de `npm run test:db`, de las dos ejecuciones del CLI con resumen seguro y de los checks canónicos en verde.
