# Interrogate ronda 6 — `nucleo-rag` (`6a2a7c9..8a55e0a`)

Fecha: 2026-12-30
Alcance: `git diff nucleo-rag-start..HEAD` (`6a2a7c9..8a55e0a`); base de la ronda 1 `84386a5`, de la ronda 2 `d3eda99`, de la ronda 3 `35ac82a`, de la ronda 4 `98c9dff`, de la ronda 5 `d3f465a`; `main` = `origin/main` = `8a55e0a5e355af6f2abdcab89b43366244fea0b2`.
Estado: **G2 NO alcanzado** (faltan smoke de staging, verificación de producción, tablero, `@retro` y `/new`). No se aplicaron fixes. **Cero hallazgos nuevos/abiertos verificados.** **R5-1 cerrado.** **R4-1/R4-2, R3-1/R3-2/R3-3, N1–N5 y F1–F11 siguen cerrados sin regresiones.**
Informes anteriores preservados: [interrogate-round1.md](interrogate-round1.md), [interrogate-round2.md](interrogate-round2.md), [interrogate-round3.md](interrogate-round3.md) e [interrogate-round4.md](interrogate-round4.md) quedaron intactos; el informe de ronda 5 se renombró a [interrogate-round5.md](interrogate-round5.md) sin modificar su contenido. Este informe es la ronda 6 real en `verification/evidence/nucleo-rag/interrogate.md`.

## Intent

En mis palabras: la slice ingesta el corpus sintético en PostgreSQL/pgvector con chunking determinista, recuperación por similitud coseno y generación de tickets estructurada validada con Zod estricto, reparación acotada y citas verificadas contra fragmentos reales de chunks recuperados. Tests y staging usan proveedores falsos; producción queda con las flags apagadas. El objetivo adversarial es romper citas fabricadas, salida inválida o parcial del LLM, inyección de prompt, timeouts/429/5xx del proveedor, inyección SQL, bypass del admin de ingesta, reingesta no idempotente y fugas de briefs, prompts o claves en logs/errores, además de verificar los controles agregados en las rondas 1–5. Fuera de alcance de esta slice: UI, BYOK, rate limit de Generación/Demo/BYOK, topes de gasto y evals; el rate limit básico del endpoint admin sí está en la spec de `nucleo-rag`.

En esta ronda se verificó explícitamente el cierre de **R5-1** (`POST /api/admin/ingest` sin `Content-Length`/`Transfer-Encoding` con `Content-Encoding` no identidad —`compress`, `gzip`, `deflate`, `br`, `x-gzip`, `x-compress`, mayúsculas, listas, con o sin `Content-Type`— devuelve 400 `BAD_REQUEST` estático, 0 filas y 0 embeddings; `identity`/vacío/ausente y unframed válidos siguen 200; framing con body/chunked y gzip/deflate válidos o inválidos no regresan). También que **R4-1/R4-2, R3-1/R3-2/R3-3, N1–N5 y F1–F11** siguen cerrados sin regresiones, y se agregaron ataques nuevos sobre los fixes, incluidos `Content-Encoding`/framing/headers fuzz y casos con cuerpo.

## Cómo se ejecutó

Cuatro adversarios independientes trabajaron en worktrees separados en HEAD `8a55e0a`:

- `/home/samuel/interrogate-worktrees/nucleo-rag-r6-1` · base `interrogate_r6_1` · informe individual `interrogate-round6-findings.md` · 0 hallazgos. Matrices nuevas: `r6-closure-matrix.mts` 208/208, `r6-extended-fuzz.mts` 257/257, `r6-intent-attacks.mts` 42/42, `r6-openrouter-attacks.mts` 10/10.
- `/home/samuel/interrogate-worktrees/nucleo-rag-r6-2` · base `interrogate_r6_2` · informe individual `interrogate-round6-findings.md` · 0 hallazgos. Matrices nuevas: `r6-r5-closure.mts` 319 casos (`failures:[]`, `leaks:[]`, 4 observaciones estrictas sin ingesta) y `r6-broad-attacks.mts` 13/13.
- `/home/samuel/interrogate-worktrees/nucleo-rag-r6-3` · base `interrogate_r6_3` · informe individual `interrogate-round6-findings.md` · 0 hallazgos. Matrices nuevas: `r5-1-closure.mts` 427 casos (`reject400:312`, `valid200:100`, `reject413:5`, `characterize:10`, `failures:[]`, idempotente `sameIds:true`, `logProblems:[]`) y `broader-attacks.mts` 51/51.
- `/home/samuel/interrogate-worktrees/nucleo-rag-r6-4` · base `interrogate_r6_4` · informe individual `interrogate-round6-findings.md` · 0 hallazgos. Matrices nuevas: R5-1 283/283, encoding/framing fuzz 134/134, framing extras 13/13, generation HTTP 21/21, provider 10/10, citation 11/11, SQL/admin/leaks y SQLi HTTP verdes.

El lead usó además el worktree limpio `/home/samuel/interrogate-worktrees/nucleo-rag-r6-lead` y la base `interrogate_r6_lead` para correr el baseline, reejecutar los cierres y probar ataques nuevos. Entorno: Node `v24.24.0`, PostgreSQL 18.7 + pgvector 0.8.1 local en `127.0.0.1:55432`. Los comandos de DB usaron `DATABASE_URL`/`DIRECT_URL` exportados explícitamente; no se leyeron ni imprimieron `.env*`. No se tocó el checkout principal ni archivos trackeados, no se ejecutó `git clean`, no se aplicaron fixes ni se hicieron commits; los repros y reportes individuales quedaron sin versionar en los worktrees. No se ejecutaron deploy, sync con Render, smoke HTTP, `embeddings:fetch`, `embeddings:bench`, benchmark real, evals ni llamadas reales a OpenRouter/red.

Baseline del lead en `nucleo-rag-r6-lead` (coincide con los cuatro adversarios):

```bash
npm test
# API: Test Files 26 passed (26) · Tests 265 passed (265) · Duration 8.76s
# Web: Test Files 1 passed (1) · Tests 2 passed (2) · Duration 260ms
# Contracts: sin tests, exit 0

DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r6_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r6_lead' \
npm run test:db
# Test Files 7 passed (7) · Tests 129 passed (129) · Duration 76.20s
```

Las bases `interrogate_r6_1..4`, `interrogate_r6_lead` y la plantilla `interrogate_r6_template` quedaron con `"DocumentChunk"` en 0 filas. Los logs crudos del lead quedaron en `/tmp/opencode/interrogate-r6-raw/`.

## Cierre de R5-1

`8a55e0a` agregó `isIdentityContentEncoding()` y la validación de `Content-Encoding` en `validateUnframedJsonContentType()` (`apps/api/src/http/json-body.ts`), solo para requests sin `Content-Length`/`Transfer-Encoding` y antes de la compuerta de `Content-Type`; rechaza con 415 interno que el handler existente mapea a `400 BAD_REQUEST` estático. El orden de guardas queda feature gate → rate limit → Bearer → validación de headers → body parsers, sin tocar los body parsers ni `parseObsTextJsonBody`.

**Comando del lead (desde `nucleo-rag-r6-lead`, base `interrogate_r6_lead`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r6_lead' \
DIRECT_URL='postgresql://brief_a_tickets:brief_a_tickets@127.0.0.1:55432/interrogate_r6_lead' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r6/r6-r5-1-matrix.mts
```

**Salida real:** `{"total":240,"failures":0}`. La matriz cubrió 240 requests crudos: 126 unframed no identidad (`compress`, `gzip`, `deflate`, `br`, `x-gzip`, `x-compress`, mayúsculas, listas con `identity`, listas malformadas/vacías, parámetros y alias × 6 variantes de `Content-Type`: JSON canónico, charset utf-8, obs-text NBSP, charset latin1, `text/plain` y ausente), 28 controles unframed `identity`/vacío/ausente/OWS/listas de identity/malformados, 21 CL0 no identidad × 3 `Content-Type`, 3 CL0 identity/ausente/vacío, 23 framed con body (JSON/gzip/deflate/br válidos, gzip mayúsculas, obs-text, `x-gzip`, malformados, oversized 413, charset inválido), 14 chunked (JSON/gzip/deflate/br válidos, zero-chunk, gzip inválido/oversized), 6 bordes crudos de framing, 2 órdenes de guarda y 18 bordes extra de headers/paths/HTTP. Todos devolvieron el estado, cuerpo estático, filas y deltas de `embedDocuments` esperados: no identidad → `400 {"error":{"code":"BAD_REQUEST","message":"Bad request"}}`, 0 filas, 0 embeddings; `identity`/vacío/ausente y unframed válidos → `200 {"documents":4,"chunks":108}`, 108 filas, 7 lotes; framing con gzip/deflate/br válidos → 200/108/7; gzip/deflate inválidos, oversized o charset inválido → 400/413, 0 filas, 0 embeddings. `x-gzip` con body en framing queda rechazado 400/0/0 (body-parser no soporta el alias; más estricto, sin ingesta).

**Repro original de la ronda 5 reejecutado en el lead:** `node --import tsx repro-r5/r5-1-content-encoding.mts` ahora da `400` estático/0 filas/0 `embedDocsDelta` para los 16 casos unframed/CL0 no identidad anteriormente en 200 (incluidos `compress`, `gzip`, `deflate`, `br`, `x-gzip`, `GZIP`, `x-compress`, `gzip, identity`, obs-text y sin `Content-Type`), y mantiene `200 {"documents":4,"chunks":108}`/108 filas/7 lotes para `identity` y encoding vacío.

**Guardas, rate limit y fuzz:**

```text
# repro-r6/r6-guard-encoding.mts
{"stage":"flag-disabled","cases":[{"headers":["Authorization","Content-Encoding","Content-Type"],"status":404,"body":"{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"Not found\"}}"},{"headers":["Content-Encoding","Content-Type"],"status":404,"body":"{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"Not found\"}}"}]}
{"stage":"encoding-window","statuses":[400,400,400,400,400,429],"sixth":{"status":429,"body":"{\"error\":{\"code\":\"RATE_LIMITED\",\"message\":\"Rate limited\"}}"},"rows":0,"embedCalls":0}

# repro-r6/r6-header-fuzz.mts (48 valores de encoding × 4 modos: unframed, CL0, body, chunked)
{"values":48,"modes":4,"total":192,"failures":0,"failureSamples":[]}
```

La primera corrida del fuzz marcó 3 diferencias en `identity,identity` con framing, porque el body-parser legacy solo acepta un coding único `identity`; es un rechazo más estricto sin ingesta y se corrigió el oráculo del fuzz para esperar 400 en framing y 200 en unframed. La salida final del lead fue `{"values":48,"modes":4,"total":192,"failures":0,"failureSamples":[]}`. `repro-r6/r6-te-raw-probe.mts` (9 variantes TE/Expect) dio 400 vacío de parser o 400 `BAD_REQUEST` estático/0 filas/0 embeddings: TE `gzip`/`compress`/`xchunked`/`chunked, identity`/`chunked;foo=1` → 400 de Node; TE `identity, chunked`, `chunked` vacío con gzip → 400 estático; `Expect: 100-continue` + unframed/CL0 gzip → 100 Continue seguido de 400 estático.

**Confirmación independiente de los adversarios:**

- Adversario 1: `r6-closure-matrix.mts` 208/208 (unframed no identidad 400 estático/0 filas/0 embeddings; identity/empty/absent 200/108/7; framing/body/chunked/límites/guardas OK) y `r6-extended-fuzz.mts` 257/257 (200+ mutaciones de header, HTTP/1.0, mayúsculas, obs-fold, TE variantes, trailers, gzip bomb chunked, paths extra, absolute-form).
- Adversario 2: `r6-r5-closure.mts` `cases:319, failures:[], leaks:[]`; todas las variantes no identidad/malformadas × 5 `Content-Type` × unframed/CL0/body dieron 400 estático/0 filas/0 embeddings; identity/empty/absent 200/108; gzip/GZIP/deflate/br válidos 200/108; malformados/oversize 400/413 sin ingesta.
- Adversario 3: `r5-1-closure.mts` 427 casos (`reject400:312`, `valid200:100`, `reject413:5`, `characterize:10`, `failures:[]`, idempotencia `sameIds:true`, 419 líneas de log sin fugas, `finalRows:0`); `r5-1-content-encoding.mts` con `identity`/vacío 200/108/7.
- Adversario 4: matriz R5-1 283/283 (215 rechazos estáticos, 68 aceptaciones 200/108/7, logs limpios), fuzz encoding/framing 134/134, framing extras 13/13 y `TE-empty` rechazado por Node con 0 filas/0 embeddings.

**R5-1 cerrado.**

## Cierre R4-1/R4-2, R3-1/R3-2/R3-3, N1–N5 y F1–F11

| ID | Estado ronda 6 | Evidencia lead + adversarios |
|---|---|---|
| R4-1 | **Cerrado** | Lead `vector-closures.mts`: `rejectedVariants=20`, `rejectedAllPass=true`, `normalVariants=6`, `normalAllPass=true`, `pairFailures=[]` (incluye `midpoint-3x`, `midpoint-192x`, `mixed-signs-boundary`, par A/B y FMA de 8 componentes con 502 `PROVIDER_ERROR` estático, 0 filas/0 LLM; vectores normales OK). `vector-pair-fuzz.mts`: `{"generated":195}`, `{"accepted":195,"pairChecks":38025,"badQueries":0,"rangeSample":{"minD":0,"maxD":2,"nullCount":0}}`. `vector-normal-paths.mts`: Admin 200/108, Generación 200/3 tickets/1 LLM. Adversarios 1–4 reejecutaron las mismas matrices/miles de pares sin fallas. |
| R4-2 | **Cerrado** | Lead `r4-2-closures.mts`: `cases=24, failures=[]` (16 inválidos unframed/CL0/body con latin1, utf-foo, utf-16, máscara quoted, parámetro malformado y obs-text NBSP → 400 estático/0 filas; 8 válidos → 200/108 filas). `obs-params-compare.mts`: `{"cases":43,"differences":0}`. Adversarios 1–4: `r4-2-edge`, `obs-charset-bypass` 6/6 y matrices propias sin bypass. |
| R3-1 | **Cerrado** | Lead `r3-1-magnitude-closure.mts`: `{"variants":7,"allPass":true}` (1e-45, 1e-25, 1e20, float32 max). `n1-standard-closure.mts`: `{"variants":11,"providerRejectedAll":true,"adminPass":11,"generationPass":11}`. Adversarios 1–4 confirmaron. |
| R3-2 | **Cerrado** | Lead `obs-charset-bypass.mts` 6/6 (canónico y obs-text `utf-foo`, `utf-16`, quoted mask latin1 → 400 estático/0 filas); `obs-params-compare.mts` 43/43; `probe-obs-gzip.mts`: oversized 413, malformado 400, válido 502, bytes inválidos 400. Adversarios 1–4 confirmaron. |
| R3-3 | **Cerrado** | Lead `n5-source-count-residual.mts`: 32 768 fuentes → `{"documents":32768,"chunks":1}` en 6945 ms sin `P2035`; `r3-3-source-rollback.mts`: 32 768 fuentes + fallo `P2010`/`0x00` → `rowsBefore=rowsAfter=1`, `rollbackIntact=true`. Adversario 2: 32 768 en 16 306 ms y rollback; adversarios 3/4 también OK. |
| N1 | **Cerrado** | Lead `vector-closures.mts` 20/20 variantes inválidas rechazadas (cero, `-0`, NaN, Inf, `1e39`, `1e308`, `1e50`, `1e-50`, `MIN_VALUE`, sparse, bordes); `f11-vector-variants.ts` 12/12; `n1-standard-closure` 11/11. Adversarios 1–4 confirmaron. |
| N2 | **Cerrado** | Lead `n2-concurrency.mts`: `{"iterations":20,"bad":0,"empty":0}`; `f3-concurrency.ts`: 3 iteraciones HTTP concurrentes `[200,200,200,200]` con 108 filas idénticas; repositorio 4×`fulfilled:40`, 40 filas, `idsMatch:true`. Adversarios 1–4: 20 iteraciones `bad:0, empty:0`. |
| N3 | **Cerrado** | Lead `f6-body-limit.ts` 28 líneas: 27 variantes rechazadas (26 oversized 413 + 1 `application/json quoted charset` 400) con `ingestExecuted:false`/`embedCallsTotal:0` y control pequeño 502; `n3-body-fuzz.mts`: `cases:60, failures:3` — los 3 son parámetros malformados que dan 400 estático/0 embeddings (más estricto, sin ingesta); `r4-2-closures` 24/24; `probe-obs-gzip` OK. Adversarios 1–4: fuzz/matrices de framing y límites 16384/16385 sin bypass. |
| N4 | **Cerrado** | Lead `n4-guard-order.mts`: flag off 8×404; token ausente `[401×5,429]` con `Retry-After:60`; token inválido `[401×5,429]` y válido tras cupo 429; ventanas `[400×5,429]` y `[413×5,429]`; `embedCalls:0`. `probe-paths.mts`: 18 paths sin bypass. `r6-guard-encoding.mts`: flag off 404 con encoding inválido, ventana `[400×5,429]`. Adversarios 1–4: matrices de auth/guardas/paths/logs limpias. |
| N5 | **Cerrado** | Lead `n5-batches-rollback.mts`: `replaceSource-5462` 5462 filas; rollback tras 5462+fallo con `seed-00000` intacto; límites `[5461,5462]`/`remainingRows:10923`. Adversarios 1–4: lotes, rollback y prune OK (adversario 3: prune 109→108 con mismos `chunkId`). |
| F1 | **Cerrado / sin regresión** | Lead `f1-hnsw.ts`: churn 2000 filas (`liveRows:2000`, retrieved 5, `distancesSorted:true`), Generación 200/5 tickets/`retrievedChunkCount:5`, `TOP_K=50` devuelve 50 únicos `allNear:true`. Adversarios 1–4 y suite DB 129/129 verdes. |
| F2 | **Cerrado / sin regresión** | Lead `f2-repair-prompt.ts`: `repairSaysArray=false`, `repairSaysRootObject=true`, `repairSaysTicketsField=true`; reparación `{"result":"OK","tickets":1,"repairAttempts":1,"llmCalls":2}`. Adversarios 1/2/3/4: reparación acotada y rechazos estrictos. |
| F3 | **Cerrado / sin regresión** | Lead `f3-concurrency.ts`: `[200,200,200,200]` ×3, 108 filas idénticas; repositorio 4×`fulfilled:40`, `idsMatch:true`. Adversarios 1–4 confirmaron. |
| F4 | **Cerrado / sin regresión** | Lead `f4-surrogate.ts`: boundary/overlap/ZWJ/all-astral `wellFormed`/`roundtrip`/`deterministic` true; ingesta DB emoji 1 doc/2 chunks idempotente. Adversarios 1–4 confirmaron. |
| F5 | **Cerrado / sin regresión** | Lead `f5-loader.ts`: timeout+pending `starts:1 maxInFlight:1`; caché same true; rejection/sync throw `attempts:2`; 5 waiters `starts:1 allSame:true`. Adversarios 1–4 confirmaron. |
| F6 | **Cerrado / sin regresión** | Lead `f6-body-limit.ts` variantes oversized 413/400 sin ingesta; `n3-body-fuzz` 60 casos y `r4-2-closures` 24/24; R5-1 matrix/fuzz con límites; `probe-obs-gzip` gzip oversized 413. Adversarios 1–4: bombas gzip/deflate/br y chunked sin bypass. |
| F7 | **Cerrado / sin regresión** | Lead `n4-guard-order.mts`, `probe-paths.mts` 18 paths y `r6-guard-encoding.mts`: orden flag→rate limit→Bearer→validación→parsers; 404/401/429/400/413 esperados, 0 embeddings. Adversarios 1–4 confirmaron sin bypass de XFF/paths. |
| F8 | **Cerrado** | Lead `f8-body-parser-errors.ts` 13 casos (gzip inválido/oversized/válido, charset latin1, encoding compress/deflate inválidos, text/plain/octet/no-ct → 400/413/502 estáticos sin fugas); R5-1 unframed cerrado en matriz/fuzz; `probe-obs-gzip` OK. Adversarios 1–4: sin fugas ni 500 en errores de parser. |
| F9 | **Cerrado / sin regresión** | Lead `f9-citation.ts`: 6/11 code points y mixed → `quote_too_short`; 12 emoji/mixed/ZWJ/combining OK; surrogates aislados `quote_not_substring`; FakeLlm astral 80 code points well-formed. Adversarios 1–4: citas fabricadas/no recuperadas/cruzadas/case-flip/whitespace rechazadas con 502 y sin fugas. |
| F10 | **Cerrado / sin regresión** | Lead `f10-timeouts.ts`: `2147483647` aceptado; `2147483648`, `3000000000`, `9007199254740992`, `0`, `-1`, `1.5`, `+5`, `" 5 "` rechazados; timer máximo OK. Adversarios 1/2/3/4: OpenRouter simulado 429/5xx/timeout/abort/invalid_response/401 sin reintentos infinitos ni fugas. |
| F11 | **Cerrado** | Lead `vector-closures.mts` 20/20; `f11-vector-variants.ts` 12/12 `ProviderError invalid_vector`, Admin/Generación 502 `PROVIDER_ERROR` estático, 0 filas/0 LLM; `n1-standard-closure` 11/11. Adversarios 1–4 confirmaron. |

## Hallazgos nuevos/abiertos

**Ninguno verificado.** Los cuatro adversarios reportaron 0 hallazgos y el lead no conservó ninguno; R5-1 quedó cerrado y no apareció un residual en `Content-Encoding`/framing/headers ni en las demás superficies. No se aplicaron fixes en esta ronda.

## Dropped

- **Adversario 1 — 0 hallazgos presentados; 0 conservados.** Descartó: artefacto de su propio harness CJS/ESM (corregido, no producto), falso positivo de gzip corrupto que solo cambiaba XFL/OS, listas/duplicados de `Content-Type` y media types no-JSON (ya caracterizados en rondas 2–5, sin bypass de límite), rechazos más estrictos de headers raros (`identity,`, comas vacías, parámetros, `\v`, obs-text, no-ASCII, `x-gzip`/listas framed, `identity, identity` framed) sin ingesta, trailer `Content-Encoding: gzip` con cuerpo chunked sin comprimir (el trailer no aplica encoding retroactivo), framing inválido rechazado por Node con 400 vacío, 3 fallos legados de `n3-body-fuzz` (400 estático nuevo por parámetros malformados), `f8` con `text/plain` no-JSON (502/ingesta esperada, límite raw vigente), `Error` genérico no-`ProviderError` → 500 estático sin fugas, `f13` obsoleto, 400 global en `/api/status`/rutas no-admin con unframed gzip (endurecimiento sin mutación/bypass), y riesgos de cambio futuro/estilo.
- **Adversario 2 — 0 hallazgos presentados; 0 conservados.** Descartó: duplicados con elemento vacío de `Content-Encoding`, `identity, identity` framed y `x-gzip` framed (400 estático/0 filas/0 embeddings, más estrictos, sin bypass), framing inválido rechazado por Node (CL+TE, CL duplicado, TE identity/empty/gzip, obs-fold), 3 fallos legados de `n3-body-fuzz`, `text/plain; charset=latin1` y listas de `Content-Type` no-JSON (comportamiento previo sin bypass de encoding/límite), un fallo aislado de su primera corrida DB en paralelo con `npm test` por `prisma generate` concurrente (reejecutado aislado 129/129, no reproducible), una primera versión imprecisa de su propio fuzz (11 falsos fallos: mayúsculas `IDENTITY` esperadas 400 incorrectamente, duplicados vacíos y TE identity; reemplazada por `r6-r5-closure.mts` 319/0 fallas reales), y estilo/futuro.
- **Adversario 3 — 0 hallazgos presentados; 0 conservados.** Descartó: 3 fallos legados de `n3-body-fuzz` (400 estático/0 embeddings), rechazos 400 vacíos de Node por framing/CL/TE inválidos, framing raro rechazado estático (`chunked` vacío con br/gzip/deflate/compress, CL con tabs, duplicados de encoding, `gzip;q=1`), cuerpos comprimidos válidos con framing (200/108/7) y bombas infladas 413 (límite 16 KB vigente), validación global no-admin 400 sin efecto, inyección SQL/datos raros parametrizada (108 filas intactas), fallo genérico no-`ProviderError` → 500 estático sin fugas, citas/reparación/contrato rechazados correctamente y logs/errores sin fugas. Límites de entorno sin deploy/red.
- **Adversario 4 — 0 hallazgos presentados; 0 conservados.** Descartó: rechazos de Node con 400 vacío (bytes CTL en header, TE/CL inválidos, CL+TE, TE identity, método minúscula, obs-fold, bytes trailing unframed), 400 global no-admin en GET `/api/status`, `/health` y paths desconocidos con unframed gzip (misma clase de sobre-rechazo global aceptada en ronda 5, sin bypass), `identity, identity` framed rechazado 400 frente a unframed 200 (más estricto, seguro), bytes trailing unframed con identity (segunda request inválida; probe ambiguo removido), listas/duplicados de `Content-Type`, cuerpo admin ignorado (corpus fijo), candidatos de prompt-injection/leak (respuestas/logs limpios; reparación usa datos escapados), comprimidos malformados/no soportados y zstd/bombas 400/413 sin ingesta, `f13` obsoleto, y riesgos teóricos/futuros (TOCTOU directo de repositorio, cancelación del loader, mapa de rate limit, tamaño de respuesta del proveedor).
- **Lead:** confirmó que `x-gzip` framed y `identity, identity` framed dan 400 estático (body-parser legacy, sin ingesta), que framing inválido/ilegal lo rechaza Node con 400 vacío antes de Express (0 filas, 0 embeddings), que `GET /api/status` bodyless con unframed gzip da 400 estático global (sin bypass, misma clase que R5), que los 3 fallos de `n3-body-fuzz` son expectativas viejas (400 estático/0 filas) y que el reclamo `Content-Encoding` con framing válido gzip/deflate/br funciona como corresponde (200/108/7) mientras los inválidos/oversized dan 400/413 sin ingesta. Nada se conservó como hallazgo.

## Superficies atacadas sin hallazgo verificado

- **R5-1 / HTTP headers y framing:** unframed sin CL/TE con `Content-Encoding` no identidad (alias, mayúsculas, listas, comas vacías, OWS, obs-text, parámetros, duplicados), con/sin `Content-Type` y con charsets válidos/inválidos/obs-text; `identity`/vacío/ausente/listas de identity; CL0, body, chunked, gzip/deflate/br válidos, malformados, truncados, vacíos, bombas infladas, oversized, charset inválido, `x-gzip` framed; duplicados de headers, CL/TE inválidos, HTTP/1.0, absolute-form, query/trailing slash, `Expect: 100-continue`, trailers, obs-fold, header names mixtos y paths extra; guardas flag off 404, rate limit `[400×5,429]`, bearer 401, XFF sin bypass, 0 filas/0 embeddings/0 LLM en rechazos y logs allowlist sin fugas. Matrices independientes: 240 + 192 lead, 208+257 adversario 1, 319 adversario 2, 427 adversario 3, 283+134+13 adversario 4 (más intent/OpenRouter/SQL/admin).
- **Vectores/R4-1/R3-1/N1/F11:** cotas de norma² `[1e-12,1e18]`, bordes exactos y float32 adyacentes, doble redondeo/FMA de 8 componentes, `-0`, NaN, Inf, overflow/underflow/sparse, pares aceptados y búsquedas; rechazo `invalid_vector`/`Invalid embedding vector`, 502 estático, 0 filas/0 LLM, vectores normales y pares aceptados con distancias finitas `[0,2]`.
- **Charset/obs-text/R4-2/R3-2/F6/F8/N3:** canónico y obs-text (NBSP/0x80/0xFF), mayúsculas, quoted/escape, parámetros válidos/malformados/duplicados, listas y media types no-JSON, unframed/CL0/body/chunked, gzip/deflate/br/zstd, límites exactos 16384/16385, JSON malformado/primitivo/duplicado, oversized y bombas; 400/413 estáticos sin ingesta.
- **Persistencia/recuperación/generación:** SQL injection parametrizada en recuperación/ingesta/prune/brief; idempotencia y prune de fuentes ajenas; HNSW/churn/TOP_K=50; concurrencia y snapshots A/B; lotes 5461/5462/32 768 y rollback atómico; citas fabricadas/cruzadas/no recuperadas/cortas/case-flip/whitespace, Unicode/emoji/surrogates; schema estricto, reparación acotada, 9 tickets, campos extra, `__proto__`; prompt injection escapada y sin fugas; provider simulado 429/5xx/timeout/abort/401/invalid_response sin fugas de claves/briefs.
- **Admin/guardas/logs:** feature flag, rate limit, bearer, path variants, XFF, métodos HTTP, corpus fijo (body no elige fuente), 404/401/429/400/413/500/502/503 estáticos sin fugas de tokens, headers, briefs, prompts, cuerpos ni claves.
- **Fuera de alcance/no ejecutado:** no se cambió modelo, dimensión 384, migraciones, umbrales ni flags; no se ejecutaron deploy, Render, smoke HTTP, `embeddings:fetch`, `embeddings:bench`, benchmark real, evals, OpenRouter real ni red.

## Nota de gate

Con **cero hallazgos nuevos/abiertos** y **R5-1 cerrado** (junto con R4-1/R4-2, R3-1/R3-2/R3-3, N1–N5 y F1–F11 verificados sin regresiones), el ítem de G2 de `@pstack-interrogate` post-merge sin hallazgos probados abiertos queda cumplido con este informe. **G2 sigue NO alcanzado** porque siguen pendientes el smoke de staging (`api-smoke.json`), la verificación de producción (`GET /api/status` con flags false y `POST /api/admin/ingest` → 404), la actualización final del tablero, `@retro` y `/new` (y la aprobación del dueño). No se aplicaron fixes en este chat.
