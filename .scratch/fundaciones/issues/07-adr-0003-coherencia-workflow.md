# 07: ADR-0003 y coherencia de WORKFLOW.md con embeddings de costo cero

**What to build:** Se registra ADR-0003 con la decisión del dueño del 28-dic-2026: presupuesto de API USD 0, embeddings de costo cero server-side (alternativa local/ONNX a validar en `nucleo-rag`), sin `OPENROUTER_API_KEY_EMBEDDINGS`, únicas claves OpenRouter `OPENROUTER_API_KEY_DEMO` y `OPENROUTER_API_KEY_EVALS`, `LLM_MODEL=google/gemma-4-26b-a4b-it:free` pineado en dev hasta `evals`/ADR-0006, límites de modelos free (50 requests/día, 20/min), proveedores fake deterministas para tests/staging, fake prohibido en producción, secretos fuera de git/logs/paneles y `EMBEDDINGS_PROVIDER=openrouter` no obligatorio. Se ajustan en `WORKFLOW.md` las menciones de coherencia de esta slice: §1.2 (IA/proveedor y Embeddings y claves), §3.1 (IA configurable), §7.3 W1/W2/W3, §7.5 (proveedores por ambiente) y §11.5 (inventario de claves). Queda anotado explícitamente que §10.2, §10.3/ADR-0006, §11.6, §14 y la validación de runtime, dimensiones y cold start en Render Free se ajustan/validan en `nucleo-rag`/`evals`.

**Blocked by:** 02 — Contratos públicos, configuración validada y estado público de la API; 06 — Blueprint de deploy gratuito y preparación del smoke.

**Status:** ready-for-agent

- [ ] ADR-0003 contiene la decisión completa de embeddings de costo cero, proveedores fake/OpenRouter, secretos y límites, y coincide con la configuración y la plantilla de entorno.
- [ ] `WORKFLOW.md` queda alineado en §1.2, §3.1, §7.3 (W1/W2/W3), §7.5 y §11.5, sin exigir `OPENROUTER_API_KEY_EMBEDDINGS` ni `EMBEDDINGS_PROVIDER=openrouter`; las menciones técnicas diferidas quedan anotadas para `nucleo-rag`/`evals`.
- [ ] Guardrail/evidencia: test de configuración que demuestra que no se exige clave de embeddings ni proveedor OpenRouter para embeddings; revisión del dueño del diff; `npm test` en verde; búsqueda en el runbook ajustado sin requisitos de embeddings pagos.
