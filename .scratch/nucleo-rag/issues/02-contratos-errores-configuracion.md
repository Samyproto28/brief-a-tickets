# 02: Contratos estrictos, errores tipados y configuración validada

**What to build:** El paquete de contratos publica los esquemas Zod estrictos de la slice: `GenerationRequest` con Brief recortado de 20 a 4000 caracteres y sin campos extra; `TicketSet` con 1 a 8 tickets estrictos con título, descripción o historia, criterios de aceptación, casos borde, prioridad `low|medium|high`, esquema sugerido y al menos una cita `{chunkId, quote}`; `GenerationResponse` estricto con tickets, fuentes resueltas por el servidor y metadatos operativos seguros; y el resumen agregado de ingesta. Se amplían los códigos de error tipados con `UNAUTHORIZED`, `PAYLOAD_TOO_LARGE`, `RATE_LIMITED`, `PROVIDER_ERROR`, `GENERATION_INVALID` y `GENERATION_DISABLED`, conservando los existentes y sus mensajes estáticos. La configuración valida y congela los nuevos límites con defaults seguros (`CHUNK_SIZE=500`, `CHUNK_OVERLAP=75`, `TOP_K=5`, `LLM_TIMEOUT_MS=45000`, `EMBEDDINGS_TIMEOUT_MS=10000`, `MAX_TICKETS=8`, `MAX_OUTPUT_TOKENS=3500`, `ADMIN_INGEST_TOKEN` opcional), rechaza valores inválidos, exige `OPENROUTER_API_KEY_DEMO` solo cuando Generación está habilitada con OpenRouter, exige token cuando admin está habilitado, prohíbe admin en producción y mantiene `APP_ENV=test` con proveedores falsos y producción sin proveedores falsos. No existe `OPENROUTER_API_KEY_EMBEDDINGS` ni variable de modelo de embeddings. La plantilla de entorno refleja los defaults, flags en false, proveedores falsos en local y ningún secreto. `GET /api/status` conserva exclusivamente las tres flags públicas y nunca expone la flag admin.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto.

Status: ready-for-agent

- [ ] Los contratos estrictos de generación, citas, fuentes, metadatos y resumen de ingesta se consumen solo por la entrada pública del paquete y rechazan campos extra, tipos coercidos y valores fuera de rango.
- [ ] Los códigos de error nuevos tienen status y mensaje estático seguro, y el sobre `{error:{code,message}}` se mantiene.
- [ ] La configuración valida defaults, límites, reglas de claves, token admin, prohibición de admin en producción y ausencia de `OPENROUTER_API_KEY_EMBEDDINGS` sin exponer valores en errores.
- [ ] La plantilla de entorno queda coherente, sin secretos, con flags en false y proveedores falsos por defecto.
- [ ] Guardrail/evidencia: `npm test` con tests de contrato (Brief 19/20/4000/4001, campos extra, 0/1/8/9 tickets, citas vacías, prioridad inválida, respuesta y resumen estrictos) y de configuración (defaults, límites, claves, flags, producción y `test`, importación sin `OPENROUTER_API_KEY_EMBEDDINGS`); `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salidas reales de `npm test` y de los checks canónicos en verde, más la revisión de los contratos y la plantilla de entorno contra la spec y la arquitectura.
