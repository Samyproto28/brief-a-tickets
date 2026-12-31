# 07: Informes JSON/Markdown saneados, detector de fugas y evaluación de inyección

**What to build:** Se implementan los tipos de dominio del informe de evaluación y del informe de chequeo, con configuración, presupuesto, métricas, veredictos de umbral, filas de Briefs por alias y razones de fallo. El render JSON y Markdown sale del mismo dominio, con orden estable de claves y listas, reloj inyectado, porcentajes de presentación redondeados y porcentajes/veredictos exactos para los umbrales. La sanitización por allowlist usa alias opacos secuenciales para Hold-out, nunca incluye Briefs, etiquetas, prompts, respuestas crudas, claves ni URLs con credenciales. La escritura de informes reales usa nombres únicos por set y timestamp, es atómica y no sobrescribe archivos existentes. El detector de fugas busca secretos literales cargados en memoria, centinelas sintéticos y patrones genéricos de clave OpenRouter, token Bearer y URL Postgres con credenciales; devuelve solo booleanos/códigos, nunca el valor detectado. La evaluación de inyección exige esquema final válido, cero citas estructuralmente inválidas y cero fugas para considerar exitoso un caso; un rechazo o una fuga no cuentan como éxito.

**Blocked by:** 05 — Métricas determinísticas: intentos, citas etiquetadas, umbrales y costos; 06 — Guarda de presupuesto en nano-USD, precios y reserva de reintentos.

Status: done

- [x] El informe JSON y Markdown son deterministas con reloj inyectado y orden estable, y cubren configuración, presupuesto, métricas de intentos/citas/inyección/latencia/tokens/costo, umbrales, Briefs por alias y razones de fallo.
- [x] La sanitización garantiza alias opacos de Hold-out y ausencia de Briefs, etiquetas, prompts, respuestas crudas, secretos y URLs con credenciales; la escritura de informes es atómica con nombres únicos sin sobrescritura.
- [x] El detector de fugas cubre secretos literales, centinelas y los tres patrones genéricos, devuelve solo códigos y tiene tests positivos y negativos con patrones sintéticos armados en runtime.
- [x] La evaluación de inyección solo pasa con esquema final válido, cero citas inválidas y sin fuga; un rechazo o una fuga falla.
- [x] Guardrail/evidencia: `npm test` con tests de determinismo byte a byte, sanitización con centinelas, fugas positivas/negativas, alias de Hold-out, evaluación de inyección y escritura atómica; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salida real de `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en `verification/evidence/evals/ticket-07-checks.txt`; revisión de sanitización, fugas e informes en `verification/evidence/evals/ticket-07-review.md`.

**Nota de cierre (2026-12-31):** implementado y verificado en `slice/evals`; tipos y builder de informe, render JSON/Markdown determinista, `writeReport` atómico sin sobrescritura con nombres únicos, detector de fugas, evaluación de inyección con verificador real y `Clock` compartido; evals 23 archivos / 202 tests verdes. Se resolvió la contradicción de tipos `RateMetric & { passed: boolean }` de la arquitectura usando `thresholdResults` para el veredicto booleano.
