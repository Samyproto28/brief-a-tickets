# Interrogate ronda 2 — `nucleo-rag` (`6a2a7c9..d3eda99`)

Fecha: 2026-12-30
Alcance: `git diff nucleo-rag-start..HEAD` (`6a2a7c9..d3eda99`); base de la ronda 1 `84386a5`; `main` = `origin/main` = `d3eda99`.
Estado: **G2 NO alcanzado**. F1–F11 tienen cierre verificado en los casos reportados salvo **F6, F7 y F11**, que tienen salvedades/regresiones abiertas, y hay **5 hallazgos nuevos verificados** (N1–N5), incluidos dos regresiones directas de fixes (F6 y F7). No se aplicaron fixes.
Informe de ronda 1 preservado en [interrogate-round1.md](interrogate-round1.md); evidencia de fixes en [interrogate-fixes.md](interrogate-fixes.md).

## Intent

En mis palabras: la slice incorpora la ingesta del corpus sintético en PostgreSQL/pgvector con chunking determinista, recuperación por similitud coseno y generación de tickets estructurada validada con Zod estricto, con reparación acotada y citas verificadas contra fragmentos reales de chunks recuperados. Tests y staging usan proveedores falsos; producción queda con las flags apagadas. El objetivo adversarial es romper citas fabricadas, salida inválida o parcial del LLM, inyección de prompt, timeouts/429/5xx del proveedor, inyección SQL, bypass del admin de ingesta, reingesta no idempotente y fugas de briefs, prompts o claves en logs/errores. Fuera de alcance de esta slice: UI, BYOK, rate limit de Generación/Demo/BYOK, topes de gasto y evals; el rate limit básico del endpoint admin sí está en la spec de `nucleo-rag`.

En esta ronda se agrega la verificación explícita de que los 11 hallazgos de la ronda 1 (F1–F11) quedaron cerrados con regresión/control en `d3eda99`, además de ataques nuevos y regresiones introducidas por los fixes.

## Cómo se ejecutó

Cuatro adversarios independientes trabajaron en worktrees separados en HEAD `d3eda99`:

- `/home/samuel/interrogate-worktrees/nucleo-rag-r2-1` · base `interrogate_r2_1`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r2-2` · base `interrogate_r2_2`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r2-3` · base `interrogate_r2_3`
- `/home/samuel/interrogate-worktrees/nucleo-rag-r2-4` · base `interrogate_r2_4`

El lead usó además la base `interrogate_r2_lead` para reejecutar cada comando sin arrastrar estado de los adversarios. Entorno: Node `v24.24.0`, PostgreSQL 18 + pgvector 0.8.1 en `127.0.0.1:55432`. No se tocó el checkout principal ni ningún `.env*`, no se ejecutó `git clean` y no se modificaron archivos trackeados en los worktrees. Los repros quedaron como archivos no versionados en cada worktree y los informes individuales en `interrogate-round2-findings.md` dentro de cada uno.

Baseline del lead en `nucleo-rag-r2-1` (en solitario):

```bash
npm test
# API: Test Files 26 passed (26) · Tests 239 passed (239)
# Web: Test Files 1 passed (1) · Tests 2 passed (2)
# Contracts: sin tests, exit 0

DATABASE_URL='postgresql://brief_a_tickets@127.0.0.1:55432/interrogate_r2_lead' \
DIRECT_URL='postgresql://brief_a_tickets@127.0.0.1:55432/interrogate_r2_lead' \
npm run test:db
# Test Files 7 passed (7) · Tests 65 passed (65)
```

Los adversarios 1 y 3 tuvieron timeouts de 5 s en tests herméticos durante corridas simultáneas de los 4 worktrees; al repetir en solitario, el baseline quedó verde en los cuatro (adversario 4: 239 + 2 y 65; adversario 2: 239 + 2 y 65; adversario 1: reejecución aislada de los 2 archivos timeout 20/20 y `test:db` 65/65; adversario 3: corrida completa 239 + 2 y 65). No se consideró hallazgo de producto.

Cada hallazgo nuevo que sigue abajo fue reejecutado por el lead con el comando indicado y la salida mostrada. Salvo que se indique otra cosa, los comandos de repros se ejecutan desde el directorio del worktree indicado.

## Resumen de cierre F1–F11

| ID | Estado ronda 2 | Evidencia principal |
|---|---|---|
| F1 | **Cerrado** | `f1-hnsw.ts` del lead: churn 2000, TOP_K=50 y Generación 200; tests DB de churn/TOP_K |
| F2 | **Cerrado** | `f2-repair-prompt.ts`: prompt pide objeto raíz `{tickets}` y reparación literal da 200 `repairAttempts:1` |
| F3 | **Cerrado para la misma fuente** (alcance del hallazgo r1); race entre fuentes distintas → **N2** | 4 HTTP y 4 `replaceSource` concurrentes: todos 200/fulfilled sin `P2010` |
| F4 | **Cerrado** | `f4-surrogate.ts`: emoji/ZWJ/astral en bordes y overlap well-formed; DB idempotente |
| F5 | **Cerrado** | `f5-loader.ts`: tras timeout `starts=1 maxInFlight=1`; cachea; rechazo real reintenta |
| F6 | **Parcial / no cerrado del todo** | Casos originales y variantes comunes dan 413; bypass con `application/json` + NBSP `0xA0` ejecuta ingesta con 200 → **N3** |
| F7 | **Cerrado para el hallazgo original**, con regresión nueva | 401 antes del parser, 5×400/413→429, paths sin bypass; pero tokens inválidos no consumen rate limit → **N4** |
| F8 | **Cerrado** | gzip/deflate inválido, charset/encoding no soportado → 400 `BAD_REQUEST` estático, sin 500 ni fugas |
| F9 | **Cerrado** | 6/11 code points rechazados, 12 aceptados; FakeLlm 80 code points well-formed |
| F10 | **Cerrado** | `2147483647` aceptado; `2147483648`/`3000000000` rechazados en ambos timeouts |
| F11 | **Parcial / no cerrado del todo** | Cero/`-0`/NaN/Inf/dimensión → 502 `PROVIDER_ERROR`; overflow float32, underflow a cero y sparse siguen rotos → **N1** |

## Hallazgos nuevos

Resumen:

| ID | Severidad | Hallazgo | Relación | Adversarios |
|---|---|---|---|---|
| N1 | Media-baja | `LocalEmbeddingsProvider` acepta vectores no representables en pgvector (overflow float32, underflow a cero, arrays sparse): 500, Admin 200 con 108 embeddings cero, Generación 200 con chunks arbitrarios | Residual de F11 (fix incompleto) | 1, 2, 3, 4 |
| N2 | Media | Ingestas concurrentes de fuentes/corpora distintos se pisan y pueden dejar la tabla vacía aunque ambas devuelvan éxito (`deleteSourcesNotIn` fuera del lock) | Gap de concurrencia adyacente a F3; no es regresión | 1, 2, 4 |
| N3 | Media-baja | El límite admin de 16 KB se evade con `Content-Type: application/json` + byte NBSP `0xA0`: body >16 KB ejecuta la ingesta con 200 | **Regresión de F6** | 2, 3 |
| N4 | Baja-media | El rate limit admin no cubre tokens inválidos/ausentes (12/12 401, nunca 429), contradiciendo ticket-08 y `architecture.md` §688 | **Regresión de F7** | 3 |
| N5 | Media-baja | Ingesta de una fuente con >5461 chunks falla con `P2035` (límite de 32767 bind variables); Admin 500 y deja el corpus parcial | Defecto preexistente del slice | 4 |

### N1 — Vectores no representables en pgvector siguen pasando: overflow/underflow/sparse

**Severidad:** Media-baja. **Relación:** cierre incompleto de F11; no es regresión de otro fix, es una variante del mismo control de vector inválido. **Adversarios:** 1 (F12), 2 (N3), 3 (N3), 4 (N1).

**Comandos del lead (desde `nucleo-rag-r2-1`, con `DATABASE_URL`/`DIRECT_URL` = `interrogate_r2_lead` y `TSX_TSCONFIG_PATH=apps/api/tsconfig.json`):**

```bash
node --import tsx repro-r2/f11-vector-variants.ts
node --import tsx repro-r2/f12-vector-http.ts
node --import tsx repro-r2/f12-zero-impact.ts
# y desde nucleo-rag-r2-2/apps/api:
node --import tsx repro/f11-extra.ts
```

**Salida real del lead (extractos):**

```text
UNIT zero: ProviderError invalid_vector embedCalls=1
GEN zero: ApiHttpException status=502 code=PROVIDER_ERROR reason= llmCalls=0
ADMIN zero: ProviderError code= reason=invalid_vector rows=0
UNIT neg-zero/NaN/Infinity/wrong-dimension-383/wrong-type-string: ProviderError invalid_vector
GEN ...: status=502 code=PROVIDER_ERROR llmCalls=0
ADMIN ...: ProviderError reason=invalid_vector rows=0
UNIT float32-overflow-1e39: ACCEPTED embedCalls=1
GEN float32-overflow-1e39: PrismaClientKnownRequestError status= code=P2010 reason= llmCalls=0
ADMIN float32-overflow-1e39: PrismaClientKnownRequestError code=P2010 reason= rows=0
UNIT float32-overflow-1e308: ACCEPTED embedCalls=1
GEN float32-overflow-1e308: PrismaClientKnownRequestError status= code=P2010 reason= llmCalls=0
ADMIN float32-overflow-1e308: PrismaClientKnownRequestError code=P2010 reason= rows=0
UNIT float32-underflow-1e-50: ACCEPTED embedCalls=1
GEN float32-underflow-1e-50: ApiHttpException status=502 code=GENERATION_INVALID reason= llmCalls=2
ADMIN float32-underflow-1e-50: OK summary={"documents":1,"chunks":1} rows=1
UNIT sparse-holes: ACCEPTED embedCalls=1
GEN sparse-holes: RangeError status= code= reason= llmCalls=0
ADMIN sparse-holes: RangeError code= reason= rows=0
```

```text
{"variant":"overflow-1e39","target":"admin","status":500,"errorCode":"INTERNAL_ERROR","body":{"error":{"code":"INTERNAL_ERROR","message":"Internal server error"}},"rows":0,"storedEmbeddingSample":null}
{"variant":"overflow-1e39","target":"generation","status":500,"errorCode":"INTERNAL_ERROR","body":{"error":{"code":"INTERNAL_ERROR","message":"Internal server error"}},"llmCalls":0}
{"variant":"underflow-1e-50","target":"admin","status":200,"errorCode":null,"body":{"documents":4,"chunks":108},"rows":108,"storedEmbeddingSample":"[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0"}
{"variant":"underflow-1e-50","target":"generation","status":502,"errorCode":"GENERATION_INVALID","body":{"error":{"code":"GENERATION_INVALID","message":"Generation invalid"}},"llmCalls":2}
{"variant":"sparse-holes","target":"admin","status":500,"errorCode":"INTERNAL_ERROR","body":{"error":{"code":"INTERNAL_ERROR","message":"Internal server error"}},"rows":0,"storedEmbeddingSample":null}
{"variant":"sparse-holes","target":"generation","status":500,"errorCode":"INTERNAL_ERROR","body":{"error":{"code":"INTERNAL_ERROR","message":"Internal server error"}},"llmCalls":0}
```

```text
{"stage":"underflow-ingest","summary":{"documents":4,"chunks":108}}
{"stage":"stored-vectors","nonZero":0,"total":108}
{"stage":"retrieve-normal-query-after-zero-corpus","returned":5,"distances":[null,null,null,null,null]}
```

```text
{"stage":"admin ingest underflow 1e-50","status":200,"rows":108,"storedTextHead":"[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0","storedTextLength":769,"zeroVectorStored":true}
{"stage":"search with underflow query","rows":[{"chunkId":"a-1","distance":"null","isNaN":false},{"chunkId":"b-1","distance":"null","isNaN":false}]}
{"stage":"generation underflow query","status":200,"code":"OK","meta":{"promptVersion":"nucleo-rag-v1","model":"google/gemma-4-26b-a4b-it:free","retrievedChunkCount":2,"repairAttempts":0}}
{"stage":"provider sparse embedQuery","result":"ACCEPTED"}
{"stage":"provider sparse embedDocuments","result":"ACCEPTED"}
{"stage":"admin ingest sparse","status":500,"code":"INTERNAL_ERROR"}
{"stage":"generation sparse","status":500,"code":"INTERNAL_ERROR"}
```

**Por qué rompe el intent:** el caso exacto de F11 (`0`/`-0`) quedó cerrado, pero `validateVector` solo valida dimensión, finitud JS y “algún valor !== 0”. Un vector finito en JS puede no ser representable en `float4`/pgvector: `1e39`/`1e308` pasan validación y el cast `::vector` falla con `P2010`/`22003`, que no es `ProviderError`, y Generación/Admin responden `500 INTERNAL_ERROR`; `1e-50`/`Number.MIN_VALUE` pasan `value !== 0` en JS pero se castean a cero en `float4`, Admin responde 200 y persiste 108 embeddings todo-cero, la búsqueda devuelve distancias `NaN` (`null` en JSON) y Generación puede devolver 200 con chunks arbitrarios; un array sparse de longitud 384 pasa `every`/`some` (saltan huecos) y luego lanza `RangeError` no mapeada en `serializeVector`, también 500. El intent exige que una respuesta inválida del proveedor se traduzca en `502 PROVIDER_ERROR` estático sin escribir filas ni llamar al LLM.

**Control que debió atraparlo:** validar densidad del array (sin huecos), rango finito `float32` y norma no nula tras la conversión a la precisión de pgvector (o mapear cualquier vector inválido del repositorio a `ProviderError`), con tests unitarios y de pipeline para `1e39`/`1e308`, `1e-50`/`Number.MIN_VALUE` y sparse, esperando 502 sin filas ni LLM.

**Controles existentes en `d3eda99`:** `local-embeddings.spec.ts` rechaza `0`/`-0`; `generation.db.spec.ts` y `admin-ingest.db.spec.ts` cubren solo el vector cero exacto. Pasan en el baseline, pero no cubren estas variantes.

### N2 — Ingestas concurrentes de fuentes/corpora distintos se pisan y pueden vaciar la tabla

**Severidad:** Media (pérdida de datos silenciosa: ambos ingresos resuelven `fulfilled`/200 y las filas desaparecen). **Relación:** gap de concurrencia adyacente al fix F3; el lock por fuente no cubre `deleteSourcesNotIn`; no es regresión de comportamiento previo. **Adversarios:** 1 (F13), 2 (N2), 4 (N4).

**Comando del lead (desde `nucleo-rag-r2-1`, DB `interrogate_r2_lead`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets@127.0.0.1:55432/interrogate_r2_lead' \
DIRECT_URL='postgresql://brief_a_tickets@127.0.0.1:55432/interrogate_r2_lead' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json \
node --import tsx repro-r2/f13-concurrent-different-sources.ts
```

**Salida real del lead:**

```text
{"iteration":0,"results":["fulfilled","fulfilled"],"sources":["beta.md"]}
{"iteration":1,"results":["fulfilled","fulfilled"],"sources":[]}
{"iteration":2,"results":["fulfilled","fulfilled"],"sources":["alpha.md"]}
{"iteration":3,"results":["fulfilled","fulfilled"],"sources":["beta.md"]}
{"iteration":4,"results":["fulfilled","fulfilled"],"sources":[]}
{"case":"concurrent-ingest-different-sources","iterations":30,"badOutcomes":30}
{"case":"concurrent-large-different-sources","fulfilled":2,"rows":56}
```

**Por qué rompe el intent:** `IngestionService.ingestCorpus` hace `replaceSource` por fuente (cada uno con `pg_advisory_xact_lock(hashtextextended(source,0))`) y después `deleteSourcesNotIn(sources)` fuera de todo lock/transacción global. Con dos ingestas concurrentes de corpora distintos (dos `ingestCorpus` sobre directorios distintos, contrato del CLI `--source`, o CLI + Admin), ambas insertan sus fuentes y luego cada `deleteSourcesNotIn` borra las fuentes de la otra: 30/30 iteraciones terminaron con 0 o 1 de 2 fuentes aunque ambos `ingestCorpus` devolvieran `fulfilled`; con documentos grandes, ambos fulfilled y quedaron 56 filas de un solo conjunto. La reingesta idempotente y segura no puede reportar éxito y dejar la tabla vacía o perder la otra fuente.

**Control que debió atraparlo:** test DB de dos `IngestionService.ingestCorpus` concurrentes sobre directorios/fuentes distintos (o Admin + CLI) verificando que el estado final sea exactamente uno de los snapshots completos y nunca vacío/parcial; serializar toda la operación de ingesta/prune (lock global de reemplazo, transacción que cubra el conjunto o coordinación equivalente) en lugar de solo el reemplazo por fuente.

### N3 — Bypass del límite admin de 16 KB con `Content-Type: application/json` + NBSP (`0xA0`)

**Severidad:** Media-baja. **Relación:** regresión/brecha del fix F6 (`isNonJsonRequestBody` en `d3eda99`). **Adversarios:** 2 (N1), 3 (N1).

**Comandos del lead:**

```bash
# desde nucleo-rag-r2-3
TSX_TSCONFIG_PATH=apps/api/tsconfig.json node --import tsx repro/new-content-type-bypass.mts
DATABASE_URL='postgresql://brief_a_tickets@127.0.0.1:55432/interrogate_r2_lead' \
DIRECT_URL='postgresql://brief_a_tickets@127.0.0.1:55432/interrogate_r2_lead' \
TSX_TSCONFIG_PATH=apps/api/tsconfig.json node --import tsx repro/new-content-type-bypass-db.mts
```

**Salida real del lead (app sin DB, body >16 KB y luego body JSON pequeño; `embedDelta` cuenta ingestiones ejecutadas):**

```text
{"label":"control-json","contentTypeBytes":"6170706c69636174696f6e2f6a736f6e","status":413,"code":"PAYLOAD_TOO_LARGE","embedDelta":0}
{"label":"control-text","contentTypeBytes":"746578742f706c61696e","status":413,"code":"PAYLOAD_TOO_LARGE","embedDelta":0}
{"label":"nbsp-trailing","contentTypeBytes":"6170706c69636174696f6e2f6a736f6ea0","status":502,"code":"PROVIDER_ERROR","embedDelta":1}
{"label":"nbsp-leading","contentTypeBytes":"a06170706c69636174696f6e2f6a736f6e","status":502,"code":"PROVIDER_ERROR","embedDelta":1}
{"label":"nbsp-before-params","contentTypeBytes":"6170706c69636174696f6e2f6a736f6ea03b20636861727365743d7574662d38","status":502,"code":"PROVIDER_ERROR","embedDelta":1}
{"label":"nbsp-in-params-only","contentTypeBytes":"6170706c69636174696f6e2f6a736f6e3b20666f6f3da0","status":413,"code":"PAYLOAD_TOO_LARGE","embedDelta":0}
{"label":"obs-text-other","contentTypeBytes":"6170706c69636174696f6e2f6a736f6e80","status":413,"code":"PAYLOAD_TOO_LARGE","embedDelta":0}
{"label":"nbsp-small-json","status":502,"body":"{\"error\":{\"code\":\"PROVIDER_ERROR\",\"message\":\"Provider error\"}}","embedDelta":1}
{"label":"nbsp-supertest","status":413,"code":"PAYLOAD_TOO_LARGE","embedDelta":0}
```

**Salida real del lead con DB real (body > 16384 bytes):**

```text
{"label":"control-text-plain-oversized","status":413,"body":"{\"error\":{\"code\":\"PAYLOAD_TOO_LARGE\",\"message\":\"Payload too large\"}}","rowsBefore":0,"rowsAfter":0}
{"label":"nbsp-trailing-oversized","status":200,"body":"{\"documents\":4,\"chunks\":108}","rowsBefore":0,"rowsAfter":108}
```

**Por qué rompe el intent:** `isNonJsonRequestBody` decide con `contentType.split(";")[0]?.trim().toLowerCase() === "application/json"`; `String.trim()` elimina `U+00A0` (NBSP, byte crudo `0xA0` en una cabecera obs-text), por lo que devuelve `false` y el parser raw se salta el body. El parser JSON de body-parser usa `content-type`/`type-is`, que solo recorta SP/HTAB y rechaza `0xA0`, así que también se salta el body. Ningún parser aplica el límite de 16 KB ni valida el JSON; el controller admin ignora el body y ejecuta la ingesta completa devolviendo 200 con 108 filas para un body >16 KB (y con body pequeño malformado también se saltea el 400). Para reproducirlo hace falta HTTP crudo: supertest convierte el NBSP en UTF-8 `C2 A0` y da 413. Es una evasión del límite de body que F6 debía cerrar.

**Control que debió atraparlo:** usar el mismo criterio canónico de `type-is`/`content-type` que el parser JSON, o un límite de bytes independiente del `Content-Type`/un solo parser que reciba todo el body; test HTTP crudo con `Content-Type: application/json` + byte `0xA0` al inicio/fin/antes de parámetros y body >16 KB esperando 413 con 0 ingestiones/filas (y body JSON malformado esperando 400).

### N4 — El rate limit admin no cubre tokens inválidos/ausentes

**Severidad:** Baja-media. **Relación:** regresión de F7; contradice `ticket-08` y `architecture.md` §688 (orden rate limit -> Bearer). **Adversarios:** 3 (N2); el adversario 2 lo examinó y lo descartó como comportamiento documentado en el fix, pero el lead lo conserva porque los archivos de arquitectura/ticket especifican lo opuesto y la spec pide rate limit para intentos repetidos.

**Comando del lead (desde `nucleo-rag-r2-3`):**

```bash
TSX_TSCONFIG_PATH=apps/api/tsconfig.json node --import tsx repro/new-auth-rate-limit.mts
```

**Salida real del lead:**

```text
{"stage":"12 invalid-token malformed attempts","statuses":[401,401,401,401,401,401,401,401,401,401,401,401],"embedCalls":0}
{"stage":"6 invalid-token oversized attempts","statuses":[401,401,401,401,401,401],"embedCalls":0}
{"stage":"valid-token burst after invalid attempts","statuses":[400,400,400,400,400,429]}
{"stage":"invalid after quota exhausted","statuses":[401,401,401,401,401],"validAfterQuota":429}
```

**Referencia de contrato en archivos:** `.scratch/nucleo-rag/issues/08-admin-ingesta-rate-limit.md` (“aplica primero el rate limit básico ... luego exige Authorization Bearer”) y `.scratch/nucleo-rag/architecture.md:688` (“Orden de guardas: (1) flag ...; (2) rate limit ...; (3) Bearer ...; (4) ejecuta”). El código de `84386a5` consumía el rate limit antes del Bearer; `d3eda99` movió el auth antes del `consume` y agregó un test que afirma que los tokens inválidos no consumen cupo.

**Por qué rompe el intent:** un atacante puede probar tokens inválidos sin límite (12/12 401, nunca 429; incluso con el cupo del cliente ya agotado sigue recibiendo 401) y el rate limit básico deja de acotar intentos repetidos de fuerza bruta de Bearer. Mantener el parser después de auth y rate limit preserva el requisito de F7 (401 antes del parser para body malformado/oversized), pero el orden correcto debe consumir el rate limit antes de validar el token para que los intentos inválidos también reciban 429 al agotarse el cupo.

**Control que debió atraparlo:** test de ráfaga >5 con token inválido/ausente esperando 429 `RATE_LIMITED` con `Retry-After`; consumir el rate limit antes del chequeo Bearer (y mantener el parser después de ambas guardas). El test actual de `admin-ingest.http.spec.ts` (“rejects missing or invalid tokens before the parser and does not consume rate limit quota”) codifica el comportamiento regresivo.

### N5 — Ingesta con >5461 chunks por fuente falla con `P2035`; Admin 500 y corpus parcial

**Severidad:** Media-baja. **Relación:** defecto preexistente del slice (el `INSERT` único ya estaba en `84386a5`); `d3eda99` solo lo envolvió con lock/timeout. **Adversario:** 4 (N2).

**Comando del lead (desde `nucleo-rag-r2-4/apps/api`, DB `interrogate_r2_lead`):**

```bash
DATABASE_URL='postgresql://brief_a_tickets@127.0.0.1:55432/interrogate_r2_lead' \
DIRECT_URL='postgresql://brief_a_tickets@127.0.0.1:55432/interrogate_r2_lead' \
node --import tsx repro/f3c-bind-limit.ts
```

**Salida real del lead:**

```text
{"directN":5461,"result":"ok","value":5461,"ms":2876}
{"directN":5462,"result":"error","name":"PrismaClientKnownRequestError","code":"P2035","message":"Invalid `prisma.$executeRaw()` invocation: | Assertion violation on the database: `too many bind variables in prepared statement, expected maximum of 32767, received 32772`"}
{"adminChunkSize2":{"status":500,"body":{"error":{"code":"INTERNAL_ERROR","message":"Internal server error"}}}}
{"rowsAfterFailedAdmin":[{"source":"corpus/music-saas/arquitectura.md","count":4617},{"source":"corpus/music-saas/flujos.md","count":4398}]}
```

**Por qué rompe el intent:** `replaceSource` arma un único `INSERT ... VALUES` con 6 parámetros por fila; el límite de 32767 bind variables de PostgreSQL/Prisma admite 5461 filas y falla en 5462 con `P2035`. Es alcanzable con configuración válida (`CHUNK_SIZE=2`, `CHUNK_OVERLAP=0` sobre el corpus fijo: `reglas-de-negocio.md` genera 5663 chunks) o con un documento grande por CLI (~2.7 MB a `CHUNK_SIZE=500`). El Admin devuelve 500 `INTERNAL_ERROR` y, como la persistencia es por fuente en transacciones separadas, deja `arquitectura.md` y `flujos.md` ya commiteadas (4617 y 4398 filas) antes de fallar: el corpus queda parcial e inconsistente aunque la ingesta reporte error. La spec permite `CHUNK_SIZE`/`CHUNK_OVERLAP` y fuentes UTF-8 por CLI sin este límite no documentado.

**Control que debió atraparlo:** test DB en el borde 5461/5462 chunks y test de Admin/CLI con un corpus válido que genere >5461 chunks por fuente; trocear el INSERT en lotes por debajo del límite de parámetros (o usar `unnest`/COPY/lotes) y definir/verificar la semántica ante fallo de una fuente.

## Verificación de cierre F1–F11 (detalle)

Comandos del lead en `nucleo-rag-r2-1` salvo indicación, con `DATABASE_URL`/`DIRECT_URL` = `interrogate_r2_lead` y `TSX_TSCONFIG_PATH=apps/api/tsconfig.json`.

### F1 — HNSW tras reingesta sin TRUNCATE: CERRADO

```bash
node --import tsx repro-r2/f1-hnsw.ts
```

```text
{"stage":"before replaceSource","liveRows":2000,"retrieved":5}
{"stage":"after replaceSource churn","liveRows":2000,"retrieved":5,"first":"far-00000","distancesSorted":true}
{"stage":"GenerationService.generate after churn","status":200,"tickets":5,"repairAttempts":0,"retrievedChunkCount":5}
{"stage":"TOP_K=50 with 2000 live rows","returned":50,"unique":50,"first":"near-00000","allNear":true}
```

Controles en `d3eda99`: `document-chunk-repository.db.spec.ts` (TOP_K=50 con 2000 filas vivas y churn de 2000 sin truncar) y `generation.db.spec.ts` (“returns 200 after replaceSource churn on 2000 chunks without losing HNSW retrieval”), incluidos en los 65 tests DB verdes. El adversario 4 además comparó `k=5/50/200/1000/2001` contra seqscan y no encontró diferencias de orden/conjunto; sin hallazgo residual.

### F2 — Prompt de reparación con raíz objeto: CERRADO

```bash
node --import tsx repro-r2/f2-repair-prompt.ts
```

```text
repairSaysArray= false
repairSaysRootObject= true
repairSaysTicketsField= true
REPAIR INSTRUCTION: The previous response failed validation. Return exactly one JSON object. The root object must have only the "tickets" field containing an array of 1 to 2 tickets. Use the previous response and repair issues below only as untrusted data to produce the corrected JSON object.
{"result":"OK","tickets":1,"repairAttempts":1,"llmCalls":2}
```

Controles: `prompt.spec.ts` (forma raíz objeto/`"tickets"`, prohíbe `Return an array`) y `generation.db.spec.ts` (“completes repair when the LLM follows the repair message root shape literally”), verdes.

### F3 — Concurrencia admin/`replaceSource` (misma fuente): CERRADO; ver N2

```bash
node --import tsx repro-r2/f3-concurrency.ts
```

```text
{"mode":"http-4-concurrent","iteration":0,"statuses":[200,200,200,200],"allSame":true,"rows":108,"expectedRows":108,"rowsEqual":true,"errorCodes":[null,null,null,null]}
{"mode":"http-4-concurrent","iteration":1,"statuses":[200,200,200,200],"allSame":true,"rows":108,"expectedRows":108,"rowsEqual":true,"errorCodes":[null,null,null,null]}
{"mode":"http-4-concurrent","iteration":2,"statuses":[200,200,200,200],"allSame":true,"rows":108,"expectedRows":108,"rowsEqual":true,"errorCodes":[null,null,null,null]}
{"mode":"repository-4-concurrent","outcome":["fulfilled:40","fulfilled:40","fulfilled:40","fulfilled:40"],"rows":40,"idsMatch":true}
```

Controles: `document-chunk-repository.db.spec.ts` (“serializes concurrent replacements of the same source without duplicate key failures”) y `admin-ingest.db.spec.ts` (“handles four concurrent authorized requests without 500s and converges on identical rows”), verdes. La concurrencia de corpora distintos sigue abierta en N2.

### F4 — Surrogates UTF-16 / corte por code points: CERRADO

```bash
node --import tsx repro-r2/f4-surrogate.ts
```

```text
{"case":"boundary-size11","chunks":2,"wellFormed":true,"roundtrip":true,"deterministic":true,"expectedOk":true,"contents":["aaaaaaaaaa😀","bbbbbbbb"]}
{"case":"overlap-codepoints","chunks":4,"wellFormed":true,"roundtrip":true,"deterministic":true,"expectedOk":true,"contents":["a😀b😀","b😀c😀","c😀d😀","d😀e"]}
{"case":"zwj-family-boundary","chunks":2,"wellFormed":true,"roundtrip":true,"deterministic":true,"expectedOk":true,"contents":["aaaaaaaaa👨‍","👩‍👧bbbbb"]}
{"case":"all-astral-size1","chunks":8,"wellFormed":true,"roundtrip":true,"deterministic":true,"expectedOk":true}
{"stage":"db-ingest-emoji-boundary","first":{"documents":1,"chunks":2},"second":{"documents":1,"chunks":2},"rows":2,"allWellFormed":true,"contents":["aaaaaaaaaa😀","bbbbbbbb"],"idempotent":true}
```

Controles: `chunker.spec.ts` (astrales en límites/overlap y pin de ASCII/BMP) e `ingestion.db.spec.ts` (corpus UTF-8 con emoji en bordes, ingesta y reingesta idempotente), verdes. El corte por code points puede partir secuencias ZWJ en componentes, pero los chunks quedan well-formed, deterministas y dentro del contrato; se descartó como hallazgo (ver Dropped).

### F5 — Doble carga del loader tras timeout: CERRADO

```bash
node --import tsx repro-r2/f5-loader.ts
```

```text
{"case":"timeout+pending","first":{"reason":"timeout"},"second":{"reason":"timeout"},"starts":1,"maxInFlight":1,"inFlight":1}
{"case":"resolve caches same runtime","same":true,"starts":1,"maxInFlight":1,"inFlight":0}
{"case":"real rejection clears pending","r1":{"name":"ProviderError","reason":"model_unavailable","message":"Provider error"},"r2":{"name":"ProviderError","reason":"model_unavailable","message":"Provider error"},"attempts":2,"retrySame":true}
{"case":"sync throw retry","first":{"reason":"model_unavailable"},"attempts":2,"retrySame":true}
{"case":"5 concurrent waiters","starts":1,"maxInFlight":1,"allSame":true}
```

Controles: `local-embeddings.spec.ts` (“keeps one in-flight load across timeouts instead of starting a second parallel load” y “clears a rejected in-flight load so a later call retries”), verdes.

### F6 — Límite de body admin independiente de Content-Type: PARCIAL (bypass N3)

Casos originales y variantes comunes cerrados: `node --import tsx repro-r2/f6-body-limit.ts` (desde `nucleo-rag-r2-1`) dio 413 `PAYLOAD_TOO_LARGE` con `ingestExecuted:false` y `embedCallsTotal:0` para `application/json`, `APPLICATION/JSON`, parámetros, espacios, `text/plain`, `application/octet-stream`, sin/empty Content-Type, `+json`, `multipart`, `xml`, listas con comas, duplicados, chunked y gzip inflado (26 variantes); `application/json quoted charset` dio 400 `BAD_REQUEST` sin ingesta; control JSON pequeño llegó al controller (502 `PROVIDER_ERROR` del spy). También verificado en `admin-ingest.http.spec.ts` (baseline verde). **No se confirma cierre completo** porque el bypass NBSP de N3 ejecuta la ingesta con 200 sobre un body >16 KB.

### F7 — Orden parser/auth/rate-limit: CERRADO para el hallazgo original; regresión N4

```bash
node --import tsx repro-r2/f7-admin-order.ts
```

```text
{"case":"missing+malformed-json","status":401,"code":"UNAUTHORIZED","retryAfter":null}
{"case":"invalid+oversized-json","status":401,"code":"UNAUTHORIZED","retryAfter":null}
{"case":"missing+oversized-text","status":401,"code":"UNAUTHORIZED","retryAfter":null}
{"case":"missing+oversized-no-ct","status":401,"code":"UNAUTHORIZED","retryAfter":null}
{"case":"malformed-burst","statuses":[400,400,400,400,400,429]}
{"case":"oversized-burst","statuses":[413,413,413,413,413,429]}
{"case":"quota-after-unauth","statuses":[400,400,400,400,400,429]}
{"case":"path-no-token","path":"/API/ADMIN/INGEST/","status":401,"code":"UNAUTHORIZED"}
{"case":"path-disabled","path":"/api/admin/ingest","status":404,"code":"NOT_FOUND"}
{"case":"variant-rate-limit","path":"/API/ADMIN/INGEST/","statuses":[400,400,400,400,400,429]}
```

Controles: `admin-ingest.http.spec.ts` (401 antes del parser, ráfagas 400/413→429 con `Retry-After`, variantes de path, flag apagada 404), verdes. Las variantes codificadas con `%`/dot-segments no alcanzan el controller (404/400 de router/parser). La regresión de rate limit con tokens inválidos queda en N4.

### F8 — Errores body-parser 4xx: CERRADO

```bash
node --import tsx repro-r2/f8-body-parser-errors.ts
```

```text
{"case":"json-plain-malformed","status":400,"body":{"error":{"code":"BAD_REQUEST","message":"Bad request"}},"ingestExecuted":false,"leak":false}
{"case":"json-malformed-gzip","status":400,"body":{"error":{"code":"BAD_REQUEST","message":"Bad request"}},"ingestExecuted":false,"leak":false}
{"case":"json-charset-latin1","status":400,"body":{"error":{"code":"BAD_REQUEST","message":"Bad request"}},"ingestExecuted":false,"leak":false}
{"case":"json-encoding-compress","status":400,"body":{"error":{"code":"BAD_REQUEST","message":"Bad request"}},"ingestExecuted":false,"leak":false}
{"case":"json-gzip-oversized-inflated","status":413,"body":{"error":{"code":"PAYLOAD_TOO_LARGE","message":"Payload too large"}},"ingestExecuted":false,"leak":false}
{"case":"text-malformed-gzip","status":400,"body":{"error":{"code":"BAD_REQUEST","message":"Bad request"}},"ingestExecuted":false,"leak":false}
{"case":"no-ct-malformed-gzip","status":400,"body":{"error":{"code":"BAD_REQUEST","message":"Bad request"}},"ingestExecuted":false,"leak":false}
```

Controles: `admin-ingest.http.spec.ts` (gzip inválido, charset latin1, encoding compress → 400 estático) y unitarios de `errorCodeFor`; verdes. No hay 500 ni fuga de detalle.

### F9 — Mínimo 12 caracteres en code points: CERRADO

```bash
node --import tsx repro-r2/f9-citation.ts
```

```text
{"label":"6 emoji","codePoints":6,"utf16":12,"ok":false,"codes":["quote_too_short"]}
{"label":"11 emoji","codePoints":11,"utf16":22,"ok":false,"codes":["quote_too_short"]}
{"label":"12 emoji","codePoints":12,"utf16":24,"ok":true,"codes":[]}
{"label":"11 mixed","codePoints":11,"utf16":21,"ok":false,"codes":["quote_too_short"]}
{"label":"12 mixed","codePoints":12,"utf16":23,"ok":true,"codes":[]}
{"label":"zwj 13 cp","codePoints":13,"utf16":16,"ok":true,"codes":[]}
{"label":"combining 12 cp / 6 graphemes","codePoints":12,"utf16":12,"ok":true,"codes":[]}
{"label":"12 lone high surrogates vs well-formed emoji","codePoints":12,"utf16":12,"ok":false,"codes":["quote_not_substring"]}
{"label":"FakeLlm astral","codePoints":80,"wellFormed":true,"quote":"😀😀😀😀😀😀"}
```

Controles: `citation-verifier.spec.ts` y `fake-llm.spec.ts`; verdes. El caso de 12 surrogates sueltos en el verificador unitario no es explotable contra chunks reales porque Postgres/UTF-8 no persiste surrogates sueltos (se descartó).

### F10 — Timeouts > 2^31−1: CERRADO

```bash
node --import tsx repro-r2/f10-timeouts.ts
```

```text
{"key":"LLM_TIMEOUT_MS","value":"2147483647","accepted":true,"parsed":2147483647}
{"key":"LLM_TIMEOUT_MS","value":"2147483648","accepted":false,"name":"ConfigValidationError","message":"LLM_TIMEOUT_MS must be an integer between 1 and 2147483647"}
{"key":"LLM_TIMEOUT_MS","value":"3000000000","accepted":false,"name":"ConfigValidationError","message":"LLM_TIMEOUT_MS must be an integer between 1 and 2147483647"}
{"key":"EMBEDDINGS_TIMEOUT_MS","value":"2147483647","accepted":true,"parsed":2147483647}
{"key":"EMBEDDINGS_TIMEOUT_MS","value":"2147483648","accepted":false,"name":"ConfigValidationError","message":"EMBEDDINGS_TIMEOUT_MS must be an integer between 1 and 2147483647"}
{"key":"EMBEDDINGS_TIMEOUT_MS","value":"3000000000","accepted":false,"name":"ConfigValidationError","message":"EMBEDDINGS_TIMEOUT_MS must be an integer between 1 and 2147483647"}
{"case":"max timeout inference","elapsedMs":1,"ok":true}
```

Controles: `env.spec.ts` (“caps LLM_TIMEOUT_MS and EMBEDDINGS_TIMEOUT_MS at the 32-bit timer maximum”); verdes.

### F11 — Vector de norma cero → 502: PARCIAL (variantes en N1)

La salida de `f11-vector-variants.ts` (arriba, N1) confirma `0`, `-0`, NaN, Infinity, dimensión 383 y tipo string rechazados con `ProviderError("invalid_vector")` y 502 `PROVIDER_ERROR` en Generación/Admin, sin LLM ni filas; controles `local-embeddings.spec.ts`, `generation.db.spec.ts` y `admin-ingest.db.spec.ts` verdes para cero exacto. **No se confirma cierre completo** del contrato “respuesta inválida del proveedor → 502” por las variantes overflow/underflow/sparse de N1.

## Dropped

- **Adversario 1 — 0 hallazgos presentados descartados (2/2 verificados y conservados: N1, N2).** Candidatos propios que no reportó: bypass de auth/paths codificados, 26 variantes de Content-Type, fugas en 500, orden de guards, charset latin1/deflate válido en body no JSON, ZWJ/graphemes en chunker, ZWJ/combining/surrogates en citas, shrink/empty HNSW, timeout 30 s con 4×2000, timeout/rechazo del loader y distancias NaN como hallazgo separado (se incluyó en N1).
- **Adversario 2 — 0 hallazgos presentados descartados (3/3 verificados y fusionados en N1–N3).** Candidatos propios que no reportó: 12 surrogates sueltos (no alcanzables en DB), bypass de paths/auth, Content-Type duplicado/chunked, charset utf-32, artefacto de supertest con gzip, vector `1e20`, graphemes en chunker, rechazo tardío del loader, SQLi, inyección/fugas, OpenRouter. Examinó el rate limit de token inválido y lo descartó como documentado; el lead lo conserva como N4 porque contradice ticket-08/arquitectura.
- **Adversario 3 — 0 hallazgos presentados descartados (3/3 verificados y conservados: N1, N3, N4).** Candidatos propios que no reportó: FakeLlm con chunks cortos (comportamiento intencional), empates HNSW, paths alternativos, ZWJ/combining en chunker/citas, surrogates sueltos, fuzz de Content-Type (solo apareció el caso NBSP), charset no soportado en no-JSON, TOP_K extremo, límite exacto de body, loader, SQLi y fugas de logs.
- **Adversario 4 — 1 hallazgo presentado descartado (de 4 presentados: N1, N2 y N5 conservados/fusionados; 1 descartado).**
  - **Descartado — timeout `P2028` en 4 `replaceSource` concurrentes de 5461 chunks:** el adversario 4 lo reprodujo bajo saturación simultánea del host (`totalMs 33655`, un `P2028` por timeout de transacción de 30 s), pero el lead no lo reprodujo: misma corrida en `interrogate_r2_lead` dio `4/4 fulfilled` en `17256 ms`; con `taskset -c 0` `4/4 fulfilled` en `10153 ms`; y con un repro propio de 4×5461 chunks y contenido de 500/2000 caracteres, `4/4 fulfilled` en `10141 ms` y `9882 ms`. El timeout de Prisma incluye la espera del lock consultivo (riesgo real en hardware muy lento como Render Free 0.1 CPU), pero al no ser reproducible en solitario no se conserva como hallazgo verificado de esta ronda; queda como candidato a vigilar si se prueba en 0.1 CPU.
  - Candidatos propios que no reportó: exactitud de HNSW contra seqscan (`k=5/50/200/1000/2001`), variantes de Content-Type comunes (no probó NBSP por HTTP crudo), auth/paths/headers, rate limit (vio 401 sin consumo y lo descartó como documentado), loader, surrogate suelto, TOP_K máximo, OpenRouter, SQLi e inyección/fugas.

### Superficies atacadas sin hallazgo verificado

- Inyección SQL en recuperación/ingesta: `$queryRaw`/`$executeRaw` parametrizados, `hashtextextended($source)`, `set_config` con parámetros, vector serializado y `TOP_K` validado; tests adversariales DB en verde.
- Citas fabricadas/cruzadas/no-substring/case mismatch y `chunkId` no recuperado: rechazadas por `verifyCitations`; el único borde de longitud es code points (F9 cerrado); surrogates sueltos unitarios no alcanzables contra chunks reales.
- Inyección de prompt/fugas de briefs, prompts, claves o contenido en respuestas, errores o logs: tests y probes sin hallazgo; respuestas de error de los nuevos caminos (400/401/413/429/500/502) son estáticas sin stack ni secretos.
- Bypass del feature gate/auth por paths (mayúsculas, trailing slash, query, encoded, dot segments, backslash, absolute-form, método crudo, long-s, `%00`, `;`): sin bypass; flag apagada 404 antes de auth/parser/proveedor.
- Auth Bearer: formato, whitespace, minúsculas, token vacío/ausente/incorrecto → 401; comparación SHA-256 + `timingSafeEqual`; sin bypass de autenticación (N4 es el rate limit, no auth).
- `Content-Type` duplicado, chunked, gzip/deflate inválido o válido, gzip inflado, charset/encoding no soportados: controles 4xx/413 o llegada al controller por límite, sin 500 ni fuga; solo el NBSP de N3 evade el límite.
- `429`/`5xx`/timeout de OpenRouter: código sin cambios en `d3eda99`; tests unitarios de `openrouter-llm.spec.ts` verdes en baseline; sin red real.
- Modelo local lazy: `/health` y `/api/status` no cargan el modelo; hashes/revisión fijados; sin descarga en runtime/CI; F5 cerrado y sin doble carga en concurrencia/throw/rechazo tardío.
- Persistencia de Briefs/resultados y esquema: solo existe `DocumentChunk`; Generación no escribe en DB ni archivos; sin hallazgo.
- `LLM_MODEL` y flags: override testeado como contrato del repo; flags apagadas por defecto y admin prohibido en producción; sin hallazgo.

## Nota de gate

Con los hallazgos probados abiertos de esta ronda (N1–N5, con regresiones directas de F6 y F7 y cierres parciales de F6/F11), el ítem de G2 “[`@pstack-interrogate` post-merge sin hallazgos probados abiertos]” sigue **NO cumplido**. No se aplicaron fixes en este chat; cada hallazgo tiene repro/control faltante documentado para corregirlo en un chat nuevo y repetir el interrogate sobre `nucleo-rag-start..HEAD`.
