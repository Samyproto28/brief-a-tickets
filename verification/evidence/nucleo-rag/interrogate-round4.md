# Interrogate ronda 4 — `nucleo-rag` (`6a2a7c9..98c9dff`)

Fecha: 2026-12-30
Alcance: `git diff nucleo-rag-start..HEAD` (`6a2a7c9..98c9dff`); base de la ronda 1 `84386a5`, base de la ronda 2 `d3eda99`, base de la ronda 3 `35ac82a`; `main` = `origin/main` = `98c9dffafecc540f66f1b1f0edffa9073bfe0ba5`.
Estado: **G2 NO alcanzado**. No se aplicaron fixes. Hay **2 hallazgos verificados nuevos/abiertos** (R4-1 y R4-2), ambos reejecutados por el lead con corridas reales. Se verificó el cierre de los casos reportados de R3-1, R3-2 y R3-3, el cierre de N1–N5 y F1–F11 en sus casos originales, y la no regresión general, con las salvedades residuales de abajo.
Informes anteriores preservados: [interrogate-round1.md](interrogate-round1.md), [interrogate-round2.md](interrogate-round2.md) e [interrogate-round3.md](interrogate-round3.md) quedaron intactos. Este informe es la ronda 4 real en `verification/evidence/nucleo-rag/interrogate.md`.

## Intent

En mis palabras: la slice ingesta el corpus sintético en PostgreSQL/pgvector con chunking determinista, recuperación por similitud coseno y generación de tickets estructurada validada con Zod estricto, reparación acotada y citas verificadas contra fragmentos reales de chunks recuperados. Tests y staging usan proveedores falsos; producción queda con las flags apagadas. El objetivo adversarial es romper citas fabricadas, salida inválida o parcial del LLM, inyección de prompt, timeouts/429/5xx del proveedor, inyección SQL, bypass del admin de ingesta, reingesta no idempotente y fugas de briefs, prompts o claves en logs/errores, además de verificar los controles agregados en las rondas 1, 2 y 3. Fuera de alcance de esta slice: UI, BYOK, rate limit de Generación/Demo/BYOK, topes de gasto y evals; el rate limit básico del endpoint admin sí está en la spec de `nucleo-rag`.

En esta ronda se verificó explícitamente que las variantes reportadas de R3-1, R3-2 y R3-3 quedaron cerradas, que N1–N5 y F1–F11 no muestran regresiones nuevas en sus casos originales, y se agregaron ataques nuevos sobre los fixes de `98c9dff`. Los bordes nuevos encontrados son R4-1 (residual directo de R3-1/N1/F11) y R4-2 (residual de framing de R3-2/F8).

## Cómo se ejecutó

Cuatro adversarios independientes trabajaron en worktrees separados en HEAD `98c9dff`:

- `/home/samuel/interrogate-worktrees/nucleo-rag-r4-1` · base `interrogate_r4_1` · informe individual `interrogate-round4-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r4-2` · base `interrogate_r4_2` · informe individual `interrogate-round4-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r4-3` · base `interrogate_r4_3` · informe individual `interrogate-round4-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r4-4` · base `interrogate_r4_4` · informe individual `interrogate-round4-findings.md`

El lead usó además el worktree limpio `/home/samuel/interrogate-worktrees/nucleo-rag-r4-lead` y la base `interrogate_r4_lead` para correr el baseline, reejecutar cada hallazgo y verificar los cierres. Entorno: Node `v24.24.0`, PostgreSQL 18.7 + pgvector 0.8.1 local en `127.0.0.1:55432` (clúster descartable recién inicializado en `/tmp/pgdata`, binarios extraídos en `/tmp/pgroot`). Los comandos de DB usaron `DATABASE_URL`/`DIRECT_URL` exportados explícitamente; no se leyeron ni imprimieron `.env*`. No se modificaron archivos trackeados ni código de producto; los repros y reportes individuales quedaron sin versionar en los worktrees. No se ejecutaron deploy, sync con Render, smoke HTTP, `embeddings:fetch`, `embeddings:bench`, benchmark real, evals ni llamadas reales a OpenRouter/red.

Baseline del lead en `nucleo-rag-r4-lead`:

```bash
npm test
# API: Test Files 26 passed (26) · Tests 249 passed (249)
# Web: Test Files 1 passed (1) · Tests 2 passed (2)
# Contracts: sin tests, exit 0

DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_lead' \
npm run test:db
# Test Files 7 passed (7) · Tests 105 passed (105)
# Duration 48.61s
```

Las cuatro bases y la del lead quedaron con `"DocumentChunk"` en 0 filas al terminar las corridas. Los logs crudos del lead quedaron en `/tmp/opencode/interrogate-r4-raw/`.

## Cierre de los hallazgos de la ronda 3

| ID | Estado ronda 4 | Evidencia principal |
|---|---|---|
| R3-1 | **Cerrado en las variantes reportadas; residual abierto R4-1** | Lead: `r3-1-magnitude-closure.mts` con 7 variantes (`1e-45`, `1e-25`, `1e20`, float32 max, llenas y single): provider y repository rechazan, Admin 502 estático con 0 filas y Generación 502 estático con 0 LLM; `n1-magnitude-residual` 6/6 rechazadas; adversario 4: 20 variantes 502/0 filas/0 LLM. Pero R4-1 muestra vectores finitos en el borde de norma/redondeo que siguen aceptados → N1/F11 no cerrados plenamente |
| R3-2 | **Cerrado con body o `Content-Length: 0`; residual abierto R4-2 sin framing** | Lead: `obs-charset-bypass.mts` 6/6 (obs-text ofensivos y controles canónicos) 400 estático, 0 filas; adversario 2: 69/69 casos y 400 headers fuzz sin 500; adversario 4: 25 headers inválidos 400/0 filas, 10 válidos aceptados. Pero R4-2 muestra un request sin `Content-Length`/`Transfer-Encoding` que saltea la validación de charset y ejecuta ingesta 200/108 filas |
| R3-3 | **Cerrado** | Lead: corpus de 32 768 fuentes completó `{"documents":32768,"chunks":1}` en 18 171 ms sin `P2035`; rollback con 32 768 fuentes y fallo `P2010` dejó `seed-1` intacto (`rowsBefore=rowsAfter=1`, `rollbackIntact:true`). Adversarios 1 y 4: prune con 32 768 retenidas, grupos duplicados/vacíos, fuentes con caracteres especiales, rollback y grupos de 5461/5462 correctos |

## Resumen de cierre N1–N5 y F1–F11

| ID | Estado ronda 4 | Evidencia principal |
|---|---|---|
| N1 | **Parcial / residual R4-1** | Variantes reportadas: 11/11 cerradas y 7/7 magnitudes del lead rechazadas en provider/repositorio/Admin/Generación con 502 static, 0 filas y 0 LLM; vector cero/NaN/±Inf/dimensión/tipo/sparse/`1e39`/`1e308`/`1e50`/`1e-50`/MIN_VALUE rechazados. Residual R4-1 en vectores float32 finitos cerca del máximo |
| N2 | **Cerrado** | Lead: 20 iteraciones concurrentes de corpora distintos con `bad:0 empty:0`, ganadores completos A/B; adversario 1: 20 iteraciones `bad0/empty0`; adversario 4: 10 iteraciones `bad0/empty0`; suites DB verdes |
| N3 | **Cerrado** | Lead: `n3-body-fuzz` 60/60, `probe-obs-gzip` 413/400/502/400 esperados; adversario 2: 153 casos de framing/encoding/límites exactos 16384/16385, chunked, gzip/deflate/br/zstd, duplicados, todos sin bypass; adversario 4: 16/16. R4-2 es validación de charset en request sin body/framing, no bypass del límite de 16 KB |
| N4 | **Cerrado** | Lead: flag off 8×404; tokens ausentes/inválidos 5×401→429 `RATE_LIMITED` con `Retry-After:60`; válido tras cupo 429; ventanas válidas 5×400→429 y 5×413→429; paths sin bypass. Adversario 2: 12 checks, 37 paths; adversario 3: guardas/rate limit/logs limpios. R4-2 requiere Bearer válido y no evade auth ni rate limit |
| N5 | **Cerrado** | Lead: insert de 5462 chunks en lotes, rollback atómico tras 5462+fallo, límites 5461/5462 (`remainingRows:10923`); 32 768 fuentes sin `P2035`; adversariales 1/4 de lotes, rollback y prune |
| F1 | **Cerrado / sin regresión** | Lead `f1-hnsw`: churn 2000 filas, búsqueda 5 y `TOP_K=50` 50 únicos ordenados, Generación 200 tras churn; adversario 1: churn también vía `replaceCorpus`; adversario 4: tests DB focalizados HNSW/TOP_K en verde |
| F2 | **Cerrado / sin regresión** | Lead: repair prompt pide objeto raíz `{tickets}` sin “Return an array” y reparación literal da 200 con `repairAttempts:1`; adversarios 3 y 4: unit/E2E de reparación en verde |
| F3 | **Cerrado / sin regresión** | Lead: 4 HTTP concurrentes `[200,200,200,200]` con 108 filas y 4 `replaceSource` `fulfilled:40` ×3 iteraciones; adversario 1: igual; adversario 4: HTTP y repositorio en verde |
| F4 | **Cerrado / sin regresión** | Lead: emoji/astral en bordes, overlap, ZWJ y roundtrip/determinismo; ingesta DB idempotente; adversario 4: chunker y DB focalizados verdes |
| F5 | **Cerrado / sin regresión** | Lead: timeout con un solo load (`starts=1`, `maxInFlight=1`), caché, rechazo/throw síncrono reintentan, 5 waiters; adversarios 3 y 4: igual, incluido timeout→late reject |
| F6 | **Cerrado / sin regresión** | Lead: 26 variantes de Content-Type/encoding y 60 casos raw con 413/400 sin ingesta; adversario 2: 153 casos con chunked/gzip/deflate/br/zstd/límites exactos. R4-2 no evade límite de body porque no hay body HTTP |
| F7 | **Cerrado / sin regresión** | Lead: orden flag→rate→Bearer→parser, tokens inválidos consumen cupo, ventanas 400/413→429, paths sin bypass; adversarios 2 y 3: matrices de auth/rate/paths y logs sin fugas; adversario 4: `guardEmbeds:0` y `n4Ok:true` |
| F8 | **Cerrado con body/CL0; residual abierto R4-2** | Lead: gzip/deflate inválido, charset latin1, encoding compress y JSON malformado → 400 estático sin fugas; parser canónico sin cambios; adversario 2: 153 casos de encoding/charset; adversario 4: 25 headers inválidos 400/0 filas. El parser obs-text quedó corregido; R4-2 es el salteo de validación cuando `type-is.hasBody` es falso |
| F9 | **Cerrado / sin regresión** | Lead: 11 code points rechazados, 12 aceptados, FakeLlm 80 code points bien formados; adversario 3: citas astrales, normalización, fabricadas/no recuperadas rechazadas y E2E de cita emoji; adversario 4: unitarios en verde |
| F10 | **Cerrado / sin regresión** | Lead: `2147483647` aceptado y valores fuera de rango/formato rechazados en ambos timeouts, timer máximo OK; adversario 3: 429/503/timeout con reintento único, 400/JSON inválido sin reintento, sin filtrar key/body, max timeout OK |
| F11 | **Parcial / residual R4-1** | Lead: variantes reportadas (`zero`, `-0`, NaN, ±Inf, dimensión, tipo, sparse, `1e39`, `1e308`, `1e50`, `1e-50`, MIN_VALUE) rechazadas con 502/0 filas/0 LLM; adversario 1: 12/12 variantes rechazadas; adversario 4: 20 variantes 502/0 filas/0 LLM. El residual R4-1 deja abierto el control de vectores en el borde superior de norma |

## Hallazgos nuevos/abiertos

Resumen:

| ID | Severidad | Hallazgo | Relación | Adversarios |
|---|---|---|---|---|
| R4-1 | Media-baja | Vectores finitos float32 que pasan `isValidEmbeddingVector` en el borde de norma/redondeo producen coseno `NaN`/`null` en pgvector: Admin 200 con 108 filas, búsqueda con distancias `null` y Generación 200 con LLM | Residual directo de R3-1/N1/F11 | 1, 3 y 4 (y lead) |
| R4-2 | Baja | `POST /api/admin/ingest` sin `Content-Length` ni `Transfer-Encoding` con `Content-Type` de charset inválido/obs-text saltea los parsers y ejecuta la ingesta con 200 y 108 filas en vez de 400 estático y 0 filas | Residual de framing de R3-2/F8 | 2 (y lead) |

Los hallazgos de los adversarios 1, 3 y 4 comparten la misma causa raíz (`isValidEmbeddingVector` no reproduce la aritmética float32 real de pgvector ni el parseo decimal del vector serializado) y se fusionaron en **R4-1**; las variantes de cada adversario se conservan como evidencia del mismo hallazgo.

### R4-1 — El validador de vectores sigue aceptando bordes float32 cuya norma/coseno desborda en pgvector: Admin 200 con filas, distancias `null` y Generación 200 con LLM

**Severidad:** Media-baja. **Relación:** residual directo de R3-1/N1/F11. **Adversarios:** 1, 3 y 4 (reproducido también por el lead).

**Comando del lead (desde `nucleo-rag-r4-1`, base `interrogate_r4_1`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_1' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_1' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r4/r4-vector-midpoint-bypass.mts
```

**Salida real del lead (los 3 vectores se comportaron igual en los campos clave):**

```text
{"variant":"midpoint-3x-1.0650233015231316e19","validatorAccepted":true,"froundedComponent":10650232465475502000,"pgvectorStoredComponent":10650234000000000000,"componentBitsDiffer":true,"directCosine":"null","provider":"ACCEPTED","repositoryStore":"ACCEPTED","repositorySearchDistances":["null-distance"],"adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfterAdmin":108,"generationStatus":200,"generationBody":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}},"generationLlmCalls":1,"generationWithNormalCorpus":{"seededRows":108,"status":200,"body":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}},"llmCalls":1}}
{"variant":"midpoint-192x-1.3312803638544955e18","validatorAccepted":true,"froundedComponent":1331280295135019000,"pgvectorStoredComponent":1331280300000000000,"componentBitsDiffer":false,"directCosine":"null","provider":"ACCEPTED","repositoryStore":"ACCEPTED","repositorySearchDistances":["null-distance"],"adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfterAdmin":108,"generationStatus":200,"generationBody":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}},"generationLlmCalls":1,"generationWithNormalCorpus":{"seededRows":108,"status":200,"body":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}},"llmCalls":1}}
{"variant":"mixed-signs-boundary","validatorAccepted":true,"froundedComponent":10650232465475502000,"pgvectorStoredComponent":10650234000000000000,"componentBitsDiffer":true,"directCosine":"null","provider":"ACCEPTED","repositoryStore":"ACCEPTED","repositorySearchDistances":["null-distance"],"adminStatus":200,"adminBody":{"documents":4,"chunks":108},"rowsAfterAdmin":108,"generationStatus":200,"generationBody":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}},"generationLlmCalls":1,"generationWithNormalCorpus":{"seededRows":108,"status":200,"body":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}},"llmCalls":1}}
```

**Evidencia confirmatoria de los adversarios 3 y 4 (también reejecutada por el lead):**

Comando del adversario 3 (`r4-norm-boundary-overflow.mts`, desde `nucleo-rag-r4-3`):

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_3' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_3' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r4/r4-norm-boundary-overflow.mts
```

Salida real:

```text
{"stage":"predicate","aValid":true,"bValid":true,"aNormSquared":3.4028234663852886e+38,"bNormSquared":3.4028234663852886e+38,"dimension":384}
{"stage":"direct-sql","distanceText":"NaN"}
{"stage":"admin-ingest-A","status":200,"body":{"documents":4,"chunks":108},"rowsAfter":108}
{"stage":"repository-search-B-over-A","distances":[null,null,null],"rows":3,"nullDistances":3}
{"stage":"generation-query-B","status":200,"code":null,"llmCalls":1,"tickets":5,"sources":5,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":5,"repairAttempts":0}}
```

Comando del adversario 4 (`r4-1-simd-norm-residual.mts`, desde `nucleo-rag-r4-4`):

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_4' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_4' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r4/r4-1-simd-norm-residual.mts
```

Salida real:

```text
{"stage":"validation","dimension":384,"allFiniteFloat32":true,"isValidEmbeddingVector":true}
{"stage":"provider","accepted":true}
{"stage":"pg-self-cosine","distanceNaN":true,"distanceText":"NaN","prismaDistanceValue":null}
{"stage":"admin-ingest","status":200,"body":{"documents":4,"chunks":108},"rowsAfter":108,"llmCalls":0}
{"stage":"repository-search","returned":3,"distances":["null-distance","null-distance","null-distance"],"nullDistances":3}
{"stage":"generation","status":200,"llmCalls":1,"summary":{"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0}}}
```

**Por qué rompe el intent:** `apps/api/src/embeddings/embedding-vector.ts` valida cada componente con `Math.fround(value)` y acumula la norma² secuencialmente con `Math.fround`, pero `DocumentChunkRepository.serializeVector` envía los decimales JS originales a pgvector, que los parsea directamente a float32 y calcula el coseno con acumulación SIMD/FMA y producto punto en float32. En el borde superior aparecen tres mecanismos reales: (a) doble redondeo decimal→float32 en el punto medio (`10650233015231316000` se valida como `10650232465475502000` pero pgvector almacena `10650234000000000000`); (b) acumulación FMA de 8 carriles de pgvector que desborda aunque la suma secuencial de JavaScript sea finita; y (c) producto punto `A <=> B` que desborda a `NaN` aunque ambos vectores pasen la validación individual. El resultado es que el proveedor y el repositorio aceptan, Admin responde `200` y persiste 108 filas, `searchByEmbedding` devuelve distancias `null`/`NaN` y Generación responde `200` con chunks arbitrarios y `llmCalls=1`. El contrato de N1/F11 exige rechazo `invalid_vector` → `502 PROVIDER_ERROR` estático, 0 filas y 0 LLM.

**Control faltante:** validar contra la misma representación/aritmética que pgvector (o usar un margen conservador de norma² y producto punto que garantice distancia coseno finita para cualquier par de vectores aceptados, incluido el parseo decimal y la acumulación SIMD/FMA), con tests unitarios/DB/HTTP para estos vectores de borde esperando `502 PROVIDER_ERROR`, 0 filas y 0 LLM. Las variantes explícitas `1e-45`, `1e-25`, `1e20` y max float32 sí quedaron cerradas.

### R4-2 — Request admin sin `Content-Length`/`Transfer-Encoding`: charset inválido/obs-text no se valida y la ingesta devuelve 200 con 108 filas

**Severidad:** Baja. **Relación:** residual de framing de R3-2/F8. **Adversario:** 2 (reproducido y reejecutado por el lead).

**Comando del lead (desde `nucleo-rag-r4-2`, base `interrogate_r4_2`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_2' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r4_2' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r4/real-db-rows.mts
```

**Salida real del lead:**

```text
{"cases":[{"label":"obs-unsupported-with-body","status":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0},{"label":"canonical-unsupported-with-body","status":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0},{"label":"obs-unsupported-CL0","status":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0},{"label":"obs-unsupported-no-body-framing","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108},{"label":"canonical-unsupported-no-body-framing","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108}]}
{"validIngest":{"first":200,"firstBody":"{\"documents\":4,\"chunks\":108}","rowsFirst":108,"second":200,"secondBody":"{\"documents\":4,\"chunks\":108}","rowsSecond":108,"sameIds":true,"ids":108},"rejectedOversized":{"status":401,"body":"{\"error\":{\"code\":\"UNAUTHORIZED\",\"message\":\"Unauthorized\"}}","rowsAfterReject":108}}
```

**Por qué rompe el intent:** un `POST /api/admin/ingest` con Bearer válido y `Content-Type: application/json\u00a0; charset=latin1` (o el control canónico `application/json; charset=latin1`) pero **sin** `Content-Length` ni `Transfer-Encoding` hace que `type-is.hasBody` sea falso; body-parser (`raw` y `json`) hace `next()` sin validar el `Content-Type`, `request.body` queda `undefined` y `parseObsTextJsonBody` no valida el charset porque solo actúa sobre un `Buffer`. El controller se ejecuta y reingesta el corpus fijado: `200 {"documents":4,"chunks":108}` y 108 filas, en vez del `400 BAD_REQUEST` estático con 0 filas que exige R3-2/F8. Con `Content-Length: 0` o con body la misma cabecera da 400 y 0 filas. Requiere Bearer válido, no evade auth, rate limit ni el límite de 16 KB con cuerpo; el impacto es acotado, pero la validación de charset se saltea y la ingesta se ejecuta.

**Control faltante:** validar el charset del `Content-Type` (obs-text y canónico) antes de que `hasBody=false` permita saltear los parsers, o rechazar requests sin framing con `Content-Type` JSON de charset no soportado con 400 estático; agregar tests HTTP crudos sin `Content-Length`/`Transfer-Encoding` para `charset=latin1`, máscara quoted y control canónico esperando 400 y 0 filas, manteniendo `Content-Length: 0` y body como casos 400.

## Verificación de cierre (salidas reales del lead)

Todos los comandos de abajo se ejecutaron en `nucleo-rag-r4-lead` con `DATABASE_URL`/`DIRECT_URL` = `interrogate_r4_lead`, `TSX_TSCONFIG_PATH=apps/api/tsconfig.json`, `node --import tsx <script>` salvo que se indique.

### R3-1 — variantes reportadas y Administración/Generación

```bash
node --import tsx repro-r4/r3-1-magnitude-closure.mts
```

Salida: `variants:7, allPass:true`. Para las 7 variantes (`1e-45` llena, `1e-25` llena/single, `1e20` llena/single, float32 max single/llena) se cumplió `providerRejected:true`, `repositoryRejected:true`, `rowsAfterRepository:0`, Admin `502` con `{"error":{"code":"PROVIDER_ERROR","message":"Provider error"}}` y `rowsAfterAdmin:0`; con 108 filas sembradas, Generación `502` con el mismo sobre, `llmCalls:0`, `rowsAfterGeneration:108`. El script `repro-r3/n1-magnitude-residual.mts` también dio `REJECTED Provider error`, Admin `502` y 0 filas en las 6 variantes; `repro-r3/n1-standard-closure.mts` dio `{"variants":11,"providerRejectedAll":true,"adminPass":11,"generationPass":11}`. **Los casos explícitos de R3-1 quedaron cerrados; el borde R4-1 sigue abierto.**

### R3-2 — obs-text/charset/parámetros con body y `Content-Length: 0`

```bash
node --import tsx repro-r3/obs-charset-bypass.mts
```

```text
{"label":"control-canonical-unsupported-utf-foo","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
{"label":"obs-unsupported-utf-foo","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
{"label":"control-canonical-quoted-mask-latin1","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
{"label":"obs-quoted-mask-latin1","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
{"label":"control-canonical-utf16-with-utf8-body","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
{"label":"obs-utf16-with-utf8-body","status":400,"expected":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0}
```

Los adversarios 2 y 4 ampliaron la matriz: 69 y 25 headers inválidos respectivamente dieron 400 estático y 0 filas/0 llamadas al proveedor; 400 headers obs-text aleatorios no produjeron 500 (`statuses 400/502`, `failureCount:0`); 10 headers obs-text válidos y los controles canónicos válidos siguieron aceptándose; el límite 16384/16385 dio 502/413; JSON malformado 400. Un nuevo ataque del lead con 43 combinaciones de parámetros (`repro-r4/obs-params-compare.mts`) encontró 15 diferencias, todas más estrictas en obs-text (canónico aceptaba 502 con 1 embedding y obs-text devolvía 400 con 0 embeddings), ninguna de obs-text aceptando algo rechazado por el canónico. **R3-2 quedó cerrado para body/CL0; el residual R4-2 de request sin framing sigue abierto.**

### R3-3 — 32 768 fuentes, prune y rollback

```bash
node --import tsx repro-r3/n5-source-count-residual.mts
```

```text
{"stage":"files-written","count":32768,"filesMs":178}
{"stage":"ingest-result","summary":{"documents":32768,"chunks":1},"ms":18171}
{"stage":"after-failure","rowsBefore":1,"rowsAfter":1,"rollbackIntact":true}
```

```bash
node --import tsx repro-r4/r3-3-source-rollback.mts
```

```text
{"stage":"files-written","count":32768}
{"stage":"ingest-error","errorSummary":"P2010:  Invalid `prisma.$executeRaw()` invocation: Raw query failed. Code: `22021`. Message: `ERROR: invalid byte sequence for encoding \"UTF8\": 0x00`","ms":23196}
{"stage":"after-failure","failed":true,"rowsBefore":1,"rowsAfter":1,"idsBefore":["seed-1"],"idsAfter":["seed-1"],"rollbackIntact":true}
```

Los adversarios 1 y 4 confirmaron además prune con 32 768 fuentes retenidas en un solo bind, colapso last-write-wins de fuentes duplicadas (incluida fuente final vacía), borrado de fuentes obsoletas, nombres de fuente con comillas/llaves/comas/backslash, corpus de 32 768 archivos con 1 o 2 no vacíos y rollback atómico ante clave duplicada/NUL. **R3-3 cerrado.**

### N2–N5 y F1–F11 — no regresión en casos originales

Salidas reales del lead con los scripts de rondas anteriores:

```text
N2: {"case":"concurrent-distinct-corpora","iterations":20,"bad":0,"empty":0,"winnersA":7,"winnersB":13}
N3: {"cases":60,"failures":0}; probe-obs-gzip: oversized 413, malformed 400, valid 502, invalid-bytes 400
N4: flag 8×404; missing-token [401×5,429] emb=0; invalid-token [401×5,429]; válido tras cupo 429; valid windows [400×5,429] y [413×5,429]
N5: 5462 chunks insertados; rollback tras 5462 intacto; boundaries insertedCounts [5461,5462], remainingRows 10923
F1: churn 2000→2000, 5 recuperados ordenados, Generación 200, TOP_K=50 devuelve 50 únicos
F2: repairSaysArray=false, repairSaysRootObject=true, repairSaysTicketsField=true; reparación 200 repairAttempts=1
F3: HTTP 4×[200,200,200,200] con 108 filas idénticas en 3 iteraciones; repo 4×fulfilled:40
F4: boundary/overlap/zwj/all-astral wellFormed/roundtrip/deterministic true; DB emoji idempotente
F5: timeout starts=1 maxInFlight=1; caché same=true; rechazo real/sync throw attempts=2; 5 waiters starts=1
F6: 26 variantes Content-Type/encoding 413/400 sin ingesta; control pequeño 502
F8: 13 casos malformed/charset latin1/encoding compress/gzip/deflate 400 estático sin fugas; gzip oversized 413; gzip válido 502
F9: 6/11 code points quote_too_short; 12/mixed/zwj/combining ok; FakeLlm 80 code points well-formed
F10: 2147483647 aceptado; 2147483648/3000000000/... rechazados en ambos timeouts; max timer ok
F11: 12/12 variantes unitarias/DB/HTTP rechazadas; PG overflow directo esperado
```

`repro-r3/probe-paths.mts` mantuvo 18 paths sin bypass y `repro-r3/n4-guard-order.mts` mantuvo las ventanas de rate limit. El adversario 4 corrió además 113 tests unitarios focalizados y 16 tests DB focalizados en verde; el adversario 3, 86 tests focalizados en verde. El baseline completo del lead quedó verde (249 API + 2 web; 105 DB). **N2–N5 y F1–F10 cerrados/sin regresión; N1/F11 parciales por R4-1.**

## Dropped

- **Adversario 1 — 1 hallazgo presentado conservado (R4-1); 4 candidatos/observaciones descartados.** Descartó la búsqueda de midpoint single-component (no encontró caso), el corpus de 2048 fuentes no vacías (solo observación de performance no verificada como fallo), los escaneos de borde sin hallazgo adicional fuera de R4-1 y los vectores unitarios/normalizados sin rechazo ni regresión. No atacó R3-2 en profundidad.
- **Adversario 2 — 1 hallazgo presentado conservado (R4-2); 8 candidatos/observaciones descartados.** Descartó listas `Content-Type: application/json, text/plain` y tipos no JSON (body ignorado/limitado; sin bypass de tamaño), sobre-rechazo del parser obs-text frente al canónico (más estricto, sin bypass), duplicados de `Content-Type`/`Content-Encoding` (primera gana; `400`), framing HTTP inválido (Node responde 400 antes de Express), métodos raros/absolute-form (sin bypass de auth), OWS de `Authorization` y duplicados de header (Node conserva primera; sin bypass), sonda de norma grande de R3-1 (dio distancias finitas en su muestra acotada; R4-1 apareció con otros bordes) y la suite DB completa/no ejecutado.
- **Adversario 3 — 1 hallazgo presentado conservado (R4-1); 8 candidatos/observaciones descartados.** Descartó DB corrupta directamente con `UPDATE` (requiere saltear producto; observación de defensa en profundidad), pares diminutos aceptados (961 pares finitos), `charset*` obs-text vs canónico (ambos aceptan porque no es `charset`), bytes UTF-8 inválidos (mismo reemplazo en ambos parsers), BOM UTF-8 (obs-text más estricto 400 vs canónico 502), U+2003/método minúscula (Node 400 antes de Express), paths raros (404 estático sin embeddings), y fugas en logs/errores (ninguna); R3-3 y suites completas fuera de su foco.
- **Adversario 4 — 1 hallazgo presentado conservado (R4-1); 7 candidatos/observaciones descartados.** Descartó media types envueltos/duplicados (sin bypass; parser estricto, charset y tamaño aplicados), charset duplicado (primera gana, coincide con `content-type`), UTF-8 inválido (paridad canónico/obs-text), alias `utf8` (obs-text más estricto), conteo de retorno de `replaceCorpus` con fuentes duplicadas (no observable en API pública), corpus de 32 768 fuentes todas no vacías (no ejecutado; solo observación) y bordes de BOM/UTF-8 sin impacto de seguridad.

## Superficies atacadas sin hallazgo verificado

- Inyección SQL/parameterización en recuperación, ingesta y prune (incluidas fuentes con comillas, comas, llaves, backslash y `--`): parametrizada y sin bypass.
- Citas fabricadas/cruzadas/no substring/no recuperadas, Unicode/emoji, inyección de prompt, contaminación de prototipo, fugas de briefs/prompts/claves/contenido en respuestas, errores y logs: rechazadas o sin fugas; tests DB de prompt injection y citas focalizados en verde.
- Feature gate/auth/rate limit admin, orden de guardas, paths, headers duplicados, XFF, tokens inválidos, ventanas 401/400/413→429, `Retry-After`: sin bypass; logs sin token/IP/contenido.
- Límite de 16 KB, chunked, gzip/deflate/br/zstd, content-encoding inválido, Content-Type duplicado/lista, JSON malformado/primitivo: 413/400 estáticos, sin ingesta ni 500.
- HNSW/recuperación (churn 2000, reemplazo vía `replaceCorpus`, TOP_K=50, orden y distancias), concurrencia de corpora y misma fuente, atomicidad/rollback de transacciones, lotes de 5462/32 768 fuentes: sin regresión.
- Loader perezoso local (timeout/cache/rechazo/retry/waiters), timeouts máximos y reintentos OpenRouter simulados: sin regresión ni fugas.
- Contratos, dimensión 384, modelo, migraciones, flags y umbrales: sin cambios; no se ejecutó deploy, Render, smoke remoto, fetch/bench, benchmark real, evals ni OpenRouter real.

## Nota de gate

Con los hallazgos probados abiertos de esta ronda —**R4-1** residual directo de R3-1/N1/F11 en el borde de norma/coseno y **R4-2** residual de framing de R3-2/F8 en request sin `Content-Length`/`Transfer-Encoding`— el ítem de G2 “[`@pstack-interrogate` post-merge sin hallazgos probados abiertos]” sigue **NO cumplido**. Las variantes explícitas de R3-1, R3-2 (con body/CL0) y R3-3 quedaron cerradas, y N2–N5 y F1–F7/F9–F10 no muestran regresiones; N1/F11 y F8/R3-2 quedan parciales por R4-1 y R4-2 respectivamente. El interrogate debe repetirse tras corregir estos residuales en un chat nuevo. No se aplicaron fixes, no se modificó código de producto, no se hizo merge/deploy ni cambios de flags; siguen pendientes el smoke de staging, la verificación de producción, `@retro` y `/new` según el tablero.
