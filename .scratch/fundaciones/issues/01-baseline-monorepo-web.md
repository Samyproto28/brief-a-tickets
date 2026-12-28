# 01: Baseline del monorepo y portada mínima web

**What to build:** Un contribuyente puede instalar el monorepo con npm workspaces y un lockfile único, correr los checks base y obtener una portada mínima en Next.js + React + Tailwind. El baseline incluye TypeScript estricto, ESLint 9 en flat config + Prettier, Vitest, límites de import con dependency-cruiser y detección de código muerto con knip. La portada es semántica y accesible, sin lógica de negocio, llamadas a proveedores ni registro de datos sensibles. Quedan definidos los scripts raíz canónicos de este tramo (`typecheck`, `lint`, `boundaries`, `deadcode`, `test`, `build`, `dev`) y la base de Node 24.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Los workspaces base, la configuración estricta y las herramientas de calidad quedan operativos; `npm run dev` levanta la portada.
- [ ] Guardrail/test: `npm test` queda verde al cerrar este ticket de forma aislada, con un test mínimo propio de la portada o configuración de Vitest equivalente, sin depender de la API ni de contratos (02/03/04 no son necesarios).
- [ ] `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode`, `npm test` y `npm run build` pasan en verde sin hallazgos.
- [ ] La portada compila y renderiza contenido semántico mínimo; no implementa la demo ni registra datos sensibles.
- [ ] Evidencia de done: salida real de los seis comandos verdes y build de la portada.
