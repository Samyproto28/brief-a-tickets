# 11: Integración real de datos y cableado por defecto de `evals:real`

**What to build:** Se cablean los defaults del runner real con la superficie pública de evaluación: repositorio de evaluación sobre `EVAL_DATABASE_URL` con cierre, verificación del artefacto local y creación del provider de embeddings locales con el modelo fijado en manifiesto, adapter OpenRouter envuelto por la guarda de presupuesto con timeout y límites de generación, ingesta del corpus de evaluación con el chunker y el overlap derivado del `--chunk-size` efectivo y re-embedding local, retrieval con el `--top-k` pedido, y script raíz `evals:real`. Se agrega la configuración de test de base del workspace y este ticket es el único dueño de incorporar el test de base de evaluación al script `test:db` raíz. El test de integración con PostgreSQL/pgvector usa embeddings y proveedor falsos: verifica que dos tamaños de chunk distintos reemplazan chunks y re-embeben, que la recuperación respeta `topK` y que el runner real aplica los parámetros efectivos; verifica también que un artefacto local ausente o corrupto falla cerrado en preflight sin descarga ni gasto. No se usan proveedores reales, red ni claves en tests.

**Blocked by:** 10 — Runner real `evals:real`: CLI, entorno exclusivo, preflight y orquestación con dependencias inyectadas.

Status: ready-for-agent

- [ ] El runner real cablea por defecto repositorio de evaluación con `EVAL_DATABASE_URL`, embeddings locales verificados contra el manifiesto y OpenRouter envuelto por la guarda de presupuesto; el script raíz `evals:real` existe y usa esos defaults.
- [ ] La ingesta re-embebe el corpus con el chunk y overlap derivados del flag efectivo y el retrieval usa el `topK` pedido; un artefacto local faltante/corrupto falla cerrado antes de DB/proveedor.
- [ ] El test de integración PostgreSQL/pgvector con proveedores/embeddings falsos cubre dos tamaños de chunk, reemplazo/re-embedding, top-k y propagación de parámetros; el script `test:db` raíz es el único punto que suma el test de base de evaluación.
- [ ] Los tests no usan red, claves reales ni proveedores reales y el cierre del repositorio se verifica aun ante error.
- [ ] Guardrail/evidencia: `npm run db:deploy && npm run test:db`, `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salida real de `npm run db:deploy && npm run test:db`, `npm test` y checks canónicos en `verification/evidence/evals/ticket-11-checks.txt`; revisión del cableado, reingesta y propagación de parámetros en `verification/evidence/evals/ticket-11-review.md`.
