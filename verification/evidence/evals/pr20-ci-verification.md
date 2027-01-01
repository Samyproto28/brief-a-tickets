# Verificación CI del PR #20 — slice `evals`

- **Fecha:** 2027-01-01
- **Rama:** `slice/evals` (head `8e343f824bd04d83014525283d60d2b2f7b21360`, 40 commits adelante de `origin/slice/evals` y 41 adelante de `evals-start` al capturar; el commit de evidencia CI va encima de `8e343f8`, 41 commits adelante de `origin/slice/evals` y 42 adelante de `evals-start`, sin push al capturar)
- **PR:** [#20](https://github.com/Samyproto28/brief-a-tickets/pull/20) — título `feat(evals): implement evals slice and close code-review findings`; body actualizado con estado, reporte de revisión, link de CI y timing.
- **Estado:** PR #20 empujado y actualizado; CI verde en el head `8e343f8` (run `53078359067`); timing del paso `npm run evals:check` medido en CI (1 s <30 s). **G3 y `evals` siguen abiertos solo por revisión del dueño, merge squash y artefactos reales post-merge** (Hold-out real/manifiesto, calibración, ADR-0006, defaults e informes reales); la parte de CI y timing del PR queda cerrada.

## Run de CI

- **Workflow:** `CI`, evento `pull_request`
- **Run ID:** `53078359067` — https://github.com/Samyproto28/brief-a-tickets/actions/runs/53078359067
- **Head:** [`8e343f824bd04d83014525283d60d2b2f7b21360`](https://github.com/Samyproto28/brief-a-tickets/commit/8e343f824bd04d83014525283d60d2b2f7b21360)
- **Conclusión:** `success`
- **Creado:** `2027-01-01T02:50:51Z`

## Checks requeridos

| Check               | Conclusión | Inicio (UTC) | Fin (UTC) | Duración | Job                                                                                      |
| ------------------- | ---------- | ------------ | --------- | -------- | ---------------------------------------------------------------------------------------- |
| `secret-scan`       | `success`  | 02:50:54Z    | 02:51:03Z | 9s       | https://github.com/Samyproto28/brief-a-tickets/actions/runs/53078359067/job/164361942442 |
| `dependency-review` | `success`  | 02:50:54Z    | 02:51:00Z | 6s       | https://github.com/Samyproto28/brief-a-tickets/actions/runs/53078359067/job/164361942886 |
| `checks`            | `success`  | 02:50:54Z    | 02:52:27Z | 1m33s    | https://github.com/Samyproto28/brief-a-tickets/actions/runs/53078359067/job/164361942682 |
| `db-tests`          | `success`  | 02:50:54Z    | 02:52:37Z | 1m43s    | https://github.com/Samyproto28/brief-a-tickets/actions/runs/53078359067/job/164361942807 |

`Vercel` y `Vercel Preview Comments` también quedaron en `success` (no son checks requeridos).

## Timing del paso `Run npm run evals:check`

- Job `checks` (https://github.com/Samyproto28/brief-a-tickets/actions/runs/53078359067/job/164361942682), paso `Run npm run evals:check`: conclusión `success`.
- Timestamps de la API de GitHub Actions (segundos enteros): inicio `2027-01-01T02:52:21Z`, fin `2027-01-01T02:52:22Z` ⇒ **1 s**.
- Timestamps crudos del log del job: `02:52:21.6273813Z` (inicio del group) a `02:52:22.2559495Z` (línea del resultado) ⇒ **~0.63 s**.
- Requisito `<30 s`: **PASS**. El job `checks` completo tardó 1m33s y es **solo dato informativo**, no el objetivo medido (decisión del dueño, enmienda explícita 2026-12-31). No se usa timing local como prueba.

Salida exacta del paso:

```text
evals:check dev status=passed schemaFinal=pass structuralFinal=pass labelledCitations=pass injection=pass all=pass
evals:check holdout status=passed schemaFinal=pass structuralFinal=pass labelledCitations=pass injection=pass all=pass
evals:check golden json=match markdown=match
evals:check negative checks status=passed rejected=8/8
evals:check result=passed
```

## Comandos y fuentes

- `gh pr checks 20`
- `gh api repos/Samyproto28/brief-a-tickets/actions/runs/53078359067/jobs`
- `gh run view 53078359067 --job 164361942682 --log` (filtrado alrededor de `evals:check`)

Capturado el 2027-01-01 después de empujar `slice/evals`. No se ejecutó `evals:real`, calibración, deploy, smoke, DB Neon de producción/eval ni llamada real a OpenRouter; `test:db` local corrió contra PostgreSQL 18.7 + pgvector 0.8.1 descartable en `127.0.0.1:55432` (base `brief_a_tickets_evals`). Sin secretos reales en esta evidencia.

## Pendientes que quedan abiertos

G3 y `evals` siguen abiertos solo por revisión del dueño, merge squash a `main` y artefactos reales post-merge (Hold-out real/manifiesto, calibración, ADR-0006, defaults e informes reales). El estado y los pendientes pre-merge están en `g3-checklist.md`; la referencia cruzada está en `pre-push-verification.md`, `code-review-fixes.md` y `coverage.md`.
