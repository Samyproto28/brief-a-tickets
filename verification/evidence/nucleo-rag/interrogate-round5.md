# Interrogate ronda 5 — `nucleo-rag` (`6a2a7c9..d3f465a`)

Fecha: 2026-12-30
Alcance: `git diff nucleo-rag-start..HEAD` (`6a2a7c9..d3f465a`); base de la ronda 1 `84386a5`, de la ronda 2 `d3eda99`, de la ronda 3 `35ac82a`, de la ronda 4 `98c9dff`; `main` = `origin/main` = `d3f465add8d1b1dfb830b2ce8acc68dd2e63aac0`.
Estado: **G2 NO alcanzado**. No se aplicaron fixes. **R4-1 cerrado; R4-2 cerrado para su contrato de charset/framing (válidos preservados); R3-1/R3-2/R3-3, N1–N5 y F1–F11 cerrados sin regresiones en sus casos originales; F8 mantiene salvedad residual.** Hay **1 hallazgo nuevo verificado** (**R5-1**, Baja): una request admin sin `Content-Length`/`Transfer-Encoding` con `Content-Encoding` no identidad (`compress`, `gzip`, `deflate`, `br`, `x-gzip`) saltea la validación de encoding y ejecuta la ingesta con `200`/108 filas, mientras el mismo header con `Content-Length: 0` da `400 BAD_REQUEST` estático y 0 filas.
Informes anteriores preservados: [interrogate-round1.md](interrogate-round1.md), [interrogate-round2.md](interrogate-round2.md), [interrogate-round3.md](interrogate-round3.md) quedaron intactos; el informe de ronda 4 se renombró a [interrogate-round4.md](interrogate-round4.md) sin modificar su contenido. Este informe es la ronda 5 real en `verification/evidence/nucleo-rag/interrogate.md`.

## Intent

En mis palabras: la slice ingesta el corpus sintético en PostgreSQL/pgvector con chunking determinista, recuperación por similitud coseno y generación de tickets estructurada validada con Zod estricto, reparación acotada y citas verificadas contra fragmentos reales de chunks recuperados. Tests y staging usan proveedores falsos; producción queda con las flags apagadas. El objetivo adversarial es romper citas fabricadas, salida inválida o parcial del LLM, inyección de prompt, timeouts/429/5xx del proveedor, inyección SQL, bypass del admin de ingesta, reingesta no idempotente y fugas de briefs, prompts o claves en logs/errores, además de verificar los controles agregados en las rondas 1–4. Fuera de alcance de esta slice: UI, BYOK, rate limit de Generación/Demo/BYOK, topes de gasto y evals; el rate limit básico del endpoint admin sí está en la spec de `nucleo-rag`.

En esta ronda se verificó explícitamente el cierre de **R4-1** (vectores de borde `midpoint-3x`, `midpoint-192x`, `mixed-signs-boundary`, par A/B y FMA de 8 componentes → rechazo en proveedor/repositorio y 502 `PROVIDER_ERROR` estático, 0 filas y 0 LLM en Admin/Generación, con vectores normales funcionando) y **R4-2** (`POST /api/admin/ingest` sin `Content-Length`/`Transfer-Encoding` con charset obs-text/canónico no soportado o parámetros raros → 400 `BAD_REQUEST` estático con 0 filas, sin romper válidos). También que **R3-1/R3-2/R3-3, N1–N5 y F1–F11** siguen cerrados sin regresiones, y se agregaron ataques nuevos sobre los fixes, incluidos pares de vectores aceptados y bordes de `Content-Type`/framing/encoding.

## Cómo se ejecutó

Cuatro adversarios independientes trabajaron en worktrees separados en HEAD `d3f465a`:

- `/home/samuel/interrogate-worktrees/nucleo-rag-r5-1` · base `interrogate_r5_1` · informe individual `interrogate-round5-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r5-2` · base `interrogate_r5_2` · informe individual `interrogate-round5-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r5-3` · base `interrogate_r5_3` · informe individual `interrogate-round5-findings.md`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r5-4` · base `interrogate_r5_4` · informe individual `interrogate-round5-findings.md`

El lead usó además el worktree limpio `/home/samuel/interrogate-worktrees/nucleo-rag-r5-lead` y la base `interrogate_r5_lead` para correr el baseline, reejecutar cada hallazgo y verificar los cierres. Entorno: Node `v24.24.0`, PostgreSQL 18.7 + pgvector 0.8.1 local en `127.0.0.1:55432`. Los comandos de DB usaron `DATABASE_URL`/`DIRECT_URL` exportados explícitamente; no se leyeron ni imprimieron `.env*`. No se tocó el checkout principal ni archivos trackeados, no se ejecutó `git clean`, no se aplicaron fixes ni se hicieron commits; los repros y reportes individuales quedaron sin versionar en los worktrees. No se ejecutaron deploy, sync con Render, smoke HTTP, `embeddings:fetch`, `embeddings:bench`, benchmark real, evals ni llamadas reales a OpenRouter/red.

Baseline del lead en `nucleo-rag-r5-lead`:

```bash
npm test
# API: Test Files 26 passed (26) · Tests 263 passed (263)
# Web: Test Files 1 passed (1) · Tests 2 passed (2)
# Contracts: sin tests, exit 0

DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r5_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r5_lead' \
npm run test:db
# Test Files 7 passed (7) · Tests 127 passed (127)
# Duration 36.82s
```

Las cinco bases (`interrogate_r5_1..4` y `interrogate_r5_lead`) quedaron con `"DocumentChunk"` en 0 filas. Los logs crudos del lead quedaron en `/tmp/opencode/interrogate-r5-raw/`.

## Cierre de los hallazgos de la ronda 4

| ID | Estado ronda 5 | Evidencia principal |
|---|---|---|
| R4-1 | **Cerrado** | Lead: `vector-closures.mts` con 20 variantes rechazadas (incluye las 6 de borde R4-1: `midpoint-3x`, `midpoint-192x`, `mixed-signs-boundary`, `pair-A`, `pair-B`, `fma-8-components`): proveedor `invalid_vector`, repositorio `Invalid embedding vector`, Admin y Generación `502 PROVIDER_ERROR` estático, 0 filas/0 LLM; 6 vectores normales aceptados 100%; `vector-pair-fuzz.mts` 195 vectores aceptados × 38 025 pares con 0 distancias no finitas; `vector-normal-paths.mts` Admin 200/108 filas y Generación 200 con 1 llamada LLM. Adversarios 1, 2, 3 y 4 lo verificaron con matrices propias (incluidos bordes exactos adyacentes fuera de las cotas) |
| R4-2 | **Cerrado para el contrato reportado; residual nuevo R5-1 de `Content-Encoding` sin framing** | Lead: `r4-2-closures.mts` 24/24 casos (unframed/CL0/body; charset canónico y obs-text inválido, máscaras quoted, parámetros malformados → 400 `BAD_REQUEST` estático, 0 filas; válidos → 200/108 filas); `obs-params-compare.mts` 43 casos, 0 diferencias; `r4-2-edge.mts` parámetros válidos preservados y duplicados/listas caracterizados. Adversarios 1–4: 127 a 735 checks de charset/framing sin fallas. **R5-1** muestra que la misma clase de salteo unframed sigue abierta para `Content-Encoding` no identidad |

## Resumen de cierre R3-1–R3-3, N1–N5 y F1–F11

| ID | Estado ronda 5 | Evidencia principal |
|---|---|---|
| R3-1 | **Cerrado** | Lead: `r3-1-magnitude-closure.mts` 7/7 `allPass:true`; `n1-standard-closure.mts` 11/11 `providerRejectedAll:true`, `adminPass:11`, `generationPass:11`; variantes `1e-45`, `1e-25`, `1e20`, float32 max rechazadas con 502 estático/0 filas/0 LLM. Adversarios 1–4: 20+ variantes rechazadas en todos los caminos |
| R3-2 | **Cerrado** | Lead: `obs-charset-bypass.mts` 6/6 (canónico y obs-text `utf-foo`, `utf-16`, `latin1` enmascarado → 400 estático, 0 filas); `obs-params-compare.mts` 43/43 sin diferencias; `probe-obs-gzip.mts` gzip oversized 413, malformado 400, válido 502, bytes inválidos 400. Adversarios: matrices de headers obs-text/canónicos y params sin bypass |
| R3-3 | **Cerrado** | Lead: `n5-source-count-residual.mts` 32 768 fuentes → `{"documents":32768,"chunks":1}` en 24 734 ms sin `P2035`; `r3-3-source-rollback.mts` 32 768 fuentes + fallo `P2010`/`0x00` deja `seed-1` intacto (`rowsBefore=rowsAfter=1`, `rollbackIntact:true`). Adversario 3: prune con 32 768 retenidas, grupos duplicados/vacíos, fuentes especiales y rollback OK |
| N1 | **Cerrado** | Lead: `vector-closures.mts` incluye cero, `-0`, NaN, Inf, `1e39`, `1e308`, `1e50`, `1e-50`, `MIN_VALUE`, sparse y bordes de magnitud → `502 PROVIDER_ERROR` estático, 0 filas, 0 LLM; `f11-vector-variants.ts` 12/12 variantes rechazadas; `n1-standard-closure.mts` 11/11 |
| N2 | **Cerrado** | Lead: `n2-concurrency.mts` 20 iteraciones de corpora distintos → `bad:0, empty:0` (ganadores completos A/B); `f3-concurrency.ts` 4 HTTP concurrentes `[200,200,200,200]` idénticos y 4 `replaceSource` fulfilled. Adversarios 1/3/4: 10–20 iteraciones sin snapshot vacío/parcial |
| N3 | **Cerrado** | Lead: `f6-body-limit.ts` 26 variantes de `Content-Type`/encoding con oversized → 413/400 sin ingesta; `n3-body-fuzz.mts` 60 casos: los 3 cambios de expectativa son headers de parámetros malformados que ahora dan 400 estático (R4-2 más estricto), sin ingesta, filas ni embeddings; `r4-2-closures.mts` 24/24; `probe-obs-gzip.mts` y `r3-2` por gzip/deframe. Adversarios: 153/127/735 checks de framing/encoding/límites exactos 16384/16385 sin bypass |
| N4 | **Cerrado** | Lead: `n4-guard-order.mts`: flag off 8×404; token ausente `[401×5,429]` con `Retry-After:60`; token inválido `[401×5,429]` y válido tras cupo 429; ventanas válidas `[400×5,429]` y `[413×5,429]`; `probe-paths.mts` 18 paths sin bypass; `embedCalls:0`. Adversarios: matrices de auth/guardas/paths/logs limpias |
| N5 | **Cerrado** | Lead: `n5-batches-rollback.mts`: `replaceSource` 5462 insertados; rollback atómico tras 5462+fallo con `rowsBefore`/`rowsAfter` intactos; límites `[5461,5462]` con `remainingRows:10923`; `r3-3` 32 768 fuentes y rollback. Adversarios 1/3/4: lotes, rollback y prune OK |
| F1 | **Cerrado / sin regresión** | Lead: `f1-hnsw.ts`: churn 2000 filas sin `TRUNCATE`, 5 recuperados ordenados, Generación 200 con 5 tickets y `retrievedChunkCount:5`, `TOP_K=50` devuelve 50 únicos `allNear:true`; suite DB HNSW/TOP_K verde |
| F2 | **Cerrado / sin regresión** | Lead: `f2-repair-prompt.ts`: `repairSaysArray=false`, `repairSaysRootObject=true`, `repairSaysTicketsField=true`; reparación literal `{"result":"OK","tickets":1,"repairAttempts":1,"llmCalls":2}`; tests de reparación verdes |
| F3 | **Cerrado / sin regresión** | Lead: `f3-concurrency.ts`: 3 iteraciones HTTP concurrentes `[200,200,200,200]` con 108 filas idénticas; repositorio 4×`fulfilled:40`, `rows:40`, `idsMatch:true` |
| F4 | **Cerrado / sin regresión** | Lead: `f4-surrogate.ts`: boundary/overlap/ZWJ/all-astral con `wellFormed:true`, `roundtrip:true`, `deterministic:true`; ingesta DB emoji `documents:1,chunks:2`, idempotente |
| F5 | **Cerrado / sin regresión** | Lead: `f5-loader.ts`: tras timeout `starts:1,maxInFlight:1`; caché same=true; rechazo real/sync throw reintentan con attempts=2; 5 waiters `starts:1`, `allSame:true` |
| F6 | **Cerrado / sin regresión** | Lead: `f6-body-limit.ts` 26 variantes oversized 413/400 con `ingestExecuted:false`/`embedCallsTotal:0`; `n3-body-fuzz` 60 casos y `r4-2-closures` 24/24 sin bypass de límite/JSON malformado. Adversarios 1/2/4: bordes 16384/16385, chunked/gzip/deflate/br/zstd y duplicados sin bypass |
| F7 | **Cerrado / sin regresión** | Lead: `n4-guard-order.mts` (orden flag→rate limit→Bearer→parser; tokens inválidos consumen cupo; ventanas 400/413→429; flag off 404), `probe-paths.mts` 18 paths sin bypass; tests HTTP admin verdes |
| F8 | **Cerrado en los casos originales; residual R5-1 de encoding unframed** | Lead: `f8-body-parser-errors.ts` 13 casos malformed/charset latin1/encoding compress/gzip/deflate inválidos → 400 estático sin fugas, gzip oversized 413, gzip válido 502; `probe-obs-gzip` OK; `r4-2-closures` cubre charsets unframed/CL0/body. **R5-1**: `Content-Encoding` no identidad sin framing ejecuta ingesta 200/108 filas en vez de 400 estático |
| F9 | **Cerrado / sin regresión** | Lead: `f9-citation.ts`: 6/11 code points/emoji y 11 mixed → `quote_too_short`; 12 emoji/mixed/ZWJ/combining aceptados; surrogates aislados `quote_not_substring`; FakeLlm 80 code points well-formed. Adversarios: forjadas/cruzadas/no recuperadas rechazadas con 502 y sin fugas |
| F10 | **Cerrado / sin regresión** | Lead: `f10-timeouts.ts`: `2147483647` aceptado; `2147483648`, `3000000000`, `9007199254740992`, `0`, `-1`, `1.5`, `+5`, `" 5 "` rechazados en ambos timeouts; timer máximo OK. Adversarios: 429/503/timeout/reintento sin filtrar key/body |
| F11 | **Cerrado** | Lead: `vector-closures.mts` 20/20 variantes inválidas rechazadas; `f11-vector-variants.ts` 12/12 con `ProviderError invalid_vector`, Admin/Generación 502 `PROVIDER_ERROR` estático, 0 filas/0 LLM; `n1-standard-closure` 11/11. Nota: F8 conserva el residual R5-1 arriba |

## Hallazgos nuevos/abiertos

Resumen:

| ID | Severidad | Hallazgo | Relación | Adversario |
|---|---|---|---|---|
| R5-1 | Baja | `POST /api/admin/ingest` sin `Content-Length`/`Transfer-Encoding` con `Content-Encoding` no identidad saltea la validación de encoding y ejecuta la ingesta (`200`, 108 filas, 7 llamadas a `embedDocuments`); con `Content-Length: 0` el mismo request da 400 estático/0 filas | Residual directo de R4-2/F8 (misma clase de salteo cuando `type-is.hasBody` es falso) | 2 (reproducido y reejecutado por el lead) |

### R5-1 — Request admin sin framing con `Content-Encoding` no identidad saltea la validación y ejecuta la ingesta

**Severidad:** Baja. **Relación:** residual directo de R4-2/F8; no evade auth, rate limit, feature gate ni el límite de 16 KB con cuerpo. **Adversario:** 2 (reproducido y reejecutado por el lead en `nucleo-rag-r5-lead`).

**Comando del lead (desde `nucleo-rag-r5-lead`, base `interrogate_r5_lead`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r5_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r5_lead' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r5/r5-1-content-encoding.mts
```

**Salida real completa del lead:**

```text
{"label":"unframed","contentType":"application/json","contentEncoding":"compress","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"CL0","contentType":"application/json","contentEncoding":"compress","status":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0,"embedDocsDelta":0}
{"label":"unframed","contentType":"application/json","contentEncoding":"gzip","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"CL0","contentType":"application/json","contentEncoding":"gzip","status":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0,"embedDocsDelta":0}
{"label":"unframed","contentType":"application/json","contentEncoding":"deflate","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"CL0","contentType":"application/json","contentEncoding":"deflate","status":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0,"embedDocsDelta":0}
{"label":"unframed","contentType":"application/json","contentEncoding":"br","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"CL0","contentType":"application/json","contentEncoding":"br","status":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0,"embedDocsDelta":0}
{"label":"unframed","contentType":"application/json","contentEncoding":"x-gzip","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"CL0","contentType":"application/json","contentEncoding":"x-gzip","status":400,"body":"{\"error\":{\"code\":\"BAD_REQUEST\",\"message\":\"Bad request\"}}","rows":0,"embedDocsDelta":0}
{"label":"unframed-obs-control","contentType":"application/json\u00a0; charset=utf-8","contentEncoding":"compress","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"unframed-obs-control","contentType":"application/json; charset=utf-8","contentEncoding":"compress","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"unframed-no-ct","contentType":null,"contentEncoding":"compress","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"unframed-identity","contentType":"application/json","contentEncoding":"identity","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"unframed-empty-encoding","contentType":"application/json","contentEncoding":"","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"unframed-uppercase-GZIP","contentType":"application/json","contentEncoding":"GZIP","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"unframed-list-gzip-identity","contentType":"application/json","contentEncoding":"gzip, identity","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
{"label":"unframed-x-compress","contentType":"application/json","contentEncoding":"x-compress","status":200,"body":"{\"documents\":4,\"chunks\":108}","rows":108,"embedDocsDelta":7}
```

El adversario 2 obtuvo la misma salida con `repro-r5/repro-content-encoding-unframed.mts` (`compress`/`gzip`/`deflate`/`br`/`x-gzip`: unframed `200`/108 filas/7 `embedDocsDelta`; CL0 `400` estático/0 filas/0 embeddings; también obs-text y canónico con `charset=utf-8` unframed dieron `200`).

**Por qué rompe el intent:** el contrato de F8/R4-2 exige que un charset/encoding inválido o no soportado responda `400 BAD_REQUEST` estático con 0 filas y sin ejecutar la ingesta. `validateUnframedJsonContentType()` solo valida el charset del `Content-Type` cuando no hay framing; `type-is.hasBody(req)` sigue siendo falso sin `Content-Length`/`Transfer-Encoding`, los body-parsers `raw` y `json` hacen `next()` sin mirar `Content-Encoding`, `parseObsTextJsonBody()` tampoco valida encoding y el controller admin ejecuta la ingesta completa (`200 {"documents":4,"chunks":108}`, 108 filas persistidas, 7 lotes de embeddings). Con `Content-Length: 0` el mismo header sí da `400 BAD_REQUEST` estático con 0 filas, lo que muestra la inconsistencia de framing. Requiere Bearer válido y no evade auth, rate limit, feature gate ni el límite de 16 KB con cuerpo; el impacto es acotado, pero ejecuta una mutación de estado (`ingestCorpus`) que debía rechazarse como input de cliente inválido.

**Control faltante:** validar `Content-Encoding` (no identidad/vacío) en requests sin framing antes de ejecutar el controller, o al menos rechazar con 400 estático cualquier `Content-Encoding` no soportado/ausente de framing en el mismo middleware que valida `Content-Type` unframed; cubrir con tests HTTP crudos unframed/CL0/body para `compress`/`gzip`/`deflate`/`br`/`x-gzip`/listas y mayúsculas esperando 400 `BAD_REQUEST`, 0 filas, 0 embeddings, manteniendo `identity`/vacío y requests unframed válidos.

## Verificación de cierre (salidas reales del lead)

Todos los comandos de abajo se ejecutaron en `nucleo-rag-r5-lead` con `DATABASE_URL`/`DIRECT_URL` = `interrogate_r5_lead`, `TSX_TSCONFIG_PATH=apps/api/tsconfig.json` y `node --import tsx <script>` salvo indicación.

### R4-1 — Vectores de borde y pares aceptados (CERRADO)

```bash
node --import tsx repro-r5/vector-closures.mts
```

Resumen real (archivo `/tmp/opencode/interrogate-r5-raw/vector-closures.json`): `rejectedVariants:20`, `rejectedAllPass:true`, `normalVariants:6`, `normalAllPass:true`, `pairFailures:[]`. Cada una de las 20 variantes (`r4-midpoint-3x`, `r4-midpoint-192x`, `r4-mixed-signs-boundary`, `r4-pair-A`, `r4-pair-B`, `r4-fma-8-components`, `n1-zero`, `n1-neg-zero`, `n1-nan`, `n1-inf`, `n1-1e39`, `n1-1e308`, `n1-1e50`, `n1-1e-50`, `n1-min-value`, `r3-1e-45`, `r3-1e-25`, `r3-1e20`, `r3-max-float32`, `sparse`) dio:

```text
valid=false · providerResult=invalid_vector · repositoryResult=Invalid embedding vector · rowsAfterRepo=0
adminStatus=502 · adminBody={"error":{"code":"PROVIDER_ERROR","message":"Provider error"}} · rowsAfterAdmin=0
generationStatus=502 · generationBody={"error":{"code":"PROVIDER_ERROR","message":"Provider error"}} · llmCalls=0 · rowsAfterGen=108 (seed)
pass=true
```

Vectores normales aceptados (`unit-e0`, `unit-e1`, `dense-normalized`, `dense-small-norm-2e-6`, `dense-large-norm-1e9`, `fround-roundtrip`): los 6 pasaron validación, proveedor y repositorio, con distancia coseno finita `0`; el grid de pares aceptados no tuvo fallas.

```bash
node --import tsx repro-r5/vector-pair-fuzz.mts
```

```text
{"generated":195}
{"accepted":195,"pairChecks":38025,"badQueries":0,"badSamples":[],"rangeSample":{"minD":0,"maxD":2,"nullCount":0}}
```

```bash
node --import tsx repro-r5/vector-normal-paths.mts
```

```text
{"admin":{"status":200,"body":{"documents":4,"chunks":108},"rows":108,"pass":true},"generation":{"status":200,"tickets":3,"sources":3,"meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":3,"repairAttempts":0},"llmCalls":1,"seeded":108,"rowsAfterGen":108,"pass":true}}
```

Además, el adversario 3 midió los bordes exactos dentro/fuera de `[1e-12,1e18]`: `minSingle=1.0000001111620804e-6` y `maxSingle=1e9` aceptados; los float32 adyacentes fuera (`minSingleNextDownValid:false`, `maxSingleNextUpValid:false`) rechazados; 200 vectores aleatorios aceptados y 5 000 pares aleatorios con 0 fallas; los adversarios 1, 2 y 4 reportaron resultados equivalentes (289/625, 2 500 y 744 pares finitos, sin NaN/null/Inf). **R4-1 cerrado.**

### R4-2 — Charset/parámetros unframed, CL0 y body (CERRADO; residual R5-1 de encoding)

```bash
node --import tsx repro-r5/r4-2-closures.mts
```

Salida real: `cases:24`, `failures:[]`. Los 16 casos inválidos (unframed/CL0/body; `charset=latin1`, `utf-foo`, `utf-16`, máscara quoted `foo="a; charset=utf-8"; charset=latin1`, parámetro malformado `charset="utf-8"junk`; canónico y obs-text NBSP) devolvieron `400`, cuerpo exacto `{"error":{"code":"BAD_REQUEST","message":"Bad request"}}`, 0 filas. Los 8 casos válidos (`application/json`, obs-text con `charset=utf-8` o sin charset, quoted `"UTF-8"`, sin `Content-Type`, `text/plain`, CL0 y body válidos) devolvieron `200 {"documents":4,"chunks":108}` con 108 filas.

```bash
node --import tsx repro-r4/obs-params-compare.mts
# {"cases":43,"differences":0}
```

```bash
node --import tsx repro-r5/r4-2-edge.mts
```

Hallazgos de borde caracterizados: parámetros válidos (`foo=bar`, quoted con `;` y escape, `charset=utf-8; foo=bar`, obs-text token) → 200/108; duplicados de `Content-Type` primero gana (primero válido → 200, primero inválido → 400); charset duplicado primero gana (primero válido → 200, primero inválido → 400); path uppercase `/API/ADMIN/INGEST/` con unframed inválido → 400/0; `Content-Length` vacío/espacio o TE identity con charset inválido → 400 sin filas. Listas de `Content-Type` (`application/json, ...; charset=latin1`) quedan caracterizadas como header no reconocido como JSON (ver Dropped). **R4-2 cerrado en el contrato de charset/framing; la variante de `Content-Encoding` sin framing queda como R5-1.**

### R3-1 / R3-2 / R3-3

```bash
node --import tsx repro-r4/r3-1-magnitude-closure.mts
# {"variants":7,"allPass":true,...}: 1e-45, 1e-25 llena/single, 1e20 llena/single, float32 max single/llena
node --import tsx repro-r3/n1-standard-closure.mts
# {"variants":11,"providerRejectedAll":true,"adminPass":11,"generationPass":11}

node --import tsx repro-r3/obs-charset-bypass.mts
# 6/6: canonical y obs utf-foo / quoted-mask-latin1 / utf-16 con body -> 400 estático, rows 0
node --import tsx repro-r3/probe-obs-gzip.mts
# obs-gzip-oversized 413/embedDelta 0 · malformed 400/0 · valid 502/embedDelta 1 · invalid-bytes 400/0

node --import tsx repro-r3/n5-source-count-residual.mts
# {"stage":"files-written","count":32768,"filesMs":404}
# {"stage":"ingest-result","summary":{"documents":32768,"chunks":1},"ms":24734}
# {"stage":"after-failure","rowsBefore":1,"rowsAfter":1,"rollbackIntact":true}
node --import tsx repro-r4/r3-3-source-rollback.mts
# {"stage":"files-written","count":32768}
# {"stage":"ingest-error","errorSummary":"P2010: ... invalid byte sequence for encoding \"UTF8\": 0x00","ms":17380}
# {"stage":"after-failure","failed":true,"rowsBefore":1,"rowsAfter":1,"idsBefore":["seed-1"],"idsAfter":["seed-1"],"rollbackIntact":true}
```

**R3-1, R3-2 y R3-3 cerrados.**

### N1–N5 y F1–F11 (salidas reales del lead)

```text
N1: vector-closures 20/20 + f11-vector-variants 12/12 rechazadas (502 estático, 0 filas, 0 LLM)
N2: {"case":"concurrent-distinct-corpora","iterations":20,"bad":0,"empty":0,"winnersA":5,"winnersB":15}
N3: n3-body-fuzz {"cases":60,"failures":3} — las 3 son parámetros malformados que ahora dan 400 estático/embedDelta 0 (sin ingesta); f6-body-limit 26 variantes oversized 413/400; r4-2-closures 24/24
N4: flag-disabled-8x [404×8] embedCalls 0; missing-token-burst [401×5,429] retryAfter 60; invalid-token-burst 5×401→429 y válido tras cupo 429; valid-token-windows [400×5,429] y [413×5,429] embedCalls 0; probe-paths 18 paths sin bypass
N5: replaceSource-5462 inserted/rowCount 5462; rollback tras 5462+fallo rowsAfter=["seed-00000"] rollbackIntact:true; boundaries insertedCounts [5461,5462] remainingRows 10923
F1: before churn liveRows 2000 retrieved 5; after churn liveRows 2000 retrieved 5 distancesSorted true; Generation 200 tickets 5 retrievedChunkCount 5; TOP_K=50 returned 50 unique 50 allNear true
F2: repairSaysArray=false repairSaysRootObject=true repairSaysTicketsField=true; reparación literal {"result":"OK","tickets":1,"repairAttempts":1,"llmCalls":2}
F3: 3 iteraciones http-4-concurrent [200,200,200,200] allSame/rowsEqual true rows 108; repository-4-concurrent 4×fulfilled:40 rows 40 idsMatch true
F4: boundary-size11/overlap-codepoints/zwj-family-boundary/all-astral-size1 wellFormed/roundtrip/deterministic true; DB emoji ingest documents 1 chunks 2 idempotent true
F5: timeout+pending starts 1 maxInFlight 1; resolve caches same true; real rejection/sync throw attempts 2 retrySame true; 5 waiters starts 1 allSame true
F6: f6-body-limit 26 variantes oversized 413/400 ingestExecuted false embedCallsTotal 0; small control 502; n3-body-fuzz 60 casos sin bypass de límite
F7: n4-guard-order y probe-paths verdes; orden flag→rate→Bearer→parser; 401/400/413→429; flag off 404; embedCalls 0
F8: 13 casos malformed/charset latin1/encoding compress/gzip/deflate 400 estático leak false; gzip oversized 413; gzip válido 502; (residual R5-1 encoding unframed)
F9: 6/11 code points y 11 mixed quote_too_short; 12 emoji/mixed/zwj/combining ok; 12 lone high surrogates quote_not_substring; FakeLlm astral 80 code points wellFormed true
F10: LLM/EMBEDDINGS_TIMEOUT_MS 2147483647 aceptado; 2147483648/3000000000/9007199254740992/0/-1/1.5/+5/" 5 " rechazados; max timeout inference elapsedMs 1 ok true
F11: f11-vector-variants 12/12 UNIT ProviderError invalid_vector; GEN 502 PROVIDER_ERROR llmCalls 0; ADMIN rows 0
```

**N1–N5 y F1–F11 quedan cerrados/sin regresión en sus casos originales; la única salvedad abierta es R5-1 en la familia F8/R4-2.**

## Dropped

- **Adversario 1 — 0 hallazgos presentados; 0 conservados.** Observaciones/candidatos descartados: sobre-rechazo global de `validateUnframedJsonContentType` en rutas no-admin con `Content-Type` JSON inválido sin body (`GET /api/status`, `/health`, `/api/does-not-exist` → 400 estático; header declarado inválido, sin bypass de auth/datos), 3 fallos del script legado `n3-body-fuzz` que ahora dan 400 estático en vez de 502 por parámetros malformados, media types malformados/no-JSON que contienen `charset=latin1` (tratados como no-JSON, ingesta idempotente 200, sin bypass de charset válido), `Content-Type` duplicado primero gana, framing inválido rechazado por Node con 400 vacío, comillas/backslash abiertos o parámetros malformados 400 estricto, TOCTOU teórico con getters en array no alcanzable desde API, y ningún sobre-rechazo de vectores legítimos.
- **Adversario 2 — 1 hallazgo presentado conservado (R5-1); resto descartado.** Listas de `Content-Type` (header no single media type; devuelven 200/108 con body ignorado y límite raw de 16 KB vigente), framing inválido rechazado por Node antes de Express, 3 casos legados `n3-body-fuzz` ahora 400 estricto, `-0` normalizado a `0` (coseno igual), script viejo `f13` con expectativa obsoleta de unión de fuentes (N2 limpio con `n2-concurrency`), matriz de headers RFC válidos sin sobre-rechazo, `Content-Encoding` vacío/espacio/`identity` sin framing tratado como identity (200/108) consistente con CL0 y fuera de R5-1, error de mensaje esperado en su propio probe de 429 (`"Too many requests"` vs contrato `"Rate limited"`), y vectores fuera de cotas rechazados correctamente.
- **Adversario 3 — 0 hallazgos presentados; 0 conservados.** Descartó los 3 casos legados de `n3-body-fuzz` (400/0 filas/0 embeddings, sin bypass), rechazo del alias `charset=utf8` (más estricto, sin bypass), script `f13` obsoleto (snapshot N2 OK), media types malformados/no-single que llegan al controller como no-JSON (sin bypass de auth/rate/límite), duplicado de `Content-Type` primero gana, `-0` normalizado, SQL directo con vectores rechazados que da `NaN` fuera del producto (defensa en profundidad, no alcanzable por API), y 400 de Node por bytes inválidos en headers antes de Express.
- **Adversario 4 — 0 hallazgos presentados; 0 conservados.** Descartó 3 expectativas viejas de `n3-body-fuzz` (400 estricto), listas/comentarios de media type con charset no soportado tratados como no-JSON (límite 16 KB vigente; ya descartado en rondas previas), charset duplicado primero gana (consistente con `content-type` y canonical/obs-text), validación global unframed que da 400 en GET bodyless con header inválido (sin breach de contrato/seguridad), framing inválido rechazado por Node con 400 vacío, `single(1_000_000_001)` aceptado pero seguro porque `Math.fround` lo redondea a `1e9` con norma² exacta `1e18`, y pares aceptados/precisión de almacenamiento sin fallas.
- **Lead:** confirmó que `repro-r2/f13-concurrent-different-sources.ts` marca `badOutcomes:30` por una expectativa obsoleta (exige conservar ambas fuentes cuando la semántica N2 es snapshot completo A/B; `n2-concurrency` da `bad:0 empty:0`), que los 3 cambios de `n3-body-fuzz` son 400 estático por parámetros malformados introducidos por el endurecimiento de R4-2 y no un bypass, y que listas/duplicados de `Content-Type` no son media types JSON válidos según el parser canónico; ninguno se conserva como hallazgo.

## Superficies atacadas sin hallazgo verificado

- Vectores: frontera inferior/superior de norma² `[1e-12,1e18]` (bordes exactos y float32 adyacentes fuera), doble redondeo decimal→float32 y serialización `Math.fround`, FMA de 8 carriles, pares aceptados/min-max/opuestos/random (38 025 pares del lead más miles de los adversarios) con distancias finitas en `[0,2]`, búsqueda y Generación sobre vectores extremos, almacenamiento `-0`→`0`; sin NaN/null/Inf fuera de cotas.
- `Content-Type`/charset/encoding/framing: canónico y obs-text (NBSP/0x80), mayúsculas, quoted/escaped/duplicados/parámetros malformados, unframed/CL0/body/chunked/gzip/deflate/br/zstd, límites exactos 16384/16385, JSON malformado/primitivo, auth/orden de guardas y rate limit con headers inválidos; único hueco verificado: R5-1 de `Content-Encoding` sin framing.
- Inyección SQL/parameterización en recuperación, ingesta, prune y fuentes con comillas/backslash/llaves/`--`: parametrizada y sin bypass.
- Citas fabricadas/cruzadas/no substring/no recuperadas, Unicode/emoji, inyección de prompt, contaminación de prototipo, fugas de briefs/prompts/claves/contenido en respuestas, errores y logs: rechazadas o sin fugas; suites DB de prompt injection y citas verdes.
- Feature gate/auth/rate limit admin: paths/variantes/métodos, headers duplicados, XFF, tokens inválidos, ventanas 401/400/413→429, `Retry-After`, flag off 404; sin bypass ni fugas.
- Límite de 16 KB, encoding/chunked/gzip/deflate/br/zstd, gzip inflado, Content-Type duplicado/lista, JSON malformado: 413/400 estáticos sin ingesta ni 500 (salvo R5-1 unframed encoding).
- HNSW/recuperación (churn 2000, `replaceCorpus`, TOP_K=50, orden/distancias), concurrencia de corpora y misma fuente, atomicidad/rollback, lotes 5461/5462/32 768 fuentes: sin regresión.
- Loader perezoso local (timeout/cache/rechazo/retry/waiters), timeouts máximos, OpenRouter 429/5xx/timeout simulados: sin regresión ni fugas.
- Contratos, dimensión 384, modelo, migraciones, flags y umbrales sin cambios; no se ejecutó deploy, Render, smoke remoto, fetch/bench, benchmark real, evals ni OpenRouter real.

## Nota de gate

Con **R5-1** abierto (residual Bajo de R4-2/F8: `Content-Encoding` no identidad sin framing ejecuta ingesta 200/108 filas en vez de 400 estático/0 filas), el ítem de G2 “[`@pstack-interrogate` post-merge sin hallazgos probados abiertos]” sigue **NO cumplido**. R4-1, R4-2 (contrato de charset/framing), R3-1/R3-2/R3-3, N1–N5 y F1–F11 (casos originales) quedaron verificados cerrados sin regresiones; F8 mantiene la salvedad de R5-1. No se aplicaron fixes en este chat; el hallazgo tiene repro/control faltante documentado para corregirlo en un chat nuevo y repetir el interrogate sobre `nucleo-rag-start..HEAD`.
