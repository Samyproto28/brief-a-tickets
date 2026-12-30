# Fixes de hallazgos de `@pstack-interrogate` — `nucleo-rag`

Fecha: 2026-12-30
Rama: `fix/nucleo-rag-interrogate-findings`
Base: `origin/main` en `84386a57ff06b4a851ee93d45f2e4fb71fd73157` (`main`/`staging`)
Head de código verificado: `7c2971d172d6b04e6ee227a5f49df68de23dfcde` (6 commits: `ffac6d1`, `c6b1bb7`, `9d3564d`, `f4b271b`, `439d42e`, `7c2971d`)
Alcance: resolución punto por punto de los 11 hallazgos probados F1–F11 de [interrogate.md](interrogate.md).

## Goal

Resolver los 11 hallazgos probados del interrogate de `nucleo-rag` con tests de regresión y controles concretos, sin cambiar contratos, modelo, dimensión 384, migraciones, esquema, índice, umbrales 400 MB / 30000 ms ni flags. G2 no se declara alcanzado.

## Estado

- Los 11 hallazgos F1–F11 quedaron corregidos en la rama `fix/nucleo-rag-interrogate-findings`, desde `origin/main` en `84386a5` hasta el head de código `7c2971d` (6 commits).
- Las salidas reales de los checks están en [interrogate-fixes-checks.txt](interrogate-fixes-checks.txt). Se capturaron sobre el head de código `7c2971d` antes de commitear esta evidencia (igual que la evidencia del ticket 14); el lead re-confirmará los checks finales de git y gitleaks después de commitear estos archivos.
- El fix adicional del timeout de transacción de Prisma lo detectó el lead durante la verificación sobre una base fresca y quedó incluido en el código verificado.
- G2 sigue **NO alcanzado**. El ítem post-merge de `@pstack-interrogate` queda pendiente de repetir con el informe actualizado; el smoke de staging, la verificación de producción, `@retro` y `/new` siguen pendientes. No hay merge, deploy ni cambios de flags.
- No se tocaron los archivos prohibidos: `verification/evidence/nucleo-rag/interrogate.md` (solo lectura), `.env*`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, contratos, migraciones, esquema ni archivos de código o tests durante este cierre documental. Tampoco se leyeron ni imprimieron `.env*`.
- No se ejecutó deploy, sync con Render, smoke HTTP, `embeddings:fetch`, `embeddings:bench`, benchmark real, evals ni llamadas reales a OpenRouter.

## Resolución punto por punto

### F1 — HNSW devolvía 0 o menos de `TOP_K` chunks después de reingestar una fuente

**Causa:** `replaceSource` borra e inserta los chunks en una transacción y deja tuplas muertas en el índice HNSW. La búsqueda por defecto (`ef_search=40`, sin iterative scan) podía devolver 0 filas tras la reingesta de 2000 chunks vivos o 40 filas con `TOP_K=50`, y Generación respondía 503 sin llamar al LLM.

**Control agregado:** `DocumentChunkRepository.searchByEmbedding` ejecuta la búsqueda HNSW dentro de una transacción interactiva de Prisma con `set_config` local y parametrizado: `hnsw.iterative_scan='strict_order'` y `hnsw.ef_search=min(max(topK, 40), 1000)`. Mantiene SQL parametrizado y `ORDER BY` por distancia y `chunkId`. Si la consulta HNSW devuelve menos de `topK` filas, desactiva `enable_indexscan`, `enable_indexonlyscan` y `enable_bitmapscan` con `set_config` local y repite la misma consulta exacta como fallback en la misma transacción. El orden final es determinista por distancia ascendente y `chunkId` ascendente. No hubo cambios de esquema, migración ni índice.

**Regresión y resultado:** tests DB en `document-chunk-repository.db.spec.ts` para `TOP_K=50` con 2000 filas vivas y para el churn de `replaceSource` de 2000 chunks vivos sin truncar entre reemplazos, más el test de pipeline en `generation.db.spec.ts` que espera 200 tras el churn. En rojo sobre la base: `TOP_K=50` devolvió 40 filas, el churn devolvió 0 en vez de 5 y Generación devolvió 503 en vez de 200. En verde: spec del repositorio 17 tests pasados; test objetivo de Generación 1 pasado.

**Fix adicional del lead (timeout de transacción):** en una base recién migrada, el `INSERT` de 2000 chunks dentro de `replaceSource` superó el timeout por defecto de 5 s de la transacción interactiva de Prisma (`Transaction already closed ... 7120 ms`). Se añadió un timeout acotado explícito `{ timeout: 30_000 }` a esa transacción, conservando el lock consultivo y el reemplazo atómico; no se cambiaron umbrales de producto. El subagente re-ejecutó el test objetivo 3 veces consecutivas sobre una base fresca (`brief_a_tickets_interrogate_fix_dev_tx`) con duraciones de 5.94 s, 3.76 s y 5.08 s (vitest), y el test de Generación una vez (4.65 s); `npm run test:db` completo dio 65 tests pasados. El lead también corrió `npm run test:db` sobre base fresca: 65 tests pasados.

### F2 — El prompt de reparación pedía un array raíz

**Causa:** la instrucción de reparación decía `Return an array of 1 to N tickets`, contradiciendo el esquema estricto `{ "tickets": [...] }`. Un modelo que seguía literalmente la instrucción devolvía un array raíz y la generación terminaba en `502 GENERATION_INVALID` tras dos llamadas.

**Control agregado:** la instrucción de reparación en `prompt.ts` pide exactamente un objeto JSON cuyo objeto raíz tenga solo el campo `"tickets"` con un array de 1 a `maxTickets` tickets, sin llaves literales fuera de los bloques delimitados. Se conservan los delimitadores de seguridad y de datos.

**Regresión y resultado:** nuevo test en `prompt.spec.ts` que exige la forma raíz objeto/`"tickets"` y prohíbe `Return an array`; test de pipeline en `generation.db.spec.ts` con un LLM scriptado que sigue literalmente la instrucción de reparación y devuelve objeto `{ tickets: [...] }` solo cuando el prompt lo pide. En rojo: el test de prompt falló mostrando `Return an array of 1 to 3 tickets` y el de pipeline devolvió 502 en vez de 200. En verde: `prompt.spec.ts` 9 tests pasados; test objetivo de DB 1 pasado.

### F3 — Reingesta concurrente de la misma fuente fallaba con `P2010`

**Causa:** `replaceSource` hacía `DELETE` e `INSERT` de los mismos `chunkId` deterministas en transacciones concurrentes bajo READ COMMITTED, sin lock por fuente; 3 de 4 requests admin devolvían 500 por clave duplicada.

**Control agregado:** `replaceSource` adquiere un lock consultivo de transacción parametrizado al inicio del mismo `$transaction`: `SELECT pg_advisory_xact_lock(hashtextextended(${source}, 0))`. Se conservan el reemplazo atómico, la idempotencia y el comportamiento con lista vacía.

**Regresión y resultado:** test DB del repositorio con 4 `replaceSource` concurrentes (`Promise.allSettled`, todos fulfilled y mismo conteo/IDs finales) y test DB admin con 4 `POST /api/admin/ingest` autorizados concurrentes dentro del límite de tasa (todos 200, sin 500 ni `P2010`, filas finales idénticas). En rojo: el repositorio rechazó por clave duplicada y el admin devolvió 500 en vez de 200. En verde: ambos tests objetivo pasaron.

### F4 — El chunker partía pares sustitutos UTF-16

**Causa:** `sliceBody` cortaba con índices de code units UTF-16; un emoji en el límite de `chunkSize` o `chunkOverlap` quedaba partido en surrogates sueltos y Prisma rechazaba el contenido (`unexpected end of hex escape`), dejando 0 filas.

**Control agregado:** `sliceBody` corta por code points Unicode con `Array.from(body)` para longitud, límites y slices, sin cambiar el texto ni los IDs para texto ASCII/BMP. Se mantienen el descarte de slices solo de espacios y el determinismo.

**Regresión y resultado:** tests unitarios en `chunker.spec.ts` con emoji/astrales en límites de `chunkSize=11` y con solapamiento, afirmando well-formed/UTF-8 y determinismo, más un test que fija contenidos y `chunkId` de texto ASCII/BMP; test DB en `ingestion.db.spec.ts` con corpus UTF-8 temporal con emoji en bordes, ingesta completa, contenidos almacenados well-formed y reingesta idempotente. En rojo: `chunker.spec.ts` falló por surrogates sueltos y la ingesta DB falló con `PrismaClientValidationError unexpected end of hex escape`. En verde: `chunker.spec.ts` 31 tests pasados; test objetivo de DB 1 pasado.

### F5 — `LazyLocalModelLoader` cargaba dos veces el modelo tras un timeout

**Causa:** al vencer el timeout de carga, `getRuntime` limpiaba la promesa en vuelo aunque `createRuntime` siguiera pendiente; la siguiente llamada iniciaba una segunda carga paralela (`starts=2`, `maxInFlight=2`).

**Control agregado:** el loader conserva una única promesa de carga en vuelo a través de los timeouts por llamada. Cada timeout rechaza su llamada con `ProviderError("timeout")` sin limpiar la carga en curso; las llamadas concurrentes o posteriores se adhieren a esa misma carga con su propio timeout. Al resolverse, cachea el runtime y limpia el pendiente; si la creación realmente rechaza, limpia el pendiente para reintentar y mapea errores no `ProviderError` a `ProviderError("model_unavailable")`. Las llamadas posteriores devuelven el runtime cacheado.

**Regresión y resultado:** tests unitarios en `local-embeddings.spec.ts` con `createRuntime` pendiente controlado y timeout corto: dos `getRuntime` consecutivos rechazan timeout con `starts=1` y `maxInFlight=1`, y al resolver la carga la siguiente llamada devuelve el runtime con `starts=1`; se agrega también el reintento tras un rechazo real de la carga. En rojo: `starts` fue 2 en vez de 1. En verde: `local-embeddings.spec.ts` 17 tests pasados.

### F6 — El límite de body de 16 KB se evadía con `Content-Type` no JSON

**Causa:** el límite de 16 KB solo estaba en el parser JSON de Express; тела `text/plain`, `application/octet-stream` o sin `Content-Type` no pasaban por él y el controller admin ejecutaba la ingesta con 200.

**Control agregado:** se registra un parser raw antes del parser JSON con el mismo límite de 16 KB y un predicado que cubre los requests que el parser JSON no procesa (todo lo que no sea `application/json`), de modo que cualquier `Content-Type` está acotado a 16 KB y responde 413 `PAYLOAD_TOO_LARGE` con el sobre estático existente. El parser JSON estricto y los caminos JSON válidos no cambian; un cuerpo no JSON no se acepta como JSON.

**Regresión y resultado:** tests HTTP en `admin-ingest.http.spec.ts` con cuerpos >16 KB para `application/json`, `text/plain`, `application/octet-stream` y sin `Content-Type`, todos 413 estáticos sin ejecutar ingesta, y un request JSON válido que atraviesa guards/parser y llega al controller. En rojo: los cuerpos no JSON grandes devolvieron 502 en vez de 413 (y ejecutaron la ingesta). En verde: `admin-ingest.http.spec.ts` y `generations.http.spec.ts` 21 tests pasados.

### F7 — El parser de body corría antes del auth y del rate limit admin

**Causa:** el parser JSON global y su handler se ejecutaban antes del controller admin; bodies malformados o grandes devolvían 400/413 sin 401 y no consumían el cupo de 5/60 s, y el rate limit se aplicaba antes del auth.

**Control agregado:** se movieron auth y rate limit a un middleware guard de admin instalado después de `featureGateMiddleware` y antes de los parsers raw y JSON. La normalización de ruta se comparte con el feature gate (`routeKeyForRequest`) para variantes de mayúsculas y barra final. El orden quedó: flag apagada 404 `NOT_FOUND`; token faltante/inválido 401 `UNAUTHORIZED`; límite de tasa 429 `RATE_LIMITED` con `Retry-After`; parser 400/413; controller de ingesta. El guard usa la misma instancia de `FixedWindowRateLimiter` de Nest, solo actúa sobre `POST /api/admin/ingest`, y el controller ya no duplica auth ni consume el límite. Los tokens faltantes o inválidos no consumen cupo. Generación conserva el comportamiento flag-primero (503 antes del parser).

**Regresión y resultado:** tests HTTP en `admin-ingest.http.spec.ts`: ráfaga con token válido y JSON malformado da 5 respuestas 400 y luego 429; ráfaga con token válido y cuerpos oversized da 5 respuestas 413 y luego 429; token ausente o inválido con JSON malformado u oversized da 401 y no consume cupo; variantes de ruta con mayúsculas/barra final se cubren; tests existentes de rate limit se ajustaron con reloj inyectado. En rojo la suite HTTP de admin tuvo 7 fallos, incluidos token ausente con body malformado devolviendo 400 en vez de 401, ráfaga oversized devolviendo 413 en vez de 429 y el test de no-conexión a DB devolviendo 400 en vez de 401. En verde: specs HTTP de admin y generaciones 21 tests pasados.

### F8 — Errores de body-parser devolvían 500 `INTERNAL_ERROR`

**Causa:** `errorCodeFor` solo reconocía `entity.too.large`, `entity.parse.failed` y `SyntaxError` con estado 400; errores de cliente como gzip inválido, charset no soportado o content-encoding no soportado caían a 500.

**Control agregado:** `errorCodeFor` mapea `entity.too.large` o estado 413 a `PAYLOAD_TOO_LARGE`; `entity.parse.failed`, `SyntaxError` con estado 4xx y cualquier error de body-parser con status/statusCode 400–499 a `BAD_REQUEST`; lo desconocido o no 4xx queda en `INTERNAL_ERROR`. Las respuestas siguen siendo estáticas y sin detalles; no se agregó ningún código de error ni cambió el contrato.

**Regresión y resultado:** tests HTTP en `admin-ingest.http.spec.ts` con token válido para gzip inválido con `Content-Encoding: gzip`, charset `application/json; charset=latin1` y content-encoding `compress`, todos 4xx estáticos `BAD_REQUEST` sin fugas; casos unitarios de `errorCodeFor` para estados 415, 413, 400 y 500. En rojo: gzip/charset/encoding devolvieron 500 en vez de 400 y el caso unitario devolvió 500 en vez de 400. En verde: specs HTTP 21 tests pasados y `npm test` completo 239 tests de API pasados.

### F9 — El mínimo de cita de 12 caracteres se contaba en code units UTF-16

**Causa:** `verifyCitations` usaba `normalizedQuote.length`, que cuenta code units UTF-16; 6 emoji tenían `length=12` y pasaban el mínimo. `FakeLlmProvider` también medía y recortaba la cita en code units UTF-16, pudiendo generar citas demasiado cortas o pares sustitutos partidos.

**Control agregado:** `verifyCitations` cuenta code points Unicode con `Array.from(normalizedQuote).length`. `FakeLlmProvider` mide el largo preferido y recorta el máximo de 80 code points usando code points, conservando la normalización de espacios, la comparación sensible a mayúsculas y el output para texto normal.

**Regresión y resultado:** tests unitarios en `citation-verifier.spec.ts` que rechazan 6 emoji, 11 code points mixtos/astrales y aceptan exactamente 12 code points/emoji; tests en `fake-llm.spec.ts` con chunks emoji/astrales que verifican citas well-formed de al menos 12 code points, máximo 80, substring normalizada y `verifyCitations` ok. En rojo: 6 emoji devolvió `ok:true` y `FakeLlmProvider` generó 3 tickets incluyendo un chunk corto en code points y una cita de borde no well-formed. En verde: `citation-verifier.spec.ts` y `fake-llm.spec.ts` 23 tests pasados.

### F10 — Timeouts de configuración aceptaban valores mayores a 2^31−1

**Causa:** `parseConfig` aceptaba `LLM_TIMEOUT_MS` y `EMBEDDINGS_TIMEOUT_MS` hasta `MAX_SAFE_INTEGER`; Node desborda delays mayores a `2_147_483_647` a 1 ms y los proveedores hacían timeout inmediato.

**Control agregado:** se define `MAX_TIMER_MS = 2_147_483_647` y se valida que ambos timeouts sean enteros entre 1 y ese máximo, con mensajes estáticos claros. Los defaults no cambian.

**Regresión y resultado:** tests en `env.spec.ts` que aceptan exactamente `2147483647` para ambos y rechazan `2147483648`, `3000000000` y valores de overflow con `ConfigValidationError`, path y mensaje esperados. En rojo: la base aceptó `2147483648` sin error. En verde: `env.spec.ts` 23 tests pasados.

### F11 — `LocalEmbeddingsProvider` aceptaba un vector de norma cero

**Causa:** `validateVector` validaba dimensión 384 y finitud pero no rechazaba el vector todo ceros; el repositorio lanzaba `RangeError` y Generación/Admin respondían 500 en vez de 502 `PROVIDER_ERROR`.

**Control agregado:** `validateVector` rechaza vectores de norma cero (incluido `-0`) con `ProviderError("invalid_vector")` tanto para `embedQuery` como para `embedDocuments`, manteniendo las validaciones existentes. Generación y Admin ya traducían `ProviderError` a 502 `PROVIDER_ERROR`.

**Regresión y resultado:** test unitario en `local-embeddings.spec.ts` que rechaza vectores cero para query y documents; tests DB en `generation.db.spec.ts` y `admin-ingest.db.spec.ts` inyectando un `LocalEmbeddingsProvider` con loader que devuelve ceros, esperando 502 `PROVIDER_ERROR` estático (sin llamada al LLM en Generación y sin filas en Admin). En rojo: el unitario devolvía el vector cero y Generación/Admin devolvían 500 en vez de 502. En verde: los tres tests objetivo pasaron.

## Límites y verificación

- Los cambios de código están commiteados en `fix/nucleo-rag-interrogate-findings` desde `origin/main` `84386a57ff06b4a851ee93d45f2e4fb71fd73157` hasta `7c2971d172d6b04e6ee227a5f49df68de23dfcde` (6 commits).
- No se modificaron contratos, modelo, dimensión 384, migraciones, esquema, índice HNSW, umbrales 400 MB / 30000 ms ni flags.
- `.prettierignore` agrega una exclusión exacta para `verification/evidence/nucleo-rag/interrogate.md` porque Prettier escanea ese informe local preexistente y prohibido; el archivo `interrogate.md` no se modificó.
- Se conservaron intactos `.gitleaks*`, `.env*`, `scripts/w2-deploy-wizard.sh`, contratos, migraciones y esquema. No se leyó ni imprimió ningún `.env*`.
- No se ejecutaron deploy, sync de Render, smoke HTTP, `embeddings:fetch`, `embeddings:bench`, benchmark real, evals ni llamadas reales a OpenRouter/red.
- Los checks reales están en [interrogate-fixes-checks.txt](interrogate-fixes-checks.txt): `npm ci` con `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` y lockfile sin cambios, `npm run typecheck` 0, `npm run lint` 0, `npm run boundaries` 0 (133 módulos, 451 dependencias, 0 violaciones), `npm run deadcode` 0 (solo 2 hints preexistentes), `npm test` 0 (API 26 archivos/239 tests; web 1 archivo/2 tests; contracts sin tests), `npm run build` 0 sin caché de embeddings, `npm run db:deploy` dos veces sobre la base fresca `brief_a_tickets_interrogate_fixes` (2 migraciones y luego `No pending migrations to apply.`), `npm run test:db` 0 (7 archivos/65 tests) sobre PostgreSQL 18.7 + pgvector 0.8.1, contrato DB verificado (`vector=0.8.1`, `vector(384) notnull=true`, índice HNSW cosine), base eliminada con conteo final 0, gitleaks local de `origin/main..7c2971d` con 6 commits y `no leaks found` exit 0, `git show --check` y `git diff --check` exit 0. La salida final esperada de `git status --short` tras commitear esta evidencia es solo `?? .audit/`, `?? scripts/w2-deploy-wizard.sh` y `?? verification/evidence/nucleo-rag/interrogate.md`; el lead re-confirma ambos checks git y gitleaks en el commit final.

## G2

**G2 sigue NO alcanzado.** `interrogate.md` es el informe inicial que motivó estos fixes; el ítem post-merge de `@pstack-interrogate` queda pendiente de repetir con el informe nuevo y sin hallazgos probados abiertos. También siguen pendientes el smoke de staging con `api-smoke.json`, la verificación de producción (`GET /api/status` con flags en `false` y `POST /api/admin/ingest` → 404), la actualización final del tablero tras el commit de evidencia, `@retro` y `/new`. No hubo merge, deploy ni cambios de flags en este cierre, y las evaluaciones de calidad siguen para `evals`/G3.
