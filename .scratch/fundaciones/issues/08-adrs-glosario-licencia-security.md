# 08: ADRs restantes, glosario, licencia y borrador de seguridad

**What to build:** Se completan las decisiones y documentos base de la slice: ADR-0001 (monorepo npm workspaces, stack web/API, PostgreSQL + pgvector, CI y tooling), ADR-0002 (demo key + BYOK con dos caminos, clave del visitante solo en memoria/header, kill switch y flags), ADR-0004 (deploy gratis con Vercel Hobby, Render Free `api-prod`/`api-staging` y Neon Free, cold start aceptado, rollback) y ADR-0005 (repo público `brief-a-tickets`, licencia MIT, tracker local, docs en español, código e identificadores en inglés). Se crea el `GLOSSARY.md` inicial con Brief, Generación, Ticket técnico, Fuente citada, Chunk, Corpus, Demo, BYOK, Kill switch, Tope diario, Evaluación, Set dev, Hold-out sellado, Proveedor falso, Camino demo y Camino BYOK. Se agrega `LICENSE` MIT y `SECURITY.md` borrador con reporte privado de vulnerabilidades por GitHub, alcance y prohibición de incluir secretos en reportes.

**Blocked by:** 05 — CI hermético y Dependabot; 06 — Blueprint de deploy gratuito y preparación del smoke.

**Status:** ready-for-agent

- [ ] ADR-0001, ADR-0002, ADR-0004 y ADR-0005 están escritos y son coherentes con la spec, la arquitectura y el código/blueprint implementados.
- [ ] `GLOSSARY.md` contiene todos los términos iniciales requeridos y su vocabulario se usa de forma consistente.
- [ ] `LICENSE` MIT y `SECURITY.md` borrador presentes, sin secretos ni datos personales innecesarios.
- [ ] Guardrail/evidencia: revisión del dueño en el PR; consistencia con ADRs/spec/arquitectura; `npm run lint` y `npm test` sin regresiones; archivos commiteados y enlazados en el tablero.
