# 10: Verificación integral y cierre de fundaciones

**What to build:** La slice queda cerrada localmente con evidencia real y lista para el gate G1. Se verifica la cobertura 1:1 de cada obligación de la spec contra los tickets implementados, se ejecutan todos los comandos canónicos aplicables, se confirma que el blueprint de Render, la plantilla de entorno y el CI quedan listos para que el dueño ejecute W2 después del merge, y se deja preparado el checklist de evidencia de gate: links de checks verdes en el PR, salida de `gh api` de branch protection, capturas de settings de seguridad, `curl` de `/health` y `/api/status` en staging y producción, log JSON de `/health` en staging y capturas de la portada web en ambos ambientes. No se hace deploy, no se configuran servicios, no se hace merge y no se corrige alcance fuera de la spec.

**Blocked by:** 01 — Baseline del monorepo y portada mínima web; 02 — Contratos públicos, configuración validada y estado público de la API; 03 — Logger JSON con allowlist y registro de requests; 04 — PostgreSQL con pgvector, Prisma perezoso y salud API/DB; 05 — CI hermético y Dependabot; 06 — Blueprint de deploy gratuito y preparación del smoke; 07 — ADR-0003 y coherencia de WORKFLOW.md con embeddings de costo cero; 08 — ADRs restantes, glosario, licencia y borrador de seguridad; 09 — CONSTRAINTS.md y threat model v1.

**Status:** ready-for-agent

- [ ] Cada obligación de la spec está cubierta por un ticket cerrado o por una evidencia de gate identificada; no hay alcance agregado fuera de la spec.
- [ ] Guardrail/evidencia: `npm ci`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode`, `npm test`, `npm run build` y `npm run db:deploy && npm run test:db` ejecutados con salida real en verde.
- [ ] El blueprint de Render, la plantilla de entorno y el workflow de CI quedan confirmados como listos para W2; el checklist de evidencia de staging/producción y settings queda preparado para el gate posterior al merge.
- [ ] El repo queda sin artefactos temporales ni secretos; la salida final incluye cobertura spec → tickets y qué quedó sin control (si algo).
