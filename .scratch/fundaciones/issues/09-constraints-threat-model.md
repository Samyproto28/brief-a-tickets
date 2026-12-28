# 09: CONSTRAINTS.md y threat model v1

**What to build:** Se crea `CONSTRAINTS.md` con el piso de calidad y umbrales numéricos: 0 errores de tipos, 0 errores de lint/formato, 0 violaciones de límites de import, 0 hallazgos de código muerto, 0 tests herméticos fallidos, 0 tests de DB fallidos, 0 fallos de build y 0 secretos detectados; umbrales de producto pre-registrados de `WORKFLOW.md §11.3` (validez de esquema 100 %, validez estructural de citas 100 %, corrección de citas ≥85 %, inyección de prompt 100 %), cada uno con su comando `Checked by` y las reglas de juicio de §11.7, marcando los controles de evals como pendientes hasta la slice `evals`. Se crea el threat model v1 de la slice con owner, activos, fronteras de confianza, amenazas STRIDE, controles actuales de fundaciones, controles diferidos a slices posteriores y riesgos residuales aceptados, sin declarar implementados controles futuros.

**Blocked by:** 07 — ADR-0003 y coherencia de WORKFLOW.md con embeddings de costo cero; 08 — ADRs restantes, glosario, licencia y borrador de seguridad.

**Status:** ready-for-agent

- [ ] `CONSTRAINTS.md` contiene el piso numérico completo con comandos `Checked by`, los umbrales de producto pre-registrados y las reglas de juicio de §11.7, distinguiendo lo exigible hoy de lo pendiente de `evals`.
- [ ] El threat model v1 cubre activos, fronteras, STRIDE, controles actuales vs diferidos y riesgos residuales, y no afirma que existan controles aún no implementados.
- [ ] Guardrail/evidencia: revisión del dueño en el PR; consistencia con ADRs, spec, arquitectura y comandos reales; `npm run lint`/formato sin regresiones; archivos commiteados y enlazados en el tablero.
