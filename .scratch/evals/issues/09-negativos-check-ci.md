# 09: Casos negativos de `evals:check` y paso en el job `checks` de CI

**What to build:** El runner hermético incorpora y ejecuta explícitamente casos negativos que deben fallar con exit code distinto de cero: manifiesto ausente, conteo inválido, hash inválido, esquema final inválido, cita estructuralmente inválida, corrección de citas por debajo de 85 % e inyección con esquema inválido o con fuga. Cada caso negativo se registra en `CheckReport.negativeChecks` con su ID y resultado rechazado, y el golden JSON/Markdown se actualiza para incluir esa sección; si un negativo pasara, el chequeo falla. Se agrega el paso `npm run evals:check` al job `checks` de CI después de `npm run build`, sin cambiar los checks requeridos, sin secretos, sin red y sin aserciones temporales. No se usa evidencia local de duración menor a 30 s: el requisito de <30 s se mide sobre el tiempo real del paso `npm run evals:check` dentro del job `checks` en CI (no sobre el job `checks` completo) cuando el PR exista, y ese dato queda pendiente para la evidencia de gate.

**Blocked by:** 08 — Runner hermético `evals:check` con fixtures, reloj falso y golden.

Status: done

- [x] Los casos negativos de manifiesto, esquema, cita estructural, umbral de citas, inyección inválida y fuga se ejecutan y hacen fallar el chequeo con exit code distinto de cero cuando corresponde.
- [x] `CheckReport.negativeChecks` contiene los IDs y resultados rechazados, el golden JSON/Markdown está actualizado y la comparación byte a byte sigue verde en el camino feliz.
- [x] El job `checks` de CI ejecuta `npm run evals:check` después de `npm run build`, sin cambiar la lista de checks requeridos, sin secretos y sin red; el test estático o de configuración verifica el paso.
- [x] No hay aserción de tiempo ni evidencia local de <30 s; el tiempo de CI queda explícitamente pendiente para el gate.
- [x] Guardrail/evidencia: `npm test`, `npm run evals:check`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde; evidencia del paso de CI en el diff/YAML y del tiempo del paso `npm run evals:check` dentro del job `checks` pendiente de la corrida del PR.

**Evidencia de done:** Salida real de `npm test`, `npm run evals:check` y checks canónicos en `verification/evidence/evals/ticket-09-checks.txt`; revisión de negativos, golden y CI en `verification/evidence/evals/ticket-09-review.md`, con el tiempo del paso `npm run evals:check` dentro del job `checks` de CI marcado como pendiente de PR/merge (no se mide el job `checks` completo).

**Nota de cierre (2026-12-31):** implementado y verificado en `slice/evals`; 8 negativos reales (`final_schema_invalid`, `structural_citation_invalid`, `labelled_citations_below_85`, `injection_schema_invalid`, `injection_leak`, `manifest_missing`, `manifest_wrong_count`, `manifest_wrong_hash`) rechazados y registrados en `negativeChecks`; golden actualizado y comparado byte a byte; `evals:check` agregado al job `checks` después de `build` con test estático. evals 29 archivos / 249 tests. Tiempo del paso `npm run evals:check` dentro del job `checks` <30 s (no del job completo): **pendiente de la corrida real del PR**; sin aserción ni evidencia local de duración.
