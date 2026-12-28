# 07: ADR-0003 y coherencia de WORKFLOW.md con embeddings de costo cero

**What to build:** Se registra ADR-0003 con la decisión del dueño del 28-dic-2026: presupuesto de API USD 0, embeddings de costo cero server-side (alternativa local/ONNX a validar en `nucleo-rag`), sin `OPENROUTER_API_KEY_EMBEDDINGS`, únicas claves OpenRouter `OPENROUTER_API_KEY_DEMO` y `OPENROUTER_API_KEY_EVALS`, `LLM_MODEL=google/gemma-4-26b-a4b-it:free` pineado en dev hasta `evals`/ADR-0006, límites de modelos free (50 requests/día, 20/min), proveedores fake deterministas para tests/staging, fake prohibido en producción, secretos fuera de git/logs/paneles y `EMBEDDINGS_PROVIDER=openrouter` no obligatorio. Se ajustan en `WORKFLOW.md` las menciones de coherencia de esta slice: §1.2 (IA/proveedor y Embeddings y claves), §3.1 (IA configurable), §7.3 W1/W2/W3, §7.5 (proveedores por ambiente) y §11.5 (inventario de claves). Queda anotado explícitamente que §10.2, §10.3/ADR-0006, §11.6, §14 y la validación de runtime, dimensiones y cold start en Render Free se ajustan/validan en `nucleo-rag`/`evals`.

**Blocked by:** 02 — Contratos públicos, configuración validada y estado público de la API; 06 — Blueprint de deploy gratuito y preparación del smoke.

**Status:** done

- [x] ADR-0003 contiene la decisión completa de embeddings de costo cero, proveedores fake/OpenRouter, secretos y límites, y coincide con la configuración y la plantilla de entorno.
- [x] `WORKFLOW.md` queda alineado en §1.2, §3.1, §7.3 (W1/W2/W3), §7.5 y §11.5, sin exigir `OPENROUTER_API_KEY_EMBEDDINGS` ni `EMBEDDINGS_PROVIDER=openrouter`; las menciones técnicas diferidas quedan anotadas para `nucleo-rag`/`evals`.
- [x] Guardrail/evidencia: test de configuración que demuestra que no se exige clave de embeddings ni proveedor OpenRouter para embeddings; revisión del dueño del diff; `npm test` en verde; búsqueda en el runbook ajustado sin requisitos de embeddings pagos.

## Comments

Cierre del ticket 07 (commit `9a102fc`): se creó `docs/adr/0003-openrouter-ia-y-secretos.md` con la decisión del dueño del 28-dic-2026 de presupuesto de API USD 0 y embeddings de costo cero server-side (por ejemplo, modelo local/ONNX en la API; implementación, dimensiones, memoria y cold start en Render Free a validar en `nucleo-rag`). El ADR fija OpenRouter solo para LLM con un único adapter OpenAI-compatible, `LLM_MODEL=google/gemma-4-26b-a4b-it:free` pinneado en dev hasta `evals`/ADR-0006, límites free de 50 requests/día y 20/min, únicas claves OpenRouter `OPENROUTER_API_KEY_DEMO` y `OPENROUTER_API_KEY_EVALS` (esta última secreto del workflow manual, no variable de arranque de la API), ausencia de `OPENROUTER_API_KEY_EMBEDDINGS`, proveedores fake deterministas obligatorios en `test` y prohibidos en `production`, `EMBEDDINGS_PROVIDER` con enum `fake | local`, arranque sin claves con flags apagadas, secretos fuera de git/logs/errores/paneles de sesión, allowlist de logs, filtro de errores y clave BYOK solo en memoria/header. También anota las menciones técnicas diferidas para `nucleo-rag`/`evals` (§10.2 y su prompt, §10.3/ADR-0006, §11.6, §14, más §10.4/§10.6 y menciones de crédito USD 5 en secciones técnicas). El ADR coincide con `apps/api/src/config/env.ts`, `.env.example` y `render.yaml`.

`WORKFLOW.md` se ajustó solo en las secciones de coherencia pedidas: §1.2 (IA/proveedor y embeddings/claves), §3.1 (resultado 5 configurable), §7.3 W1/W2/W3 (solo `OPENROUTER_API_KEY_DEMO` y `OPENROUTER_API_KEY_EVALS`, staging fake y producción `LLM_PROVIDER=openrouter` con `EMBEDDINGS_PROVIDER=local`), §7.5 (tabla de proveedores por ambiente) y §11.5 (activos con `OPENROUTER_API_KEY_DEMO` y `OPENROUTER_API_KEY_EVALS`, sin crédito ni clave de embeddings). Se eliminaron de las secciones ajustadas las referencias a `OPENROUTER_API_KEY_EMBEDDINGS`, `EMBEDDINGS_MODEL`, `EMBEDDINGS_PROVIDER=openrouter` y `EMBEDDINGS_PRICE_PER_MTOK`.

Guardrail y evidencia local en `ticket/07-adr-0003-workflow-coherence` (Node v24.24.0, npm 11.21.3):

- Tests de configuración existentes en `apps/api/src/config/env.spec.ts` ya cubren el contrato: default seguro, `APP_ENV=production` rechaza fake, `APP_ENV=test` exige fake, producción con `LLM_PROVIDER=openrouter` y `EMBEDDINGS_PROVIDER=local` sin claves, `EMBEDDINGS_PROVIDER=openrouter` rechazado y centinela de `OPENROUTER_API_KEY_EMBEDDINGS` ausente de la configuración parseada. No hizo falta agregar tests.
- `npx vitest run apps/api/src/config/env.spec.ts --root apps/api` → 16 tests verdes.
- Búsqueda en las secciones ajustadas de `WORKFLOW.md` (§1.2, §3.1, §7.3, §7.5, §11.5) sin `OPENROUTER_API_KEY_EMBEDDINGS`, `EMBEDDINGS_PROVIDER=openrouter`, `openai/text-embedding-3-small`, `EMBEDDINGS_MODEL` ni `EMBEDDINGS_PRICE_PER_MTOK`; valores encontrados: `EMBEDDINGS_PROVIDER=fake` en staging y `EMBEDDINGS_PROVIDER=local` en producción, `LLM_PROVIDER=openrouter` en producción y `LLM_PROVIDER=fake` en staging.
- `npm ci` → exit 0 (590 paquetes).
- `npm run typecheck` → exit 0.
- `npm run lint` → exit 0 (ESLint + Prettier, incluido el ADR formateado).
- `npm run boundaries` → exit 0 (54 módulos, 103 dependencias).
- `npm run deadcode` → exit 0 (sin hallazgos; solo hint de `.prisma`).
- `npm test` → exit 0 (API: 4 archivos, 29 tests; web: 1 archivo, 2 tests).
- `npm run build` → exit 0 (contracts, API y Next con `/` y `/_not-found`).
