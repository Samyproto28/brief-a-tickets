# 12: Workflow manual `evals-real.yml` y verificación estática

**What to build:** Se agrega el workflow manual de evaluaciones reales exclusivamente con `workflow_dispatch`, sin triggers de PR ni push, con los inputs exactos `set`, `model`, `chunk_size`, `top_k` y `max_budget_usd` y defaults compatibles con el comando manual documentado. El job usa `environment: evals`, permisos mínimos de solo lectura, checkout con `persist-credentials: false`, `npm ci`, build, fetch explícito del modelo local, deploy de migraciones apuntando únicamente a `secrets.EVAL_DATABASE_URL` como `DATABASE_URL` y `DIRECT_URL`, ejecución de `npm run evals:real` con los inputs pasados por variables de entorno al paso y no interpolados crudos en el script, y subida de `evals/reports/` como artefacto con `if: always()`. Referencia únicamente los secretos `OPENROUTER_API_KEY_EVALS` y `EVAL_DATABASE_URL`, y variables no secretas de precios del environment; configura concurrencia única sin cancelar la ejecución en curso y `timeout-minutes: 20`. Con `set=holdout` el preflight falla cerrado si el archivo sellado no está presente; no se agregan secretos ni archivos del Hold-out al repo. Se implementa el test hermético estático que verifica todas esas propiedades del workflow.

**Blocked by:** 11 — Integración real de datos y cableado por defecto de `evals:real`.

Status: ready-for-agent

- [ ] El workflow solo tiene `workflow_dispatch`; inputs exactos; `environment: evals`; únicos secretos `OPENROUTER_API_KEY_EVALS` y `EVAL_DATABASE_URL`; variables de precios no secretas; concurrencia única con `cancel-in-progress: false`; `timeout-minutes: 20`; `permissions` mínimos; sin flags de producto.
- [ ] El checkout usa `persist-credentials: false`; `db:deploy` usa solo `secrets.EVAL_DATABASE_URL` como `DATABASE_URL` y `DIRECT_URL`; los inputs se pasan por variables de entorno al paso, no interpolados en el script; el artefacto `evals/reports/` se sube con `if: always()` y `if-no-files-found: ignore`.
- [ ] El test estático hermético verifica trigger único, inputs, environment, referencias de secretos, ausencia de PR/push y flags de producto, `db:deploy` con la única URL de evaluación, paso de inputs por entorno, `persist-credentials: false`, `if: always()` del upload, concurrencia, timeout y comando `npm run evals:real`.
- [ ] No se agregan secretos extra ni archivos del Hold-out real al repo; el workflow no se dispara automáticamente.
- [ ] Guardrail/evidencia: `npm test` con el test estático del workflow, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salida real de `npm test` y checks canónicos en `verification/evidence/evals/ticket-12-checks.txt`; revisión del YAML y del test estático en `verification/evidence/evals/ticket-12-review.md`.
