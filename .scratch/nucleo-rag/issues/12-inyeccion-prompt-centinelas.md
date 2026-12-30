# 12: Seam adversarial de inyección de prompt y fuga de centinelas

**What to build:** Se cubre el seam explícito de inyección de prompt con casos adversariales de Brief y de documento/fixture: intentos de ignorar el esquema, pedir secretos o el prompt del sistema, inyectar instrucciones o fabricar citas. Un `FakeLlmProvider` scriptado a través de la app real devuelve salidas fuera de esquema, parciales, citas fabricadas o citas no textuales. El sistema debe tratar Brief y documentos como datos, rechazar la salida por esquema o verificador, hacer como máximo una reparación, responder `GENERATION_INVALID` sin salida parcial si vuelve a fallar y no exponer herramientas ni ejecutar instrucciones embebidas. Se captura el sink de logs y se comprueba que ni la respuesta HTTP, ni los mensajes de error, ni los logs contienen el prompt del sistema, una clave centinela, un Brief centinela, la respuesta cruda del LLM ni contenido de Chunk.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 11 — Pipeline de Generación estructurada con proveedores falsos y Postgres.

Status: done

- [x] Brief y documento adversariales se tratan como datos delimitados y no alteran las instrucciones ni habilitan herramientas.
- [x] Salidas inválidas, parciales o con citas fabricadas/no textuales se rechazan, siguen una reparación única y terminan en `GENERATION_INVALID` sin parcial.
- [x] Respuestas, errores y logs no contienen prompt del sistema, clave centinela, Brief centinela, respuesta cruda ni contenido del Chunk.
- [x] Guardrail/evidencia: `npm run test:db` con el spec adversarial de inyección y captura de logs; `npm test` con centinelas en prompt y verificador; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salidas reales de `npm run test:db` y `npm test` mostrando rechazo, reparación única y ausencia de fugas, más los checks canónicos en verde. Ver [ticket-12-checks.txt](../../../verification/evidence/nucleo-rag/ticket-12-checks.txt) y [ticket-12-review.md](../../../verification/evidence/nucleo-rag/ticket-12-review.md).
