# Retrospectiva de cierre — slice `fundaciones` (28-dic-2026)

## Desempeño de la slice

- **Objetivo:** G1 aprobado por el dueño y `fundaciones` cerrada; alcanzado sin recortes de alcance.
- **Comprometido / completado:** 1 slice, 10 de 10 tickets, D1–D2. PR #1 (slice), #3 y #4 (evidencia de deploy), #5 (cierre de tablero); `checks`, `db-tests`, `secret-scan` y `dependency-review` en verde; deploy de humo en staging y producción con flags apagadas.
- **Bloqueadores resueltos:** `.env` local restaurado con el wizard y permisos 600; llamadas salientes de Prisma CLI y npm update-notifier bloqueadas con `scripts/prisma.mjs`, `.npmrc` y test de regresión (`536c5cd`); 4 advisories high de `@prisma/config` resueltos con overrides y `npm audit` en 0 (`94c5ee3`); Vercel Deployment Protection desactivada en staging y evidencia refrescada en PR #4; `test:db` validado contra PostgreSQL local con pgvector y Neon staging.

## Temas clave

1. **Separar planificación, build, revisión y verificación en chats nuevos funcionó.** `@to-spec`, `@pstack-architect`, `@to-tickets`, `@implement-spec` y `@code-review` mantuvieron el alcance acotado; `@pstack-interrogate` encontró llamadas salientes y problemas de dependencias antes del merge.
2. **El entorno local concentró los incidentes.** Borrado accidental de `.env`, script del wizard sin trackear, SSO de Vercel en staging, falta de acceso a logs de Render y ausencia de Docker generaron la mayor parte de la fricción y de las idas y vueltas manuales.
3. **El mantenimiento de dependencias necesita límites explícitos.** Dependabot agrupó majors incompatibles en PR #2; los checks lo frenaron, pero la configuración sigue repitiendo el patrón. Los audits y el comportamiento offline de Prisma ya tienen control y test.
4. **Los prompts y guías pueden agregar alcance o confusión.** Pedir el log JSON de Render como extra que G1 no exigía, y la confusión inicial entre `@pstack-arena` y `@pstack-interrogate`, se resuelven con ajustes chicos de documentación.

## Continuar / Parar / Empezar

- **Continuar:** chats nuevos por etapa; CI hermética y repetible; `dependency-review` y branch protection desde el primer merge; evidencia saneada en archivos versionados; tablero `.scratch/SPRINT.md` como fuente de verdad; smoke con flags apagadas en los dos ambientes.
- **Parar:** correr limpiezas destructivas en el checkout principal; agrupar majors de Dependabot; pedir evidencia extra que no está en la checklist del gate; abrir PRs de evidencia parciales si el smoke se puede completar primero.
- **Empezar:** aplicar el guardrail de `.env*` en `AGENTS.md`; restringir Dependabot a minor/patch; verificar Deployment Protection de Vercel e ingreso a logs de Render en la guía de W2/smoke; definir convención para scripts de wizard y evidencia cruda.

## Candidatos de cambio de entorno por severidad

| Orden | Candidato | Estado | Detalle |
|---|---|---|---|
| 1 | **B — Guardrail de `.env*` y limpieza** | **Aplicado en este cierre** | Regla agregada a `AGENTS.md`: no borrar/mover/sobrescribir `.env*` ni correr `git clean -fdx`/`-fdX` en el checkout principal. Protege contra la pérdida de secretos locales que ya ocurrió una vez. |
| 2 | **A — Dependabot solo minor/patch** | Pendiente, prioridad alta | `.github/dependabot.yml` sigue agrupando `patterns: ["*"]`; el PR #2 mezcló majors incompatibles. Chore definido en `chore/dependabot-minor-patch`: grupos minor/patch e `ignore` `version-update:semver-major` con wildcard `*` para npm y github-actions. |
| 3 | **C — Chequeo de Deployment Protection en Vercel** | Parcialmente resuelto | La protección se desactivó y PR #4 reemplazó la evidencia con 200 directo; falta agregar el chequeo explícito al wizard/guía de W2 y al smoke para que staging no vuelva a quedar detrás de SSO. |
| 4 | **E — Logs de Render y alcance del prompt** | Parcialmente resuelto | La evidencia se obtuvo copiando una línea manualmente; no hay Render CLI ni `RENDER_API_KEY`. Falta documentar la lectura manual como opcional o acordar credencial de solo lectura, y aclarar que el log JSON no es requisito de G1. |
| 5 | **D — Scripts de `@wizard` sin trackear** | Pendiente | `scripts/w2-deploy-wizard.sh` quedó sin trackear y ensucia `git status`; se excluyó de todos los commits. Definir convención (por ejemplo `.scratch/wizards/` ignorado, `.git/info/exclude` o borrarlo al terminar). |
| 6 | **H — Entorno local sin Docker** | Pendiente de documentar | `docker-compose.yml` no se pudo ejecutar localmente; `test:db` se validó con PostgreSQL 18.7 + pgvector 0.8.1 temporal y después contra Neon staging (2/2 tests, migración aplicada). Registrar que el smoke de DB requiere Neon staging o un Postgres con pgvector. |
| 7 | **F — JSON crudo y Prettier** | Resuelto para este archivo, convención pendiente | `health-staging-log.json` está en `.prettierignore` para conservar la línea exacta; falta documentar que los JSON crudos de logs van al directorio de evidencia excluido del formateador. |
| 8 | **G — `@pstack-arena` vs `@pstack-interrogate`** | Resuelto en la sesión, guía pendiente | Se usó `@pstack-interrogate` para revisar el diff existente, que fue lo correcto; aclarar en la guía que `@pstack-arena` es solo para bake-off de implementaciones alternativas. |

## Ya resueltos (sin acción pendiente de código)

- Llamadas salientes de Prisma CLI y npm update-notifier: `scripts/prisma.mjs`, `.npmrc` y test de regresión con red interceptada (`536c5cd`).
- 4 vulnerabilidades high de `@prisma/config` (`deepmerge-ts` y `effect`): overrides en `package.json`, `npm audit` en 0 (`94c5ee3`).
- PR #2 de Dependabot con majors incompatibles: cerrado y rama eliminada; el arreglo de configuración queda como candidato A.
- Vercel Deployment Protection en staging: desactivada por el dueño; PR #4 con web de staging 200 sin redirección y log JSON de `/health`.
- `.env` local: restaurado con permisos 600; prevención aplicada con el candidato B en este cierre.
- `test:db`: validado en local con pgvector y en Neon staging; migración `20261228000000_enable_pgvector` aplicada.
- `health-staging-log.json`: excluido de Prettier en `.prettierignore`; la convención general queda como candidato F.

## Acciones prioritarias

| Prioridad | Acción | Responsable | Fecha | Métrica de éxito |
|---|---|---|---|---|
| 1 | Aplicar el guardrail de `.env*` en `AGENTS.md` (candidato B) | Agente | 28-dic-2026 | Regla presente en `AGENTS.md`; `.env`, `.env.staging` y `.env.production` siguen presentes con permisos 600 en las próximas sesiones y ningún `git clean` destructivo los toca. |
| 2 | Abrir `chore/dependabot-minor-patch` para restringir `.github/dependabot.yml` a grupos minor/patch e ignorar majors (candidato A) | Agente | Antes del próximo ciclo semanal de Dependabot (29-dic-2026) | Próximo PR de Dependabot solo agrupa minor/patch y no repite el patrón del PR #2. |
| 3 | Actualizar la guía de W2/smoke con el chequeo de Deployment Protection de Vercel y aclarar que el log JSON de Render es opcional (candidatos C y E) | Agente / dueño | Antes del próximo smoke de deploy | El smoke de staging carga sin SSO y cierra en un solo PR sin exigir logs fuera de la checklist del gate. |

## Carry-over de la retro anterior

- Sin retro anterior; esta es la primera retrospectiva del proyecto.
