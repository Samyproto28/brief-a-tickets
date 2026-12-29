# 09: Proveedor OpenRouter OpenAI-compatible y LLM falso determinista

**What to build:** Se define el puerto `LlmProvider` con los tipos de mensajes de prompt, pedido, resultado y uso, se agrega un `FakeLlmProvider` determinista sin red que arma una respuesta válida a partir de los Chunks recuperados citando fragmentos reales del top-k y permite configurar un respondedor scriptado para tests, y se implementa un único adapter HTTP OpenAI-compatible para OpenRouter. El adapter usa el modelo fijado por `LLM_MODEL`, `max_tokens` acotado por `MAX_OUTPUT_TOKENS`, la clave `OPENROUTER_API_KEY_DEMO` en el header de autorización y timeout por intento con aborto. Aplica como máximo un reintento con backoff acotado solo ante 429, 5xx o timeout de HTTP; los 4xx y errores de parseo no se reintentan. Agotado el intento, devuelve un error tipado de proveedor sin incluir cuerpo crudo, headers, clave ni URL con query; una respuesta sin contenido válido o malformada se trata como error tipado o texto crudo no confiable según corresponda, nunca se loguea contenido. La factoría selecciona `fake` u `openrouter` sin fallback automático a falso en producción.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 02 — Contratos estrictos, errores tipados y configuración validada; 04 — Migración `vector(384)`, índice HNSW cosine y repositorio único de Chunks.

Status: ready-for-agent

- [ ] El puerto `LlmProvider` expone los tipos de mensaje/pedido/resultado y el `FakeLlmProvider` responde de forma determinista con citas reales del top-k y permite respuestas scriptadas para tests.
- [ ] El adapter OpenRouter construye el pedido OpenAI-compatible con modelo fijado, `max_tokens`, timeout y autorización, sin registrar clave, cuerpo ni headers.
- [ ] El adapter reintenta como máximo una vez con backoff acotado solo en 429, 5xx o timeout; no reintenta 4xx ni errores de parseo y devuelve error tipado seguro.
- [ ] No existe fallback automático de OpenRouter al proveedor falso en producción; la configuración exige clave cuando la Generación con OpenRouter está habilitada.
- [ ] Guardrail/evidencia: `npm test` con HTTP simulado y fetch/espera inyectados cubriendo éxito, 429, 500, timeout, respuesta parcial/malformada, 400 sin reintento, reintento único, cabecera de autorización, modelo y ausencia de clave/cuerpo/headers en errores y logs; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salidas reales de `npm test` con la suite HTTP simulada y de los checks canónicos en verde, sin red real ni claves reales.
