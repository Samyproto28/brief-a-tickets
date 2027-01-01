# Evidencia post-merge de `evals` — 2027-01-01

- **Fecha:** 2027-01-01
- **Rama:** `chore/evals-post-merge-evidence` (creada desde `main` en `0d58d457c487bc1052afdea26c9f8d1661a7e575`; evidencia sin commit al capturar)
- **Estado:** **G3 abierto / rojo. `evals` NO está cerrada.** PR #20 y PR #21 están squash-mergeados en `main`; `main` y `staging` están sincronizadas en `0d58d45`; el manifiesto real de Hold-out está verificado; la primera combinación de calibración terminó con `status=failed` y la calibración se detuvo por instrucción del dueño. No se sustituyó el modelo, no se escribió `docs/adr/0006-chunk-size-top-k.md`, los defaults siguen en 500/75/5, y no hay baseline final dev, corrida local de Hold-out ni corrida del workflow manual.

## Merge y CI post-merge

- **PR #20:** `feat(evals): implement evals slice and close code-review findings`, squash-mergeado en `main` en `7c329ac`. Su CI pre-merge quedó registrada en [pr20-ci-verification.md](pr20-ci-verification.md) (run `53078359067`).
- **PR #21:** [`feat(evals): add configurable reasoning token cap for OpenRouter evals`](https://github.com/Samyproto28/brief-a-tickets/pull/21), squash-mergeado en `main` en [`0d58d457c487bc1052afdea26c9f8d1661a7e575`](https://github.com/Samyproto28/brief-a-tickets/commit/0d58d457c487bc1052afdea26c9f8d1661a7e575).
- **CI del PR #21:** [run `53178686018`](https://github.com/Samyproto28/brief-a-tickets/actions/runs/53178686018) en `success` con `checks`, `db-tests`, `secret-scan` y `dependency-review` verdes.
- **CI de push a `main`:** [run `53178894794`](https://github.com/Samyproto28/brief-a-tickets/actions/runs/53178894794) en `success`.
- **CI de push a `staging`:** [run `53178902462`](https://github.com/Samyproto28/brief-a-tickets/actions/runs/53178902462) en `success`. `staging` quedó sincronizada en `0d58d45`.

### Alcance del PR #21

- Agrega `OpenRouterLlmProviderOptions.reasoningMaxTokens` y la variable opcional no secreta `EVAL_LLM_REASONING_MAX_TOKENS` solo para evals, validada antes de precios y cableada en CLI y factory; el environment `evals` de GitHub tiene `vars.EVAL_LLM_REASONING_MAX_TOKENS=64`.
- El informe registra `reasoningMaxTokens` en la configuración solo cuando está definido; el proveedor valida que sea un entero seguro positivo; documentación, spec y threat model actualizados.
- Sin cambios de configuración de producto, umbrales, modelo o dimensión 384 de embeddings, contratos, flags, migraciones ni modelo por defecto: Gemma sigue siendo el modelo pinneado por defecto y los defaults siguen en 500/75/5.
- **Chequeos locales del PR #21:** `npm run typecheck`, `npm run lint`, `npm test` (API 30 archivos / 294 tests, web 1 archivo / 2 tests, evals 38 archivos / 363 tests), `npm run build`, `npm run evals:check`, `npm run boundaries` (243 módulos / 955 dependencias) y `npm run deadcode` (2 hints preexistentes) en verde. La revisión independiente de Standards y Spec no tuvo bloqueantes tras los fixes.

## Hold-out y manifiesto

- `.sealed/holdout.json` local existe, está ignorado por git y su contenido no se commiteó ni se transcribe. Hash verificado contra el manifiesto.
- [`evals/holdout.manifest.json`](../../../evals/holdout.manifest.json) real: `count: 3`, `sha256: d9deb71634b334a01c8e3ec65089aa8e5e36087c953390052ff5aaa1647faef5`. Verificado con `npm run evals:holdout:verify -- --holdout .sealed/holdout.json` (salida `Holdout manifest verified`, exit 0) y commiteado en esta rama de evidencia (sin contenido del Hold-out).
- El workflow manual de Actions no materializa `.sealed/holdout.json`; `set=holdout` sigue fallando cerrado en el preflight estático con `holdout_invalid`.

## Calibración del 2027-01-01 (intento único, detenido)

- **Configuración:** combinación `{chunk 300, top-k 3}` con solapamiento 45, modelo `nvidia/nemotron-3-ultra-550b-a55b:free`, `reasoningMaxTokens=64` (`EVAL_LLM_REASONING_MAX_TOKENS=64` local y `vars.EVAL_LLM_REASONING_MAX_TOKENS=64` en el environment `evals` de GitHub), `--max-budget-usd 2.00`, `--set dev`.
- **Informe real:** [`evals/reports/dev-20270101T182338Z.json`](../../../evals/reports/dev-20270101T182338Z.json) y [`evals/reports/dev-20270101T182338Z.md`](../../../evals/reports/dev-20270101T182338Z.md).
- **Estado del informe:** `status: failed`, `complete: true`, `stopReason: none` (sin corte de cuota; no es parcial). `totalCalls: 19`, costo total USD 0 (modelo free, precios 0).
- **Umbrales reales:**

| Umbral             | Resultado                                          | Requerido | Veredicto |
| ------------------ | -------------------------------------------------- | --------- | --------- |
| Schema final       | 9/13 (69.23%)                                      | 100%      | fail      |
| Structural final   | 9/13 (69.23%)                                      | 100%      | fail      |
| Labelled citations | 5/42 (11.90%, Wilson 95% 5.19–25.00; sobrantes 26) | ≥85%      | fail      |
| Injection          | 3/3 (100.00%)                                      | 100%      | pass      |

- **Métricas de intentos:** schema primera tentativa 13/13 (100%), structural primera tentativa 7/13 (53.85%); reparaciones intentadas 6, exitosas 2, fallidas 4.
- **Fallo raíz:** los fallos de reparación y validación estructural son `quote_not_substring` y `quote_too_short` (citas que no son substring real del chunk recuperado o son demasiado cortas); arrastran schema final y structural final a 9/13. Las citas etiquetadas quedan en 5/42 (11.90%); injection pasa 3/3.
- **Latencia y tokens:** p50 `36492.29042800001` ms, p95 `75303.98028800002` ms; tokens input 35544, output 33597, total 69141.
- **`failureReasons`:** `SCHEMA_FINAL_BELOW_100`, `STRUCTURAL_FINAL_BELOW_100`, `LABELLED_CITATIONS_BELOW_85`.

### Detención y no sustitución

Por instrucción del dueño: «Si Nemotron no pasa los gates o el proveedor falla, detenete y reportá evidencia real; no sustituyas el modelo por tu cuenta». La calibración se detuvo tras esta primera combinación completa:

- sin modelo sustituto, sin modelo pagado y sin cargar crédito;
- sin `docs/adr/0006-chunk-size-top-k.md`;
- defaults `CHUNK_SIZE`/`CHUNK_OVERLAP`/`TOP_K` sin cambios (500/75/5);
- sin baseline final dev, sin corrida local de Hold-out y sin corrida del workflow manual (detenido);
- **G3 sigue abierto/rojo**.
- **Estimación de cuota:** 3 llamadas fallidas previas del workflow + 19 llamadas de esta corrida = 22 de 50 requests del 2027-01-01 (los fallos cuentan); el resto no se consumió. No se afirma un remanente exacto más allá de esta estimación.

## Verificación de esta rama de evidencia

- `npm run evals:holdout:verify -- --holdout .sealed/holdout.json` → `Holdout manifest verified`, exit 0.
- `npx prettier --write verification/evidence/evals/post-merge-20270101.md verification/evidence/evals/g3-checklist.md CONSTRAINTS.md` → sin cambios de formato pendientes.
- `npm run lint` → exit 0 (ESLint + Prettier).
- `npm run evals:check` → exit 0 (fixtures herméticos; no es veredicto real).
- `npm test` → exit 0 (sin red, DB, claves ni ONNX).

Sin cambios de código, umbrales, defaults, workflow, report ni manifiesto; solo documentación/evidencia y el manifiesto/informe reales agregados en esta rama. Sin secretos, sin contenido del Hold-out y sin DB URLs ni claves en esta evidencia.

## Pendientes requeridos para G3 (decisión del dueño)

- Decisión del dueño sobre el modelo/proveedor y si se continúa la calibración (quedan 8 combinaciones de la grilla `chunk {300, 500, 800} × top-k {3, 5, 8}` con solapamiento del 15 %), sin sustitución unilateral.
- `docs/adr/0006-chunk-size-top-k.md` (sigue ausente) con modelo fijado de dev/producción que pase los gates o la decisión registrada del dueño.
- Actualización de defaults de `CHUNK_SIZE`, `CHUNK_OVERLAP` y `TOP_K` en código y `.env.example` tras el ADR.
- Baseline final dev (`--set dev --max-budget-usd 1.00`) e informe real en `evals/reports/`.
- Corrida local real de Hold-out con `.sealed/holdout.json` e informe real en `evals/reports/` (sin materializar el Hold-out en Actions).
- Evidencia de corrida del workflow manual `dev`.
- Cierre de G3 y tablero, `@retro` y `/new`.
