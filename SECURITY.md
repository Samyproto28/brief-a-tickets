# Política de seguridad

Este documento es un borrador de la slice `fundaciones` y se completa en `endurecimiento-demo`. Describe el alcance, el canal de reporte y las reglas para reportar vulnerabilidades sin exponer secretos ni datos personales.

## Versiones soportadas

La versión v1.x (MVP) es la única versión que recibe parches de seguridad una vez publicado el release v1.0.0. Las versiones anteriores y las ramas de trabajo no reciben soporte de seguridad.

En la slice `fundaciones` no hay release publicado. El deploy de humo previsto se hace con todas las flags apagadas y sin claves de proveedor.

## Cómo reportar una vulnerabilidad

El canal previsto es el reporte privado de vulnerabilidades de GitHub (private vulnerability reporting), disponible en la pestaña Security del repositorio mediante Security Advisories. El dueño activa ese canal en W2 como paso humano. Si el canal todavía no está disponible, no publiques detalles de la vulnerabilidad en un issue público. Contacta al dueño por un canal privado acordado y espera su confirmación antes de divulgar.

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

- La API en `apps/api`, incluidos los endpoints públicos `/health` y `/api/status` y los que se agreguen en slices posteriores.
- La web en `apps/web`, incluida la portada y el flujo de Demo.
- Los flujos de Demo, RAG, Generación, citas, evaluación y BYOK que se implementen en slices posteriores.
- El manejo de secretos, variables de entorno, logs, errores y respuestas de la API.
- La cadena de suministro y CI/CD, que incluye workflows de GitHub Actions, `render.yaml`, dependencias npm y scripts de build.

Queda fuera de alcance:

- Las vulnerabilidades propias de proveedores externos como GitHub, Vercel, Render, Neon u OpenRouter. Se reportan a cada proveedor.
- Los entornos locales con datos sintéticos y sin exposición pública.
- Los reportes sin impacto demostrable o que dependan de acceso físico al dispositivo.

## Respuesta esperada

El proyecto lo mantiene una sola persona y la respuesta es best-effort. No hay SLA, recompensa económica ni compromiso de tiempos de respuesta. El objetivo es acusar recibo en un plazo orientativo de 3 a 5 días hábiles, evaluar el reporte y responder con un plan o un estado cuando sea posible. Si el reporte es válido, se coordina la divulgación después del arreglo y se acredita al reportero si lo pide. Los reportes se tratan de forma confidencial hasta la divulgación coordinada.

## Estado de los controles en `fundaciones`

En esta slice la API expone solo `/health` y `/api/status`. No existen todavía endpoints de Generación, RAG, ingesta admin, rate limit, topes diarios ni BYOK operativo. Las cuatro flags arrancan en `false`. El logger JSON con allowlist, `helmet`, CORS por allowlist, el filtro de errores y los checks de CI ya existen.

El canal privado de reporte de GitHub se activa en W2. El endurecimiento operativo de la Demo, los topes diarios, el rate limit, los kill switches probados, el flujo BYOK y el runbook de operación llegan en `endurecimiento-demo`. `SECURITY.md` se completa en esa slice. Hasta entonces, este documento no afirma que esos controles estén activos.
