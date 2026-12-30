# Interrogate ronda 3 — `nucleo-rag` (`6a2a7c9..35ac82a`)

Fecha: 2026-12-30
Alcance: `git diff nucleo-rag-start..HEAD` (`6a2a7c9..35ac82a`); base de la ronda 1 `84386a5`, base de la ronda 2 `d3eda99`; `main` = `origin/main` = `35ac82af56285d8aade77bf831a12a7b55b09820`.
Estado: **G2 NO alcanzado**. No se aplicaron fixes. Hay **3 hallazgos verificados nuevos/abiertos** (R3-1, R3-2, R3-3), todos en el worktree del lead con corridas reales. Se verificó el cierre de los casos reportados de N1–N5, F6/F7/F11 y la no regresión de F1–F5/F8–F10, con las salvedades residuales de abajo.
Informes anteriores preservados: [interrogate-round1.md](interrogate-round1.md) quedó intacto y el informe de la ronda 2 se renombró a [interrogate-round2.md](interrogate-round2.md) sin modificarlo. Este informe es la ronda 3 real en `verification/evidence/nucleo-rag/interrogate.md`.

## Intent

En mis palabras: la slice ingesta el corpus sintético en PostgreSQL/pgvector con chunking determinista, recuperación por similitud coseno y generación de tickets estructurada validada con Zod estricto, reparación acotada y citas verificadas contra fragmentos reales de chunks recuperados. Tests y staging usan proveedores falsos; producción queda con las flags apagadas. El objetivo adversarial es romper citas fabricadas, salida inválida o parcial del LLM, inyección de prompt, timeouts/429/5xx del proveedor, inyección SQL, bypass del admin de ingesta, reingesta no idempotente y fugas de briefs, prompts o claves en logs/errores, además de verificar los controles agregados en las rondas 1 y 2. Fuera de alcance de esta slice: UI, BYOK, rate limit de Generación/Demo/BYOK, topes de gasto y evals; el rate limit básico del endpoint admin sí está en la spec de `nucleo-rag`.

En esta ronda se verificó explícitamente que N1–N5 y F6/F7/F11 quedaron cerrados en los casos reportados (con los residuales R3-1/R3-2/R3-3 indicados), que F1–F5/F8–F10 no regresaron, y se agregaron ataques nuevos sobre los fixes de `35ac82a`.

## Cómo se ejecutó

Cuatro adversarios independientes trabajaron en worktrees separados en HEAD `35ac82a`:

- `/home/samuel/interrogate-worktrees/nucleo-rag-r3-1` · base `interrogate_r3_1` · informe individual `interrogate-round3-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r3-2` · base `interrogate_r3_2` · informe individual `interrogate-round3-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r3-3` · base `interrogate_r3_3` · informe individual `interrogate-round3-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r3-4` · base `interrogate_r3_4` · informe individual `interrogate-round3-findings.md`

El lead usó además el worktree limpio `/home/samuel/interrogate-worktrees/nucleo-rag-r3-lead` y la base `interrogate_r3_lead` para reejecutar cada hallazgo y los checks de cierre. Entorno: Node `v24.24.0`, PostgreSQL 18.7 + pgvector 0.8.1 en `127.0.0.1:55432`. Los comandos de DB usaron `DATABASE_URL`/`DIRECT_URL` exportados explícitamente; no se leyeron ni imprimieron `.env*`. No se tocó el checkout principal ni archivos trackeados; los repros quedaron sin versionar en los worktrees. No se ejecutaron deploy, sync con Render, smoke HTTP, `embeddings:fetch`, `embeddings:bench`, benchmark real, evals ni llamadas reales a OpenRouter/red.

Baseline del lead en `nucleo-rag-r3-lead`:

```bash
npm test
# API: Test Files 26 passed (26) · Tests 245 passed (245)
# Web: Test Files 1 passed (1) · Tests 2 passed (2)
# Contracts: sin tests, exit 0

DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r3_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r3_lead' \
npm run test:db
# Test Files 7 passed (7) · Tests 83 passed (83)
# Duration 29.78s
```

Corridas simultáneas de los cuatro adversarios produjeron timeouts incidentales de 5 s/30 s por carga del host. Un fallo único de HNSW/TOP_K=50 en el adversario 4 no se reprodujo en aislamiento ni en 15/15 iteraciones de stress ni en la segunda corrida DB completa; se documenta en Dropped y no se reporta como hallazgo de producto.

## Resumen de cierre N1–N5 y F1–F11

| ID | Estado ronda 3 | Evidencia principal |
|---|---|---|
| N1 | **Parcial / residual abierto en R3-1** | Variantes reportadas (0, -0, NaN, ±Inf, dimensión, tipo, sparse vector/lote, `1e39`, `1e308`, `1e50`, `1e-50`, `Number.MIN_VALUE`): 502 `PROVIDER_ERROR`, 0 filas, 0 LLM; pero vectores finitos float32 con norma² coseno sub/overflow (`1e-45`, `1e-25`, `1e20`, max float32) siguen aceptados → R3-1 |
| N2 | **Cerrado** | 20 iteraciones concurrentes de corpora distintos convergen a snapshot A o B completo (`badOutcomes:0`); Admin+CLI y `ingestCorpus`/`replaceCorpus` concurrentes completos; suites DB verdes |
| N3 | **Cerrado para límite 16 KB y JSON malformado; regresión de charset en R3-2** | Raw HTTP 60 casos, `failures:0`; `16384`/`16385` bytes, NBSP `0xA0`, `0x80`, gzip, chunked, duplicados y JSON malformado dan 200/413/400 estáticos sin filas ni embeddings; charset obs-text queda en R3-2 |
| N4 | **Cerrado** | Orden flag → rate limit → Bearer → parser verificado; tokens ausentes/inválidos consumen cupo (`5×401 → 429 RATE_LIMITED` con `Retry-After:60`); token válido tras cupo agotado da 429; ventanas válidas `5×400→429` y `5×413→429` |
| N5 | **Cerrado para >5461 chunks; residual de cantidad de fuentes en R3-3** | 5461/5462 chunks, 5462+1200 ≈ 6662, corpus de 6000 y Admin denso de 17677 chunks en lotes; rollback atómico íntegro ante NUL/clave duplicada; prune con 32768 fuentes falla → R3-3 |
| F1 | **Cerrado / sin regresión** | Churn 2000 filas sin TRUNCATE recupera 5 y TOP_K=50 devuelve 50 únicos con distancias ordenadas; Generación 200 tras churn; `f1-hnsw` y suite DB verdes |
| F2 | **Cerrado / sin regresión** | Prompt de reparación pide objeto raíz `{tickets}` sin “Return an array”; reparación literal devuelve 200 con `repairAttempts:1` |
| F3 | **Cerrado / sin regresión** | 4 HTTP concurrentes dan `[200,200,200,200]` con 108 filas idénticas en 3 iteraciones; 4 `replaceSource` concurrentes `fulfilled:40` sin `P2010`; N2 extiende a corpora distintos |
| F4 | **Cerrado / sin regresión** | Emoji/astral en bordes y overlap: chunks well-formed, roundtrip, deterministas; ingesta DB con emoji e idempotencia OK |
| F5 | **Cerrado / sin regresión** | Tras timeout, `starts=1`, `maxInFlight=1`; cachea runtime; rechazo real y throw síncrono reintentan; 5 waiters concurrentes una sola carga |
| F6 | **Cerrado** | 26 variantes de Content-Type/encoding y 60 casos raw N3 dan 413/400 sin ingesta; `application/json`, `text/plain`, octet-stream, sin CT, gzip inflado, chunked, duplicados y NBSP cubiertos |
| F7 | **Cerrado** | Dentro de cupo, token ausente/inválido + body roto/oversized da 401 antes del parser; con token válido da 400/413 y tras 5 intentos 429; flag apagada da 404 sin consumir cupo; paths sin bypass |
| F8 | **Sin regresión en parser canónico; brecha nueva en obs-text R3-2** | gzip/deflate inválido, charset latin1, encoding compress, JSON malformado → 400 estático sin 500/fugas; parser obs-text acepta charset no soportado/ignorado → R3-2 |
| F9 | **Cerrado / sin regresión** | 6/11 code points rechazados, 12 aceptados; FakeLlm 80 code points well-formed; tests unitarios verdes |
| F10 | **Cerrado / sin regresión** | `2147483647` aceptado; `2147483648`, `3000000000`, `9007199254740992`, 0, -1, 1.5, `+5`, `" 5 "` rechazados en ambos timeouts; timer máximo OK |
| F11 | **Cerrado para cero/variantes N1 reportadas; residual de norma en R3-1** | Cero, `-0`, NaN, ±Inf, dimensión, tipo, sparse, overflow/underflow a cero → 502 estático sin filas ni LLM; norma coseno no representable → R3-1 |

## Hallazgos nuevos/abiertos

Resumen:

| ID | Severidad | Hallazgo | Relación | Adversarios |
|---|---|---|---|---|
| R3-1 | Media-baja | Vectores con componentes finitos float32 pero norma² coseno no representable siguen aceptándose: Admin 200 con filas, distancias `NaN`/`NULL` y Generación 200 con chunks arbitrarios y LLM | Residual directo de N1/F11 | 1, 2, 3, 4 (y lead) |
| R3-2 | Baja-media | El parser JSON obs-text acepta charset no soportado o enmascarado y ejecuta la ingesta con 200 en vez de 400 estático | Regresión/brecha de F8 introducida por el parser nuevo de N3 | 1 (y lead) |
| R3-3 | Baja | El prune de fuentes agota el límite de bind variables con 32 768 fuentes (`P2035`), aunque el rollback deja el corpus intacto | Residual de N5 (el INSERT por lotes está corregido; el `NOT IN` sigue sin lotear) | 1 (y lead) |

### R3-1 — Vectores finitos float32 con norma² fuera de rango en cosine: Admin 200, distancias `NaN`, Generación 200 con LLM

**Severidad:** Media-baja. **Relación:** residual directo de N1/F11. **Adversarios:** 1, 2, 3 y 4 (reproducido también por el lead).

**Comando del lead (desde `nucleo-rag-r3-lead`, base `interrogate_r3_lead`, TSX_TSCONFIG_PATH=`apps/api/tsconfig.json`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r3_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r3_lead' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r3/n1-magnitude-residual.mts
```

**Salida real del lead (extracto; las 6 variantes se comportaron igual):**

```text
BRIEF length=63 (valid=true)
{"variant":"float32-min-subnormal-1e-45","provider":"ACCEPTED","directCosineDistance":"null","adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfter":108,"searchDistances":["null-distance","null-distance","null-distance"],"generationStatus":200,"llmCalls":1,"generationSummary":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}}}
{"variant":"tiny-1e-25","provider":"ACCEPTED","directCosineDistance":"null","adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfter":108,"searchDistances":["null-distance","null-distance","null-distance"],"generationStatus":200,"llmCalls":1,"generationSummary":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}}}
{"variant":"tiny-single-1e-25","provider":"ACCEPTED","directCosineDistance":"null","adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfter":108,"searchDistances":["null-distance","null-distance","null-distance"],"generationStatus":200,"llmCalls":1,"generationSummary":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}}}
{"variant":"large-1e20","provider":"ACCEPTED","directCosineDistance":"null","adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfter":108,"searchDistances":["null-distance","null-distance","null-distance"],"generationStatus":200,"llmCalls":1,"generationSummary":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}}}
{"variant":"large-single-1e20","provider":"ACCEPTED","directCosineDistance":"null","adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfter":108,"searchDistances":["null-distance","null-distance","null-distance"],"generationStatus":200,"llmCalls":1,"generationSummary":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}}}
{"variant":"float32-max","provider":"ACCEPTED","directCosineDistance":"null","adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfter":108,"searchDistances":["null-distance","null-distance","null-distance"],"generationStatus":200,"llmCalls":1,"generationSummary":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}}}
```

**Por qué rompe el intent:** `LocalEmbeddingsProvider.validateVector` y `DocumentChunkRepository.serializeVector` exigen dimensión/densidad, finitud JS, `Math.fround(value)` finito y que *algún* componente sea distinto de cero en float32. No validan que la norma² que pgvector usa para cosine (`<=>`) sea finita y no nula. Un vector con todos los componentes `1e-45`/`1e-25` pasa la validación, su norma² subdesborda a 0 en la aritmética float32 del coseno y `<=>` devuelve `NaN` (Prisma/JSON lo expone como `null`); `1e20`/max float32 hacen desbordar la norma a infinito y también degeneran. El proveedor acepta, Admin responde `200` y persiste 108 filas, `searchByEmbedding` devuelve distancias nulas y Generación responde `200` con chunks arbitrarios y `llmCalls=1`. El control de N1/F11 exige `ProviderError("invalid_vector")` → 502 `PROVIDER_ERROR` estático, 0 filas, 0 LLM y ninguna distancia `NaN`.

**Control faltante:** validar en `LocalEmbeddingsProvider` (y en el borde del repositorio) que la norma L2/norma² en precisión float32 de pgvector sea finita y no nula (o rechazar magnitudes que sub/desborden cosine), con tests unitarios y DB/HTTP para `1e-45`, `1e-25`, `1e20` y max float32 esperando 502 sin filas ni LLM.

### R3-2 — Parser JSON obs-text acepta charset no soportado/enmascarado y ejecuta la ingesta (200 en vez de 400)

**Severidad:** Baja-media. **Relación:** regresión/brecha de F8 en el parser nuevo `parseObsTextJsonBody` de N3. **Adversario:** 1 (el lead observó independientemente la misma familia).

**Comando del lead (desde `nucleo-rag-r3-lead`, base `interrogate_r3_lead`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r3_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r3_lead' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r3/obs-charset-bypass.mts
```

**Salida real del lead:**

```text
{"label":"control-canonical-unsupported-utf-foo","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
{"label":"obs-unsupported-utf-foo","status":200,"expected":400,"body":"{\"documents\":4,\"chunks\":108}","rows":108}
{"label":"control-canonical-quoted-mask-latin1","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
{"label":"obs-quoted-mask-latin1","status":200,"expected":400,"body":"{\"documents\":4,\"chunks\":108}","rows":108}
{"label":"control-canonical-utf16-with-utf8-body","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
{"label":"obs-utf16-with-utf8-body","status":200,"expected":400,"body":"{\"documents\":4,\"chunks\":108}","rows":108}
```

**Por qué rompe el intent:** el contrato de F8 exige que un charset/encoding no soportado responda 400 `BAD_REQUEST` estático, sin ejecutar ingesta ni escribir filas. Con `Content-Type` obs-text (`application/json\u00a0; ...`), `charsetParameter` parte por `;` sin respetar comillas y ve `charset=utf-8` dentro de `foo="a; charset=utf-8"; charset=latin1`; además la comprobación `charset.startsWith("utf-")` acepta `utf-foo` (iconv/body-parser canónico lo rechaza) y `utf-16` (se declara UTF-16, pero se decodifica siempre como UTF-8). Las tres variantes obs-text devuelven 200 con 108 filas mientras los controles canónicos devuelven 400 con 0 filas. El límite de 16 KB sigue aplicándose (no es una evasión de tamaño ni de auth), pero el parser obs-text no respeta la validación de charset de F8.

**Control faltante:** parsear correctamente parámetros entre comillas o reutilizar la misma validación/decodificación de charset que body-parser/iconv; rechazar cualquier charset no soportado (o distinto de UTF-8 si el parser obs-text solo decodifica UTF-8) con 400 estático antes de ejecutar la ingesta; cubrir `utf-foo`, `utf-16` con body UTF-8, `latin1` enmascarado con comillas y charset válido en tests HTTP crudos.

### R3-3 — Prune de 32 768 fuentes supera el límite de bind variables (`P2035`), residual de N5

**Severidad:** Baja (caso extremo de cantidad de fuentes; el rollback preserva el corpus previo). **Relación:** residual de N5; el INSERT ya usa lotes de 1000, pero `deleteSourcesNotInTransaction` sigue armando `NOT IN (${Prisma.join(sources)})` con un parámetro por fuente. **Adversario:** 1 (el adversario 2 lo vio pero lo descartó por timeout con carga; el lead lo reprodujo en limpio).

**Comando del lead (desde `nucleo-rag-r3-lead`, base `interrogate_r3_lead`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r3_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r3_lead' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r3/n5-source-count-residual.mts
```

**Salida real del lead:**

```text
{"stage":"files-written","count":32768,"filesMs":193}
{"stage":"ingest-error","errorSummary":"P2035:  Invalid `prisma.$executeRaw()` invocation: Assertion violation on the database: `too many bind variables in prepared statement, expected maximum of 32767, received 32768`","ms":14527}
{"stage":"after-failure","rowsBefore":1,"rowsAfter":1,"rollbackIntact":true}
```

**Por qué rompe el intent:** un directorio de corpus válido para `loadCorpus` (32768 fuentes `.md`, una con contenido y el resto vacías) hace que `IngestionService.ingestCorpus` falle con `P2035` al superar 32767 bind variables en el prune; la promesa nunca devuelve el resumen agregado y el CLI/Admin fallan. El rollback atómico deja `rowsBefore=rowsAfter=1`, así que no hay corrupción parcial (a diferencia del N5 original), pero la ingesta de un corpus aceptado no completa y el límite no está documentado. El bucle también ejecuta un `DELETE` por cada grupo aunque tenga 0 chunks, lo que agrava el costo (14,5 s solo en este host con 32768 fuentes). Un corpus fijado de 4 fuentes no lo alcanza, por lo que la severidad es baja.

**Control faltante:** lotear el prune o usar un array parametrizado (`= ANY($1::text[])`) en lugar de un bind por fuente, y omitir grupos con 0 chunks; agregar test de borde de cantidad de fuentes (o documentar/rechazar explícitamente un máximo de fuentes) y verificar resumen/rollback.

## Verificación de cierre (salidas reales del lead)

Todos los comandos de abajo se ejecutaron en `nucleo-rag-r3-lead` con `DATABASE_URL`/`DIRECT_URL` = `interrogate_r3_lead`, `TSX_TSCONFIG_PATH=apps/api/tsconfig.json`, `node --import tsx <script>` salvo que se indique.

### N1 / F11 — variantes reportadas cerradas; residual R3-1

```bash
node --import tsx repro-r3/n1-standard-closure.mts
```

```text
{"variants":11,"providerRejectedAll":true,"adminPass":11,"generationPass":11}
```

`f11-vector-variants.ts` confirmó además `ProviderError invalid_vector`/502/0 filas/0 LLM para cero, `-0`, NaN, Infinity, dimensión 383, string, `1e39`, `1e308`, `1e-50`, `Number.MIN_VALUE`, sparse y `1e39` con resto normal; el adversario 4 cubrió además `1e50` con el mismo rechazo. **Las variantes reportadas de N1/F11 quedan cerradas; R3-1 deja abierto el borde de norma coseno no representable.**

### N2 — concurrencia de corpora distintos, cerrada

```bash
node --import tsx repro-r3/n2-concurrency.mts
```

```text
{"case":"snapshots","aRows":20,"bRows":16}
{"case":"concurrent-distinct-corpora","iterations":20,"bad":0,"empty":0,"winnersA":0,"winnersB":20}
```

Las 20 iteraciones terminaron con uno de los dos snapshots completos (nunca vacío ni parcial); la suite DB de 83 tests incluye además Admin+CLI y `IngestionService` concurrentes. La concurrencia de la misma fuente (F3) se confirmó con `f3-concurrency.ts`: 3 iteraciones HTTP `[200,200,200,200]` con 108 filas idénticas y 4 `replaceSource` concurrentes `fulfilled:40`.

### N3 / F6 — límite 16 KB y JSON malformado, cerrado en body; R3-2 para charset

```bash
node --import tsx repro-r3/n3-body-fuzz.mts
node --import tsx repro-r3/probe-obs-gzip.mts
```

```text
{"cases":60,"failures":0}
{"label":"obs-gzip-oversized","status":413,"expected":413,"embedDelta":0}
{"label":"obs-gzip-malformed","status":400,"expected":400,"embedDelta":0}
{"label":"obs-gzip-valid","status":502,"expected":502,"embedDelta":1}
{"label":"obs-gzip-invalid-bytes","status":400,"expected":400,"embedDelta":0}
```

`f6-body-limit.ts` probó 26 variantes de Content-Type (JSON, mayúsculas, parámetros, texto, octet-stream, sin/empty CT, `+json`, multipart, XML, listas/duplicados, chunked) y todas dieron 413/400 sin ejecutar ingesta; el borde exacto 16384/16385 y NBSP `0xA0`/`0x80` quedó cubierto en los 60 casos del fuzz y los scripts de adversarios. **Cierre de N3/F6 en cuerpo y parseo; brecha de charset en R3-2.**

### N4 / F7 — rate limit y orden de guardas, cerrado

```bash
node --import tsx repro-r3/n4-guard-order.mts
node --import tsx repro-r3/probe-paths.mts
```

```text
{"stage":"flag-disabled-8x","statuses":[404,404,404,404,404,404,404,404],"embedCalls":0}
{"stage":"missing-token-burst","statuses":[401,401,401,401,401,429],"sixthBody":{"error":{"code":"RATE_LIMITED","message":"Rate limited"}},"retryAfter":"60","embedCalls":0}
{"stage":"invalid-token-burst","withinQuotaOversized":{"status":401,"body":{"error":{"code":"UNAUTHORIZED","message":"Unauthorized"}}},"firstFiveInvalidStatuses":[401,401,401,401,401],"sixthInvalid":{"status":429,"body":{"error":{"code":"RATE_LIMITED","message":"Rate limited"}},"retryAfter":"60"},"validAfterExhausted":{"status":429,"body":{"error":{"code":"RATE_LIMITED","message":"Rate limited"}}},"embedCalls":0}
{"stage":"valid-token-windows","firstWindow":[400,400,400,400,400,429],"secondWindow":[413,413,413,413,413,429],"embedCalls":0}
```

`probe-paths` probó 18 variantes de path (mayúsculas, trailing slash, slashes dobles, dot segments, `%xx`, `;`, query, absolute-form, backslash): sin auth solo 401/404 y `embedDelta=0`; con auth solo las rutas canónicas/query/absolute-form llegan al controller. **N4/F7 cerrados; los tokens inválidos/ausentes consumen cupo y el orden flag → rate limit → Bearer → parser se cumple.**

### N5 — >5461 chunks en lotes y rollback, cerrado; R3-3 aparte

```bash
node --import tsx repro-r3/n5-batches-rollback.mts
```

```text
{"case":"replaceSource-5462","inserted":5462,"rowCount":5462,"hasFirst":true,"hasLast":true}
{"case":"replaceCorpus-rollback-after-5462","failed":true,"failure":"P2010: ... raw query failed ... invalid byte sequence ...","rowsBefore":["seed-00000"],"rowsAfter":["seed-00000"],"rollbackIntact":true}
{"case":"boundaries","insertedCounts":[5461,5462],"remainingRows":10923}
```

Los adversarios adicionales confirmaron 5462+1200 y Admin denso de hasta 17677 chunks con 200 y filas exactas, y rollback intacto ante conflicto PK/NUL. **N5 cerrado para el defecto reportado (chunks por fuente y atomicidad); R3-3 queda como borde separado de cantidad de fuentes.**

### F1–F5, F8–F10 — sin regresión en los casos originales

Salidas reales del lead con los scripts de la ronda 2:

```text
f1-hnsw: {"stage":"before replaceSource","liveRows":2000,"retrieved":5}
{"stage":"after replaceSource churn","liveRows":2000,"retrieved":5,"first":"far-00000","distancesSorted":true}
{"stage":"GenerationService.generate after churn","status":200,"tickets":5,"repairAttempts":0,"retrievedChunkCount":5}
{"stage":"TOP_K=50 with 2000 live rows","returned":50,"unique":50,"first":"near-00000","allNear":true}

f2-repair-prompt: repairSaysArray= false; repairSaysRootObject= true; repairSaysTicketsField= true; {"result":"OK","tickets":1,"repairAttempts":1,"llmCalls":2}

f4-surrogate: boundary-size11/overlap-codepoints/zwj/all-astral: wellFormed=true, roundtrip=true, deterministic=true; db-ingest-emoji-boundary rows=2 idempotent=true

f5-loader: timeout+pending starts=1 maxInFlight=1; resolve caches same runtime; real rejection clears pending attempts=2; sync throw retry; 5 concurrent waiters starts=1 maxInFlight=1 allSame=true

f8-body-parser-errors: malformed/charset latin1/encoding compress/invalid gzip/deflate → 400 estático leak=false (13 casos); gzip inflado oversized → 413; gzip válido pequeño → 502 del spy

f9-citation: 6/11 emoji → quote_too_short; 12 emoji/mixed/zwj/combining → ok; FakeLlm 80 code points wellFormed=true

f10-timeouts: 2147483647 aceptado; 2147483648/3000000000/... rechazados en LLM_TIMEOUT_MS y EMBEDDINGS_TIMEOUT_MS; max timeout inference ok
```

`npm test` completo (245 API + 2 web) y `npm run test:db` completo (83 tests) quedaron verdes en el lead. F8 mantiene su comportamiento original en el parser canónico; la brecha nueva es R3-2 en el parser obs-text.

## Dropped

- **Adversario 1 — 0 hallazgos presentados descartados (3/3 conservados: R3-1, R3-2, R3-3).** Candidatos propios no reportados: componente tiny mixto con uno normal no produce NaN; 4128 combinaciones de Content-Type sin discrepancia entre `isJsonContentType` y `type-is`; gzip/charset plano obs-text con 413/400/502 esperados; paths/rate/minúsculas/mayúsculas sin bypass; churn HNSW con `replaceCorpus` 3×2000 con distancias finitas; sin fugas en caminos nuevos. El caso de 32768 fuentes que el adversario 2 descartó por timeout/lentitud se conserva como R3-3 porque el lead lo reprodujo en limpio (`P2035` en 14,5 s, rollback íntegro).
- **Adversario 2 — 1 hallazgo conservado (R3-1); 4 candidatos descartados.** Descartó NBSP/obs-text interno y `application/json, application/json` pequeños malformados (el límite de 16 KB sigue dando 413 y el body se ignora por contrato en no-JSON), vtab `0x0B` (Node responde 400 antes de Express), headers Content-Type duplicados/chunked (413/400 esperados) y prune de 32768 fuentes vía CLI/lotes (lo vio con `P2028`/límite de extremo, pero el lead y el adversario 1 lo reprodujeron como R3-3). También descartó paths/auth sin bypass y dejó la inconsistencia de charset `utf-16` obs-text como observación sin invariante fallido; el lead y el adversario 1 la confirmaron como R3-2 con controles canónicos 400 vs obs 200.
- **Adversario 3 — 1 hallazgo conservado (R3-1); 6 candidatos descartados.** Descartó Content-Type duplicado/lista y body JSON roto pequeño (no hay evasión de tamaño ni de auth), inconsistencia `utf-16` obs-text (la clasificó sin bypass de límite/auth; el lead la conserva en R3-2 porque ejecuta ingesta con 200 frente al 400 canónico), rate limit antes de Bearer (comportamiento exigido por N4), provider custom con `RangeError` (no hay provider custom en la composición de producto), prune de >32767 fuentes (candidato teórico no ejecutado por ese adversario) y timeouts de suites simultáneas (incidentales, no reproducidos en focalizado). `1e-21` con distancias finitas se descartó correctamente; solo las magnitudes que degeneran cosine se reportan en R3-1.
- **Adversario 4 — 1 hallazgo conservado (R3-1); 5 candidatos descartados.** Descartó un fallo único de HNSW/TOP_K=50 en una corrida concurrente (no reproducido en aislamiento, 15/15 stress y segunda corrida DB completa), body JSON roto pequeño con Content-Type no-JSON (administrador ignora body; límite 413 sigue), charset inválido con body >16 KB que devuelve 400 en vez de 413 (ambos rechazan sin ingesta, estático), parámetros entrecomillados near-JSON que dan falso 400 seguro, y discrepancias exactas de redondeo float32 (sin explotación; el problema real es la norma en R3-1). También probó paths/chunked/duplicados/XFF/fugas sin hallazgo.

### Superficies atacadas sin hallazgo verificado

- Inyección SQL en recuperación/ingesta: `$queryRaw`/`$executeRaw` parametrizados, `hashtextextended`, `set_config`, vector serializado y `TOP_K` validado; tests DB adversariales verdes.
- Citas fabricadas/cruzadas/no-substring/case mismatch y `chunkId` no recuperado: rechazadas por `verifyCitations`; F9 sin regresión.
- Inyección de prompt, fugas de briefs, prompts, claves o contenido en respuestas, errores o logs: respuestas de error nuevas (400/401/404/413/429/500/502) estáticas sin stack ni secretos; logs revisados sin centinelas.
- Bypass de feature gate/auth/rate limit por paths (mayúsculas, trailing slash, slashes dobles, dot segments, `%xx`, `;`, backslash, query, absolute-form, `%00`): sin bypass; flag apagada 404 antes de consumir cupo.
- `Content-Type` duplicado, chunked, gzip/deflate/br, charset/encoding no soportado en el parser canónico, límite exacto 16384/16385: 4xx/413 estáticos o llegada al controller esperada; N3/F6 cerrado en tamaño/parseo, R3-2 en charset obs-text.
- Rate limit admin: tokens inválidos/ausentes consumen cupo, `X-Forwarded-For` no evade, ventanas 400/413→429 y token válido tras cupo 429; N4/F7 cerrados.
- HNSW/recuperación: churn 2000 sin TRUNCATE, TOP_K 50, exactitud/orden y concurrencia de reemplazos; sin regresión de F1/F3/N2.
- Modelo local lazy: timeout no duplica carga, rechazo real reintenta, sin descarga runtime/CI; sin regresión F5.
- Persistencia de Briefs/resultados y esquema: solo `DocumentChunk`; Generación no persiste; sin hallazgo.
- `LLM_MODEL` y flags: sin cambios; no se ejecutó deploy, smoke, fetch, benchmark, evals ni OpenRouter real.

## Nota de gate

Con los hallazgos probados abiertos de esta ronda (**R3-1** residual de N1/F11, **R3-2** regresión de charset en el parser obs-text y **R3-3** residual de N5 con 32768 fuentes), el ítem de G2 “[`@pstack-interrogate` post-merge sin hallazgos probados abiertos]” sigue **NO cumplido** y el interrogate debe repetirse tras corregir estos residuales en un chat nuevo. N2–N5, F6/F7 y los casos originales de F1–F11 no muestran otras regresiones en esta ronda. No se aplicaron fixes, no se modificó código de producto, no se hizo merge/deploy ni cambios de flags; siguen pendientes el smoke de staging, la verificación de producción, `@retro` y `/new` según el tablero.
