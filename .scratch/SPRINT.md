# Sprint board — Brief a Tickets Técnicos (MVP v1)

**Proyecto:** Brief a Tickets Técnicos (repo `brief-a-tickets` — https://github.com/Samyproto28/brief-a-tickets)
**Versión del plan:** 1.0 — 27-dic-2026
**Fase actual:** W1 cerrada · G0 verde · planificación de `fundaciones` cerrada (PR #1 draft) · próxima: build de `fundaciones` (D2)
**Presupuesto:** 15 días objetivo (120 h a 8 h/día) · colchón D16–D18 · techo D18

| Slice | Estado | Día objetivo | Gate | Evidencia | Bloqueo | Próxima acción |
|---|---|---|---|---|---|---|
| bootstrap (Paso 0) | Hecha | D1 | G0 | Commit inicial `0559361` en `main` (repo público https://github.com/Samyproto28/brief-a-tickets); `docs/prd.md`, `docs/agents/*`, `.agents/skills/`, `.gitignore`, `.scratch/SPRINT.md` | — | Completada |
| fundaciones | Planificada | D1–D2 | G1 | Commit `eabaada` en `slice/fundaciones`: `.scratch/fundaciones/spec.md`, `architecture.md` e `issues/01`–`10`; PR draft #1 https://github.com/Samyproto28/brief-a-tickets/pull/1 | — | Iniciar build con `@implement-spec` en chat nuevo sobre `slice/fundaciones` (tickets 01–10) |
| nucleo-rag | Pendiente | D3–D5 | G2 | — | G1 | Espera G1; después prompt de §10.2 (alto riesgo). Usar embeddings de costo cero (decisión del dueño 28-dic-2026) |
| evals | Pendiente | D6–D7 | G3 | — | G2 | Espera G2; después prompt de §10.3 |
| flujo-demo | Pendiente | D8–D9 | G4 | — | G3 | Espera G3; después prompt de §10.4 |
| endurecimiento-demo | Pendiente | D10–D11 | G5 | — | G4 | Espera G4; después prompt de §10.5 (alto riesgo) |
| lanzamiento | Pendiente | D12–D15 | G6, G7 | — | G5 | Espera G5; después prompt de §10.6 |

## Decisiones del dueño

- 28-dic-2026 — **Presupuesto de API USD 0 / embeddings de costo cero**: el dueño no cargará crédito en OpenRouter. Los embeddings se resuelven con una alternativa gratuita (por ejemplo, modelo local/ONNX en la API), siempre server-side. Reemplaza `openai/text-embedding-3-small` pagos de §1.2: deja de existir `OPENROUTER_API_KEY_EMBEDDINGS` (W1 crea solo `OPENROUTER_API_KEY_DEMO` y `OPENROUTER_API_KEY_EVALS`). A reflejar en `docs/adr/0003-openrouter-ia-y-secretos.md` (`fundaciones`) y `docs/adr/0006-chunk-size-top-k.md` (`evals`), y revisar las menciones a embeddings pagos de `WORKFLOW.md` (§1.2, §7.3, §7.5, §10.2, §10.3, W3 en §7.3 y topes de §11.6) al planificar `fundaciones`/`nucleo-rag`. A validar en `nucleo-rag`: memoria y cold start en Render Free; dimensiones del vector en la migración.
- 28-dic-2026 — **LLM con modelo free de OpenRouter**: `LLM_MODEL=google/gemma-4-26b-a4b-it:free` pinneado en dev (sin alias flotantes), provisorio hasta `evals`/ADR-0006. Sin crédito cargado: OpenRouter limita a 50 requests/día (20/min) los modelos free; tenerlo en cuenta en `evals` (grilla de calibración) y `lanzamiento` (tope de 100 generaciones/día de la demo).

## Notas de migración

- 27-dic-2026: tablero inicial creado por workflow-designer junto con `WORKFLOW.md` v1.0. Sin slices completadas ni evidencia todavía. Al cerrar cada slice, actualizar Estado, Evidencia y Próxima acción sin borrar filas históricas.
- 28-dic-2026: Paso 0 ejecutado en Linux (`/home/samuel/Brief_tickets`): PRD copiado a `docs/prd.md`, `git init -b main`, `.gitignore`, commit inicial `0559361`, repo público renombrado a `brief-a-tickets` y `main` pusheado. W1 en curso: GitHub listo (repo + `main`); faltan OpenRouter (sin cargar crédito), Neon, Vercel/Render, secrets y `.env`.
- 28-dic-2026: W1 cerrado: `gh` y repo público verificados; OpenRouter con `OPENROUTER_API_KEY_DEMO` en `.env` y `OPENROUTER_API_KEY_EVALS` en GitHub Secrets, sin crédito cargado; Neon `brief-a-tickets` con ramas `main`, `staging` y `eval` (`DATABASE_URL` y `DIRECT_URL` de `staging` en `.env`, `EVAL_DATABASE_URL` en GitHub Secrets); cuentas de Vercel y Render creadas sin conectar el repo; `.env` local (0600) ignorado por git. Pendiente de W2: cargar las URLs de `main` de Neon en Render, conectar repo/servicios en Vercel/Render, branch protection y llenar `.env.staging`/`.env.production`. Próxima acción: planificar `fundaciones` con el prompt de §10.1 en chat nuevo.
- 28-dic-2026: planificación de `fundaciones` cerrada en `slice/fundaciones` (tag `fundaciones-start` sobre `main`): spec, arquitectura y 10 tickets publicados y commiteados en `eabaada`; rama pusheada y PR draft #1 abierto en https://github.com/Samyproto28/brief-a-tickets/pull/1. Próxima acción: build de `fundaciones` con `@implement-spec` en chat nuevo; sin merge ni deploy todavía.
