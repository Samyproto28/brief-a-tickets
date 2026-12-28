# 01: Baseline del monorepo y portada mínima web

**What to build:** Un contribuyente puede instalar el monorepo con npm workspaces y un lockfile único, correr los checks base y obtener una portada mínima en Next.js + React + Tailwind. El baseline incluye TypeScript estricto, ESLint 9 en flat config + Prettier, Vitest, límites de import con dependency-cruiser y detección de código muerto con knip. La portada es semántica y accesible, sin lógica de negocio, llamadas a proveedores ni registro de datos sensibles. Quedan definidos los scripts raíz canónicos de este tramo (`typecheck`, `lint`, `boundaries`, `deadcode`, `test`, `build`, `dev`) y la base de Node 24.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Los workspaces base, la configuración estricta y las herramientas de calidad quedan operativos; `npm run dev` levanta la portada.
- [x] Guardrail/test: `npm test` queda verde al cerrar este ticket de forma aislada, con un test mínimo propio de la portada o configuración de Vitest equivalente, sin depender de la API ni de contratos (02/03/04 no son necesarios).
- [x] `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode`, `npm test` y `npm run build` pasan en verde sin hallazgos.
- [x] La portada compila y renderiza contenido semántico mínimo; no implementa la demo ni registra datos sensibles.
- [x] Evidencia de done: salida real de los seis comandos verdes y build de la portada.

## Comments

Cierre del ticket 01: monorepo npm workspaces con `apps/web` (Next.js 16, React 19, Tailwind CSS 4), `tsconfig.base.json` estricto compartido, ESLint 9 flat config + Prettier en `npm run lint`, Vitest, dependency-cruiser y knip. Portada estática y semántica en `apps/web/src/app/page.tsx`, cubierta por `page.test.tsx` sin red, API ni contratos. Scripts raíz listos para extender en el ticket 02.

Evidencia ejecutada tras `npm ci` (Node v24.24.0, npm 11.21.3):

- `npm run typecheck` → exit 0 (`next typegen` + `tsc --noEmit`).
- `npm run lint` → exit 0 (`eslint .` + `prettier --check .`: "All matched files use Prettier code style!").
- `npm run boundaries` → exit 0 ("no dependency violations found (8 modules, 3 dependencies cruised)").
- `npm run deadcode` → exit 0 (sin hallazgos).
- `npm test` → exit 0 ("Test Files 1 passed (1)", "Tests 2 passed (2)").
- `npm run build` → exit 0 (build estático de Next; ruta `/` prerenderizada).
- Smoke `npm run dev` → `GET /` HTTP 200 con `<html lang="es">`, `h1` y "Estado del proyecto"; servidor detenido.

Notas de alcance: `.prettierignore` excluye documentación de planificación y skills preexistentes sin formatear (`.agents/`, `.opencode/`, `.scratch/`, `WORKFLOW.md`, `docs/prd.md`, `opencode.json`) para evitar churn masivo; el resto del repo se verifica. `deadcode` fija `KNIP_DISABLE_RAW_TRANSFER=1` por el límite de `ArrayBuffer` de Node 24 en este entorno. `next-env.d.ts` se ignora y lo generan `next typegen`, `next build` y `next dev`.
