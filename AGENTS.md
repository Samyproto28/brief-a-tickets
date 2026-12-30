# brief-a-tickets — guía para agentes

- El runbook operativo es `WORKFLOW.md` (raíz del repo): proceso, controles, flags, gates y prompts. Leelo antes de trabajar.
- El alcance es `docs/prd.md` (copia del PRD original; la crea el Paso 0). El tablero es `.scratch/SPRINT.md`.
- El vocabulario vive en `GLOSSARY.md`, las decisiones técnicas en `docs/adr/` y la barra de calidad en `CONSTRAINTS.md` (se crean en la slice `fundaciones`).
- Si el PRD y `WORKFLOW.md` se contradicen en alcance, manda el PRD y se reporta. Si un resumen de chat contradice a los archivos, mandan los archivos.
- No implementes código de producto hasta que el Paso 0 y la slice `fundaciones` estén planificados y aprobados según `WORKFLOW.md`.
- **Secretos y checkout principal:** nunca borres, muevas ni sobrescribas `.env*` (`.env`, `.env.staging`, `.env.production`); son locales, ignorados por git y se restauran solo con wizard. No corras `git clean -fdx` ni `git clean -fdX` en el checkout principal; si necesitás limpiar, usá un worktree descartable y preservá `.env*`.
- **pstack poteto-mode:** en cada ticket seguí el playbook `Feature` completo. El chat principal es el lead (traza, arquitectura, throughput checkpoint, revisión y verificación) y no escribe código de producto; delega toda la escritura en un subagente `pstack:poteto-agent` (o `general` si no está disponible) con alcance acotado, y revisa su salida antes de marcar `Status: done`.
- **Fixes de `@pstack-interrogate`:** si un hallazgo probado toca parsing/headers/charset/framing/encoding o vectores/validación numérica, cerrá toda la clase de equivalencia con una matriz de cierre y repros antes de re-interrogar, y centralizá la validación en un único módulo/borde. Guardá las salidas reales en la evidencia.
- **Evidencia de gate:** actualizá la checklist del gate y `.scratch/SPRINT.md` en la misma sesión en que capturás la evidencia final; no dejes estados "pendiente", PRs en draft ni conteos viejos cuando la evidencia ya existe.

## Agent skills

### Issue tracker

Issues live as local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default triage roles used as-is (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
