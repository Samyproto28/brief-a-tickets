# Seguimiento post-merge de `@code-review` de `nucleo-rag`

Fecha: 2026-12-30
Rama: `fix/nucleo-rag-review-followups`
Base: `main` en `6aad105`. PR #10 squash-mergeado en `main`; `staging` sincronizada en `6aad105`.
Alcance: seguimiento post-merge de los hallazgos de `@code-review` para `nucleo-rag`.

## Goal

Corregir los hallazgos serios del `@code-review` post-merge y dejar registrada la deuda aceptada. El seguimiento no cambia contratos, dimensión `vector(384)`, umbrales ni flags, y no cierra G2.

## Estado

- La rama tiene cuatro commits sobre `6aad105`: `dde2553`, `a1cabbf`, `246ea02` y `b6bf32e`.
- Tickets 01 a 14 con `Status: done`. G2 sigue **NO alcanzado**; los pendientes post-merge están en el punto 4.
- W2 se ejecutó según la evidencia G1. Las cuatro flags siguen en `false` y no hay evals de calidad, que quedan para `evals` y G3.
- Las salidas reales y los exit codes de los comandos de este seguimiento están en [code-review-followups-checks.txt](code-review-followups-checks.txt), creado por el lead después de las corridas reales. Este archivo no reproduce salidas ni exit codes de comandos.

## Hallazgos serios resueltos

### 1. `MAX_TICKETS` no llegaba al prompt ni al proveedor fake

Commit `dde2553`. `AppConfig` `generation.maxTickets` llega ahora a `buildGenerationPrompt` en el prompt de sistema y en el mensaje de reparación, y a `FakeLlmProvider` mediante `createLlmProvider`. El default 8 y el máximo 8 de `TicketSet` no cambian. La regresión queda cubierta en `prompt.spec.ts`, `fake-llm.spec.ts`, `create-llm-provider.spec.ts` y en la prueba de DB `generation.db.spec.ts` con `MAX_TICKETS=3` y `TOP_K=5`. La prueba de DB se escribió primero y falló con 502; con el arreglo pasó con 200 y tres tickets.

### 2. `ADMIN_INGEST_TOKEN` aceptaba espacios internos

Commit `a1cabbf`. La configuración rechaza espacios internos al arrancar con un error estático que no incluye el valor. Mantiene el `trim` de los bordes y sigue tratando vacío o solo espacios como ausente. Las pruebas están en `env.spec.ts`.

### 3. Código muerto y barriles internos

Commit `246ea02`. `knip.json` ya no lista los barriles internos de `apps/api` como entradas; solo quedan el CLI y los specs. Los exports y tipos sin uso se quitaron de los barriles o pasaron a internos, sin cambios de comportamiento. `npm run deadcode` real sale 0 sin nuevos ignores.

### 4. Documentación reconciliada con el estado post-merge

Commit `b6bf32e`. [README](../../../README.md), [ADR-0003](../../../docs/adr/0003-openrouter-ia-y-secretos.md), [threat model](../../../docs/security/threat-model.md), [SECURITY](../../../SECURITY.md), [CONSTRAINTS](../../../CONSTRAINTS.md) y [WORKFLOW](../../../WORKFLOW.md) reflejan el estado post-merge: tickets 01 a 14 listos, PR #10 squash-mergeado en `6aad105`, `staging` sincronizada en `6aad105`, W2 ejecutado según la evidencia G1, flags en `false` y sin evals de calidad. G2 queda **NO alcanzado**; siguen pendientes `@pstack-interrogate` post-merge con `interrogate.md`, el smoke de staging con `api-smoke.json`, la verificación de producción con `GET /api/status` y flags en `false` más `POST /api/admin/ingest` 404, la actualización del tablero, `@retro` y `/new`. WORKFLOW G6 cambia la dimensión de `1536` a `384`, y las referencias contradictorias de embeddings en secciones diferidas quedan alineadas con el modelo local fijado en el manifiesto, costo cero y dimensión 384. No cambian umbrales, contratos, dimensión ni flags.

### 5. Excepción de gitleaks aprobada por el dueño

El dueño del repositorio aprobó la excepción estrecha existente de `.gitleaksignore` y `.gitleaks.toml` para el falso positivo histórico sobre el centinela sintético `sk-or-v1-SENTINEL_KEY_9f3a` en `apps/api/test/unit/openrouter-llm.spec.ts`. El centinela ya fue reemplazado por `test-sentinel-key`, no hubo fuga real ni secreto real, y la excepción no debilita gitleaks más allá de ese caso. Este seguimiento no cambia `.gitleaksignore` ni `.gitleaks.toml`. La aprobación está registrada en [`.scratch/SPRINT.md`](../../../.scratch/SPRINT.md) y en la evidencia del PR.

## Deuda aceptada

Estos puntos quedan como residuales aceptados para slices posteriores o `evals`. Este seguimiento no cambia código por ellos.

- Los olores de mantenibilidad quedan aceptados: helpers duplicados, ruta de esquema duplicada en `generation.service.ts`, embeddings como `number[]` crudo, data clump `{ brief, chunks, repair? }`, múltiples responsabilidades en `generation.service.ts` y documentación duplicada. No son fallos de comportamiento; se difieren a una refactorización posterior.
- El benchmark no atestigua por sí solo arquitectura, pooling ni hashes. El loader verifica los hashes antes de emitir el JSON y el manifiesto fijado define el artefacto; el benchmark mide tiempo y RSS.
- El rate limit admin corre antes de la autenticación y no usa `trust proxy`. El endpoint está apagado por defecto y prohibido en producción; el rate limit previo acota tráfico no autenticado, y `trust proxy` más límites distribuidos quedan para `endurecimiento-demo`.
- El registro seguro de metadatos de generación se limita a la línea de request HTTP. La allowlist emite `http_request` con `requestId`, método, ruta sin query, estado y duración; no se agregan eventos de dominio en este seguimiento.
- La spec dice enteros positivos para `CHUNK_OVERLAP`, mientras la arquitectura y el código permiten `>= 0`; la reconciliación de la redacción queda diferida.
