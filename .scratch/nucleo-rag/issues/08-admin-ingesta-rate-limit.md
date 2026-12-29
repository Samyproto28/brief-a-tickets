# 08: Endpoint admin de ingesta con 404, token en tiempo constante, rate limit 429 y body acotado

**What to build:** Se incorpora un parser JSON global con límite de 16 KB que responde 413 `PAYLOAD_TOO_LARGE` ante cuerpos mayores y 400 `BAD_REQUEST` ante JSON inválido, siempre con el sobre estático seguro sin stack ni detalles. Un middleware de flags responde 404 `NOT_FOUND` para la ruta admin cuando `ADMIN_INGEST_ENABLED=false` antes de parsear body, aplicar rate limit o comprobar token, y deja preparado el 503 `GENERATION_DISABLED` para la ruta de Generación cuando su flag está apagada. El endpoint admin de ingesta, con la flag encendida, aplica primero el rate limit básico en memoria por cliente (5 solicitudes por 60 s) con respuesta 429 `RATE_LIMITED` y `Retry-After` seguro; luego exige `Authorization: Bearer <token>` comparado en tiempo constante mediante digests SHA-256 de longitud fija y responde 401 `UNAUTHORIZED` si falta o no coincide; por último reingesta el Corpus fijado por el servidor ignorando el body y sin aceptar rutas del cliente, y responde 200 con el resumen agregado validado. La configuración ya impide admin habilitado en producción y exige token no vacío al habilitarlo. No se registran tokens, headers, IPs, rutas ni contenido de Chunks.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 02 — Contratos estrictos, errores tipados y configuración validada; 06 — Ingesta idempotente compartida y CLI segura.

Status: ready-for-agent

- [ ] Con admin apagado la ruta responde 404 `NOT_FOUND` antes de parser, rate limit o auth; con Generación apagada el middleware deja preparado el 503 `GENERATION_DISABLED`.
- [ ] El parser global limita el body a 16 KB con 413 `PAYLOAD_TOO_LARGE` y JSON roto con 400 `BAD_REQUEST`, ambos con mensajes estáticos.
- [ ] El endpoint admin aplica rate limit 5/60 s con 429 `RATE_LIMITED`, luego Bearer en tiempo constante con 401 `UNAUTHORIZED` y finalmente reingesta el Corpus fijado respondiendo 200 con resumen.
- [ ] Los rechazos de configuración (admin en producción o sin token) fallan al arrancar y no se loguean token, headers, IP ni contenido.
- [ ] Guardrail/evidencia: `npm test` HTTP sin DB para 404, 401, 429, 413, configuración inválida y comparación de token; `npm run test:db` para 200, reingesta fijada idempotente, ruta del cliente ignorada y ausencia de centinelas en logs; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salidas reales de los tests HTTP herméticos, de `npm run test:db` y de los checks canónicos en verde.
