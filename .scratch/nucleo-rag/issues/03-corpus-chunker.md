# 03: Corpus sintético de SaaS musical y chunker determinista

**What to build:** Se crea el Corpus sintético en español de un SaaS musical con un esquema Prisma de ejemplo, reglas de negocio, arquitectura y flujos. Cubre liquidación de regalías, carga de lanzamientos y catálogo de artistas; tiene al menos 10 secciones citables, sin PII, secretos ni datos de clientes. El chunker es determinista y consciente de encabezados Markdown y de bloques de nivel superior del esquema Prisma: cada sección se parte por tamaño en caracteres con solapamiento, sin cruzar el límite del encabezado hacia otra sección, y los chunks vacíos se descartan. Cada Chunk conserva la fuente relativa normalizada, el breadcrumb de encabezados o nombre de fuente, el contenido y el hash de contenido; el `chunkId` se deriva de SHA-256 de fuente normalizada, índice dentro de la fuente y contenido, por lo que es estable entre reingestas y cambia si cambia el contenido. Se rechazan configuraciones con tamaño no positivo, solapamiento negativo o solapamiento mayor o igual al tamaño.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 02 — Contratos estrictos, errores tipados y configuración validada.

Status: done

- [x] El Corpus sintético cubre los tres dominios, tiene al menos 10 secciones citables y no contiene PII, secretos ni datos de clientes.
- [x] El chunker respeta encabezados Markdown y bloques Prisma, respeta tamaño y solapamiento, no cruza secciones y descarta chunks vacíos.
- [x] `chunkId` y hash de contenido son deterministas y estables ante la misma entrada; un cambio de contenido cambia el identificador.
- [x] Las configuraciones inválidas de tamaño/solapamiento se rechazan con error seguro.
- [x] Guardrail/evidencia: `npm test` con tests de encabezados, bloques Prisma, tamaño, solapamiento, no cruce de secciones, determinismo, estabilidad de `chunkId`, casos límite, rechazo de solapamiento inválido e invariantes del Corpus; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** [ticket-03-checks.txt](../../../verification/evidence/nucleo-rag/ticket-03-checks.txt) con la salida real de `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde; [ticket-03-review.md](../../../verification/evidence/nucleo-rag/ticket-03-review.md) con la revisión del Corpus y el chunker contra la spec y la arquitectura.
