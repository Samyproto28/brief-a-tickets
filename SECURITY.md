# Política de seguridad

Este documento es un borrador de la slice `fundaciones` actualizado en el seguimiento de `nucleo-rag` y se completa en `endurecimiento-demo`. Describe el alcance, el canal de reporte y las reglas para reportar vulnerabilidades sin exponer secretos ni datos personales.

## Versiones soportadas

La versión v1.x (MVP) es la única versión que recibe parches de seguridad una vez publicado el release v1.0.0. Las versiones anteriores y las ramas de trabajo no reciben soporte de seguridad.

No hay release publicado. Staging y producción están desplegados con las cuatro flags apagadas y sin claves de proveedor cargadas; la verificación de producción de `nucleo-rag` sigue pendiente de G2.

## Cómo reportar una vulnerabilidad

El canal es el reporte privado de vulnerabilidades de GitHub (private vulnerability reporting), disponible en la pestaña Security del repositorio mediante Security Advisories. El canal quedó activo según la evidencia G1 (`verification/evidence/fundaciones/private-vulnerability-reporting.json`). Si el canal no está disponible, no publiques detalles de la vulnerabilidad en un issue público. Contacta al dueño por un canal privado acordado y espera su confirmación antes de divulgar.

Incluye en el reporte:

- Una descripción del problema y el componente afectado.
- Pasos de reproducción mínimos y una prueba de concepto con datos sintéticos si es posible.
- El impacto esperado.
- El commit o la versión y el ambiente donde lo observaste.
- Un canal de contacto para seguir la conversación, si lo deseas.

## Qué no hacer

- No publiques detalles de la vulnerabilidad, pasos de explotación ni una prueba de concepto en issues públicos, pull requests, discusiones o chats públicos.
- No incluyas credenciales reales, claves de API, tokens, connection strings, capturas con secretos, Briefs reales, prompts crudos ni datos personales (PII) en el reporte, las muestras, las capturas o los issues. Usa valores sintéticos o centinelas y oculta lo sensible.
- No pruebes la vulnerabilidad contra datos de terceros ni contra servicios que no sean el deploy del proyecto.
- No generes tráfico masivo, ataques de denegación de servicio ni acciones que degraden el servicio o consuman crédito de forma deliberada.
- No accedas, modifiques ni borres datos que no te pertenecen.

## Alcance

El alcance cubre:

- La API en `apps/api`, incluidos `GET /health`, `GET /api/status`, `POST /api/generations` y `POST /api/admin/ingest`. RAG, Generación, citas y admin existen en la API detrás de flags apagadas por defecto; el detalle de controles está en `docs/security/threat-model.md`.
- La web en `apps/web`, incluida la portada y el flujo de Demo (pendiente en `flujo-demo`).
- Los flujos de Demo (UI), evaluación (`evals`) y BYOK que se implementen en slices posteriores.
- El manejo de secretos, variables de entorno, logs, errores y respuestas de la API.
- La cadena de suministro y CI/CD, que incluye workflows de GitHub Actions, `render.yaml`, dependencias npm y scripts de build.

Queda fuera de alcance:

- Las vulnerabilidades propias de proveedores externos como GitHub, Vercel, Render, Neon u OpenRouter. Se reportan a cada proveedor.
- Los entornos locales con datos sintéticos y sin exposición pública.
- Los reportes sin impacto demostrable o que dependan de acceso físico al dispositivo.

## Respuesta esperada

El proyecto lo mantiene una sola persona y la respuesta es best-effort. No hay SLA, recompensa económica ni compromiso de tiempos de respuesta. El objetivo es acusar recibo en un plazo orientativo de 3 a 5 días hábiles, evaluar el reporte y responder con un plan o un estado cuando sea posible. Si el reporte es válido, se coordina la divulgación después del arreglo y se acredita al reportero si lo pide. Los reportes se tratan de forma confidencial hasta la divulgación coordinada.

## Estado de los controles

En el estado post-merge de `nucleo-rag`, la API expone `GET /health` y `GET /api/status`; `POST /api/generations` existe detrás de `GENERATION_ENABLED=false` y responde `503 GENERATION_DISABLED` cuando está apagada; `POST /api/admin/ingest` existe detrás de `ADMIN_INGEST_ENABLED=false`, responde `404` cuando está apagada y está prohibido en producción. Controles actuales de la API: contratos Zod estrictos, verificador de citas (`chunkId` recuperado y `quote` normalizada substring real del Chunk de al menos 12 caracteres), delimitado y escapado del prompt, máximo 1 reparación, sin persistencia de Briefs ni resultados, logger JSON con allowlist, `helmet`, CORS por orígenes exactos y filtro de errores estáticos. El endpoint admin, cuando se habilita fuera de producción, exige `Authorization: Bearer` comparado en tiempo constante (SHA-256 + `timingSafeEqual`) y aplica un rate limit en memoria de 5 requests por 60 s por IP.

Las cuatro flags siguen en `false` en `render.yaml`; `api-staging` usa `fake`/`fake` y `api-prod` usa `openrouter`/`local` sin claves embebidas. W2 fue ejecutado según la evidencia G1 (`branch-protection.json`, `security-and-analysis.json`, `private-vulnerability-reporting.json`, `dependabot-vulnerability-alerts.txt`): branch protection y checks requeridos, secret scanning, push protection, private vulnerability reporting y Dependabot alerts activos; staging y producción desplegados con flags apagadas. G2 **NO alcanzado**: siguen pendientes `@pstack-interrogate` post-merge, smoke de staging, verificación de producción y evals de calidad.

No se declaran activos los controles diferidos: la UI de Demo y el escapado de Markdown (`flujo-demo`), el flujo BYOK, los topes diarios, el rate limit de Generación/Demo/BYOK, los kill switches probados, `usage_daily`, el endurecimiento de CSP/headers/runbook (`endurecimiento-demo`/`lanzamiento`) y las evaluaciones de calidad (`evals`). `SECURITY.md` se completa en `endurecimiento-demo`.
