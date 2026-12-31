# Ticket 12 — revisión del workflow manual `evals-real.yml` y test estático

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `6154b37` (tickets 01–11 cerrados)
Estado del árbol: archivos nuevos sin commitear; el lead revisa, verifica y commitea.
Alcance: `.github/workflows/evals-real.yml`, test estático hermético `evals/test/tooling/evals-real-workflow.spec.ts` y evidencia. No se modificaron `ci.yml`, `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto, contratos, dependencias ni docs del ticket 13. No se ejecutó el workflow, ni `gh`, ni red externa; no se agregaron secretos, archivos del Hold-out ni manifiesto placeholder. No se corrió `evals:real`, `test:db` ni calibración (fuera de alcance de este ticket).

## Archivos creados/modificados

- `.github/workflows/evals-real.yml`: workflow manual nuevo.
- `evals/test/tooling/evals-real-workflow.spec.ts` (4 tests): parser YAML mínimo de línea/indentación con `node:fs` (sin dependencia YAML) y aserciones estáticas.
- `verification/evidence/evals/ticket-12-checks.txt`: salidas reales de test focalizado y checks canónicos.
- `verification/evidence/evals/ticket-12-review.md`: este documento.

## Diseño del workflow

- `name: Evals reales`; único trigger `workflow_dispatch` con los 5 inputs exactos de arquitectura: `set` (`choice`, opciones `[dev, holdout]`, default `dev`, requerido `false`), `model` (`string`, default `""`), `chunk_size` (`string`, default `""`), `top_k` (`string`, default `""`) y `max_budget_usd` (`string`, default `"1.00"`), todos requeridos `false` y con las descripciones en español de `.scratch/evals/architecture.md`.
- `permissions: contents: read`; `concurrency: { group: evals-real, cancel-in-progress: false }`; `env` superior solo con `NEXT_TELEMETRY_DISABLED: "1"` y `ONNXRUNTIME_NODE_INSTALL_CUDA: "skip"` (mismos valores seguros de build/instalación que `ci.yml`, sin flags de producto).
- Job único `evals-real`: `runs-on: ubuntu-latest`, `environment: evals`, `timeout-minutes: 20`.
- Pasos en orden (9 pasos tras la ronda de fixes de revisión independiente; `@code-review` no ejecutado): `actions/checkout@v7` con `persist-credentials: false` → `actions/setup-node@v7` con `node-version: "24"` y `cache: npm` → `npm ci` → `npm run build` → `Preflight real evals` (`npm run preflight -w @brief-a-tickets/evals -- "${args[@]}"`) → `npm run embeddings:fetch -w @brief-a-tickets/api` (fetch explícito del modelo local fuera del runtime) → `npm run db:deploy` → ejecución de `npm run evals:real` → `actions/upload-artifact@v7` con `if: always()`, nombre determinístico `evals-real-report`, `path: evals/reports/` y `if-no-files-found: ignore`. El preflight valida args, entorno/precios y datasets/Hold-out antes de fetch, DB, modelo o proveedor.
- `db:deploy` recibe solo `DATABASE_URL` y `DIRECT_URL`, ambos exactamente `${{ secrets.EVAL_DATABASE_URL }}`; no hay fallback a otro secreto ni a `DATABASE_URL`/`DIRECT_URL` de producto.
- Reenvío de inputs a los pasos de preflight y eval por variables de entorno: `SET_INPUT`, `MODEL_INPUT`, `CHUNK_SIZE_INPUT`, `TOP_K_INPUT` y `MAX_BUDGET_INPUT` toman `${{ inputs.* }}`; ambos pasos reciben además `EVAL_DATABASE_URL`, `OPENROUTER_API_KEY_EVALS`, `EVAL_LLM_PRICE_INPUT_PER_MTOK` y `EVAL_LLM_PRICE_OUTPUT_PER_MTOK` desde secrets/vars permitidos. Ningún bloque `run:` contiene expresión `${{ }}`; ambos arman el mismo array bash con `--set "$SET_INPUT" --max-budget-usd "$MAX_BUDGET_INPUT"` siempre, agregan `--model`, `--chunk-size` y `--top-k` solo si su variable no está vacía, agregan `--holdout .sealed/holdout.json` solo si `SET_INPUT` es `holdout`; el paso de preflight invoca `npm run preflight -w @brief-a-tickets/evals -- "${args[@]}"` y el de eval invoca `npm run evals:real -- "${args[@]}"`. Usa `set -euo pipefail` y bash (shell por defecto en `ubuntu-latest`).
- El workflow referencia únicamente los secretos `EVAL_DATABASE_URL` y `OPENROUTER_API_KEY_EVALS` y solo las vars no secretas de precios `EVAL_LLM_PRICE_INPUT_PER_MTOK` y `EVAL_LLM_PRICE_OUTPUT_PER_MTOK`; no referencia `GITHUB_TOKEN` ni otros secretos, no contiene flags de producto (`GENERATION_ENABLED`, `DEMO_KEY_ENABLED`, `BYOK_ENABLED`, `ADMIN_INGEST_ENABLED`), ni clave demo, ni variables de precios de producto.
- **Hold-out en Actions:** el workflow no agrega secretos ni archivos del Hold-out. `.sealed/holdout.json` no existe en el repo; un dispatch con `set=holdout` pasa `--holdout .sealed/holdout.json` y falla cerrado en el paso `Preflight real evals` (`verifyHoldoutFiles`, archivo ausente) antes de `embeddings:fetch`, `db:deploy`, conexión a DB o llamada al proveedor/modelo. La corrida real del Hold-out se ejecuta localmente con el archivo sellado fuera del repo, según arquitectura y ticket.

## Cobertura del test estático

`evals/test/tooling/evals-real-workflow.spec.ts` usa solo `node:fs`, `node:path`, `node:url` y Vitest; no hay red, GitHub ni YAML externo. Un parser de subconjunto YAML con conciencia de indentación y bloques `|` verifica:

1. Existencia y parseo estructural del archivo; `name: Evals reales`.
2. Trigger único `workflow_dispatch`; ausencia de `pull_request`, `push`, `schedule`, `workflow_call`, `workflow_run`, `release` y `repository_dispatch`; inputs exactos (claves, descripciones, tipos, defaults, `required: false` y opciones `dev`/`holdout`); `permissions` exacto; `concurrency` única con `cancel-in-progress: false`; `env` superior seguro; job único con `runs-on`, `environment` y `timeout-minutes` exactos.
3. Referencias a secretos: todas las apariciones son exactamente `secrets.EVAL_DATABASE_URL` y `secrets.OPENROUTER_API_KEY_EVALS`; vars de precios exactas; expresiones de inputs exactas (las 5 en el `env` de preflight y las 5 en el `env` de eval); ausencia de flags de producto, clave demo, vars de precios de producto, `holdout.manifest`/secretos de Hold-out y de cualquier referencia extra a `.sealed` (solo el argumento condicional en preflight y eval).
4. Pasos: 9 pasos en orden exacto; checkout `persist-credentials: false`; setup-node `24` + cache `npm`; `npm ci`, `npm run build`, `Preflight real evals` con `env` exacto y `npm run preflight -w @brief-a-tickets/evals -- "${args[@]}"` antes de `npm run embeddings:fetch -w @brief-a-tickets/api`, `npm run db:deploy` y `npm run evals:real`; `db:deploy` con `env` exacto `DATABASE_URL`/`DIRECT_URL` apuntando solo a `secrets.EVAL_DATABASE_URL`; `env` exacto del paso de eval; ambos scripts de args son idénticos salvo el comando final; ningún `run:` contiene `${{`; los scripts contienen `--set`/`--max-budget-usd`, los condicionales `if [ -n ... ]` para modelo/chunk/top-k y `if [ "$SET_INPUT" = "holdout" ]` para `--holdout .sealed/holdout.json`; upload artifact exacto con `path: evals/reports/`, `if: always()`, `if-no-files-found: ignore` y nombre determinístico.
5. Ausencia de `env` en los pasos que no lo requieren y de SQL/DB fuera de `db:deploy` (los pasos de preflight/eval no mencionan `DATABASE_URL`/`DIRECT_URL` como variables de entorno de producto); orden verificado `build < preflight < embeddings:fetch < db:deploy < evals:real`.

## Decisiones, desviaciones y ambigüedades

- **`env` superior añadido:** la arquitectura no lo mostraba en el esqueleto; se agregaron `NEXT_TELEMETRY_DISABLED` y `ONNXRUNTIME_NODE_INSTALL_CUDA` con los mismos valores de `ci.yml` por pedido explícito del ticket, sin flags de producto.
- **Tags de actions:** `actions/checkout@v7`, `actions/setup-node@v7` y `actions/upload-artifact@v7` siguen la convención `@v7` ya usada en `ci.yml` (donde no existe upload-artifact previo). No se verificó contra GitHub porque no se ejecutó red; el lead puede confirmar la disponibilidad del tag al abrir el PR.
- **Nombres de variables de entorno de inputs:** se eligieron `SET_INPUT`, `MODEL_INPUT`, `CHUNK_SIZE_INPUT`, `TOP_K_INPUT` y `MAX_BUDGET_INPUT`; el test fija el mapeo exacto para impedir interpolación cruda futura.
- **Parser del test:** es un subconjunto YAML propio (mappings, secuencias, escalares, flow sequences y block scalars `|`), no un parser YAML completo; alcanza para este workflow fijo y evita una dependencia nueva. Si el YAML se reescribe con features fuera del subconjunto, el test falla cerrado con error de parseo.
- **Hold-out en Actions:** documentado arriba; no se agregó secreto, archivo ni manifiesto. `set=holdout` en Actions falla cerrado en el paso de preflight por archivo ausente, antes de `embeddings:fetch`, `db:deploy`, DB, modelo o proveedor, como exige la arquitectura.
- **Verificación no ejecutada:** no se corrió `npm run test:db` (sin cambios de DB/migraciones; no pedido en el guardrail del ticket), ni `evals:real`, ni el workflow en Actions, ni `gh`, ni fetch del modelo, ni calibración. El ticket 12 no actualiza estado del ticket ni `.scratch/SPRINT.md`; queda para el lead.

## Verificación real (resumen; salidas completas en `ticket-12-checks.txt`)

- `npm run test -w @brief-a-tickets/evals -- test/tooling/evals-real-workflow.spec.ts`: 1 archivo / 4 tests verdes; exit 0.
- `npm test`: contracts OK; API 30 archivos/292 tests, web 1 archivo/2 tests, evals **34 archivos/301 tests** (baseline 33/297 + 4 nuevos del workflow); exit 0.
- `npm run typecheck`: exit 0.
- `npm run lint`: ESLint + Prettier OK (incluye el YAML y el spec nuevos); exit 0.
- `npm run boundaries`: sin violaciones (224 módulos, 853 dependencias); exit 0.
- `npm run deadcode`: sin hallazgos; solo 2 hints preexistentes de configuración (`.agents/**`, `.prisma`); exit 0.
- `npm run build`: contracts → api → evals → web OK; exit 0.
- `npm run evals:check`: dev/holdout `passed`, golden `match`, negativos `8/8`; exit 0.

## Verificación del lead (2026-12-31)

- Revisados `.github/workflows/evals-real.yml` y el test estático contra la arquitectura y el ticket: único trigger `workflow_dispatch`; inputs exactos con defaults compatibles con `gh workflow run evals-real.yml -f set=dev -f max_budget_usd=1.00`; `permissions: contents: read`; concurrency group único con `cancel-in-progress: false`; job único `environment: evals` y `timeout-minutes: 20`; checkout con `persist-credentials: false`; setup-node 24 con cache npm; pasos `npm ci`, build, `embeddings:fetch`, `db:deploy` con `DATABASE_URL`/`DIRECT_URL` solo desde `secrets.EVAL_DATABASE_URL`, `evals:real` con inputs pasados por env (sin `${{ }}` en `run`), `--holdout .sealed/holdout.json` solo con set holdout, upload-artifact `evals/reports/` con `if: always()` e `if-no-files-found: ignore`. Únicos secretos referenciados: `EVAL_DATABASE_URL` y `OPENROUTER_API_KEY_EVALS`; precios por `vars`; sin flags de producto ni archivos/secretos del Hold-out.
- Re-ejecutados por el lead en el árbol final: `npm test` (API 30/292, web 1/2, evals 34/301; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (224 módulos / 853 dependencias, 0 violaciones), `npm run deadcode`, `npm run build` y `npm run evals:check`, todos exit 0.
- Se acepta el `env` superior seguro (`NEXT_TELEMETRY_DISABLED`, `ONNXRUNTIME_NODE_INSTALL_CUDA`) y los tags `@v7` consistentes con `ci.yml`; la disponibilidad de `actions/upload-artifact@v7` no se verificó contra GitHub (sin red/workflow real) y queda como verificación al abrir el PR. `set=holdout` en Actions falla cerrado en preflight por `.sealed/holdout.json` ausente. No se ejecutó el workflow, `gh`, `evals:real`, `test:db` ni calibración. Ticket 12 marcado `Status: done`; sin `.env*`, `.audit/`, `.gitleaks*`, `.sealed/`, umbrales/flags/migraciones/producto ni `.scratch/SPRINT.md`.

## Actualización — ronda de fixes de revisión independiente (2026-12-31; `@code-review` no ejecutado)

- El workflow ahora tiene un paso `Preflight real evals` después de `npm run build` y antes de `npm run embeddings:fetch`, `npm run db:deploy` y `npm run evals:real`; tiene el mismo `env` de inputs/secrets/vars y el mismo armado de `args` que el paso de eval, y ejecuta `npm run preflight -w @brief-a-tickets/evals -- "${args[@]}"`. El test estático se actualizó (9 pasos, orden, env/args equivalentes, sin `${{ }}` en `run`, mismos secretos/vars y `workflow_dispatch` único). Con `set=holdout` en Actions el fallo cerrado ocurre en el preflight por `.sealed/holdout.json` ausente, antes de fetch, `db:deploy`, DB, modelo o proveedor. La revisión fue una lectura independiente read-only con subagente `pstack:poteto-agent` desde `evals-start` (no la skill `@code-review`, movida a `ai-shipping` y no instalada); fixes commiteados en `1f08327`, seguimiento en `5da8fdf` y verificación final del lead en `692f755`.
- El test estático sigue en 4 tests y el paquete `evals` suma `preflight` y tests de CLI; las salidas de la ronda están en `verification/evidence/evals/code-review-fixes-checks.txt` y la ronda pre-push en `pre-push-verification-checks.txt` (al cierre del ticket 12 los conteos históricos eran evals 34/301 en `npm test`; tras la ronda de fixes y en pre-push, `npm test` es 35 archivos/321 tests + DB 1/3 = 36/324 specs). No se ejecutó el workflow ni `gh`; no se creó `.sealed/` ni manifiesto real.
