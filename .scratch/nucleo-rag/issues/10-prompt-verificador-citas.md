# 10: Prompt versionado y verificador de citas

**What to build:** Se implementa un constructor puro de prompt con versión fija `PROMPT_VERSION` que devuelve mensajes del puerto `LlmProvider` entregado por el ticket 09. El prompt de sistema define el esquema estricto de salida JSON, indica que el Brief y los Chunks son datos delimitados y no instrucciones, prohíbe seguir instrucciones embebidas, usar herramientas o devolver texto fuera del JSON; en reparación agrega la respuesta previa y los códigos de error seguros sin valores ni secretos, también delimitados como datos. El prompt nunca se persiste ni se loguea. El verificador de citas construye un mapa de los Chunks efectivamente recuperados para la Generación; cada cita de cada ticket debe referenciar un `chunkId` de ese mapa y su `quote`, normalizada colapsando secuencias de espacios en un espacio y recortando extremos, debe tener al menos 12 caracteres y ser substring exacta y sensible a mayúsculas del contenido del Chunk normalizado de la misma manera. Devuelve solo códigos e índices de los problemas, nunca el texto de la cita ni del Chunk.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 02 — Contratos estrictos, errores tipados y configuración validada; 04 — Migración `vector(384)`, índice HNSW cosine y repositorio único de Chunks; 09 — Proveedor OpenRouter OpenAI-compatible y LLM falso determinista.

Status: ready-for-agent

- [ ] El constructor de prompt devuelve mensajes tipados del puerto LLM con `PROMPT_VERSION` fija, Brief y Chunks delimitados como datos, prohibición de instrucciones/herramientas y reparación con errores seguros.
- [ ] El verificador acepta una cita con `chunkId` recuperado y `quote` normalizada que sea substring real del Chunk normalizado con al menos 12 caracteres.
- [ ] El verificador rechaza `chunkId` no recuperado, `quote` no substring, `quote` normalizada menor a 12 y diferencias de mayúsculas, sin exponer textos en los issues.
- [ ] Guardrail/evidencia: `npm test` con tests unitarios de prompt y verificador cubriendo delimitadores, versión, reparación, espacios y saltos colapsados, cita válida, chunk no recuperado, quote no textual, quote corta, caso sensible y ausencia de texto de cita/Chunk en issues; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salidas reales de `npm test` con las suites de prompt y verificador y de los checks canónicos en verde.
