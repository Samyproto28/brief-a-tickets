# PRD: Brief a Tickets Técnicos (Spec-Driven App con RAG)

## 1. Summary

**Brief a Tickets Técnicos** es una aplicación web que convierte ideas de producto escritas en texto libre en tickets técnicos listos para programar, usando la documentación real del proyecto como contexto. Está pensada para equipos de producto y desarrollo pequeños que trabajan con IA, y como pieza de portafolio para postularse a roles de *Product Engineer (AI-First)*. Nace ahora porque los equipos usan IA todos los días, pero pierden tiempo y rompen sistemas cuando le piden código a un agente sin especificaciones claras ni contexto técnico.

## 3. Background

En equipos ágiles, un Product Owner suele entregar un *brief* breve o ambiguo. Antes de escribir una sola línea de código, alguien tiene que traducir esa idea en historias de usuario, criterios de aceptación, cambios en la base de datos y casos de error.

Hoy ese trabajo se hace a mano en documentos sueltos o pegando texto en un chat de IA genérico. Como el chat no conoce la arquitectura real del proyecto, inventa tablas, ignora reglas de negocio y genera tareas incompletas. Con `pgvector` dentro de PostgreSQL y salidas estructuradas validadas (Zod), ahora es barato y simple conectar la documentación técnica real del sistema para generar tickets útiles en segundos.

## 4. Objective

Reducir la fricción y los errores al pasar de un *brief* de producto a tareas técnicas verificables, y demostrar dominio real de ingeniería de IA (RAG, salidas estructuradas y evaluación) en un proyecto desplegado.

Alineación: ayuda a los equipos a planificar mejor antes de programar con agentes de IA.

**Key Results (SMART):**
1. El **100%** de los tickets generados pasa validación de esquema estricto (JSON/Zod) sin campos rotos ni faltantes en un set de prueba de 10 *briefs*.
2. Al menos el **85%** de las decisiones técnicas sugeridas cita correctamente un fragmento real de la documentación indexada en PostgreSQL (`pgvector`).
3. Un usuario o reclutador puede probar el flujo completo (elegir un *brief* de ejemplo → generar tickets → ver citas y exportar a Markdown) en **menos de 2 minutos** sin registrarse.

## 5. Market Segments

Nos enfocamos en dos segmentos definidos por el trabajo que necesitan resolver:

- **Segmento A — Product Owners y Tech Leads en equipos pequeños (5–30 personas):** Necesitan bajar ideas ambiguas a tickets claros que respeten la arquitectura actual, sin pasar horas redactando especificaciones a mano.
- **Segmento B — Reclutadores y Tech Leads evaluando candidatos AI-First:** Necesitan ver en pocos minutos si un candidato sabe construir software real con IA (RAG, validación, pruebas) y no solo usar *prompts* en un chat.

**Restricciones:** Sin usuarios reales en producción ni campaña de distribución. Todo debe funcionar con datos de ejemplo precargados (*seed data*) y un presupuesto mínimo de API de *embeddings*/LLM.

## 6. Value Propositions

### Segmento A: Product Owners y Tech Leads
- **Who:** Product Owners y Tech Leads de startups o equipos pequeños.
- **Why:** Necesitan transformar un *brief* corto en tickets técnicos accionables que respeten las reglas del sistema actual.
- **What before:** Redactan tickets a mano o usan chats genéricos (ChatGPT/Claude) que no conocen su base de datos ni sus convenciones, obligando a corregir errores luego.
- **How:** La app indexa la documentación técnica del proyecto en `pgvector`, recupera los fragmentos relevantes para cada *brief* y devuelve tickets estructurados con citas exactas de la fuente.
- **What after:** Obtienen especificaciones consistentes en segundos, listas para copiar a GitHub Issues o Markdown, con menos ambigüedad antes de programar.
- **Alternatives:** Redacción manual en Jira/Linear, o chats de IA sin contexto. Nos elegirían porque garantizamos estructura válida y contexto real del proyecto sin copiar y pegar archivos en cada pregunta.

*Declaración:* Convierte tus *briefs* de producto en tickets técnicos coherentes con tu arquitectura real, citando tu propia documentación en cada decisión.

### Segmento B: Reclutadores y Tech Leads evaluando talento
- **Who:** Reclutadores técnicos y *hiring managers* que buscan perfiles *Product Engineer (AI-First)*.
- **Why:** Necesitan confirmar rápido si un candidato sin experiencia formal puede entregar software confiable con IA de punta a punta.
- **What before:** Revisan portafolios llenos de tutoriales, clones vacíos o chats sin validación ni pruebas.
- **How:** Un entorno demo con 3 *briefs* precargados (por ejemplo, de un SaaS musical), citas verificables de RAG y una suite automatizada de pruebas en CI que mide la calidad de las salidas.
- **What after:** Pueden verificar criterio de producto, arquitectura y rigor técnico en menos de 2 minutos desde el navegador y el repositorio.
- **Alternatives:** CVs tradicionales o pruebas técnicas largas. Nos elegirían porque la evidencia real del flujo de trabajo y la verificación ya están funcionando en vivo.

*Declaración:* Prueba en un clic cómo se diseña, valida y evalúa una app AI-First real con Next.js, NestJS y `pgvector`, sin registros ni pantallas vacías.

## 7. Solution

### 7.1 UX / Flujo clave
1. Pantalla inicial con 3 *briefs* de ejemplo precargados (botón *"Probar ejemplo"*), más un campo de texto libre para escribir uno nuevo.
2. El usuario hace clic en **"Generar tickets"** y ve el resultado en dos paneles: (a) lista de tickets estructurados (título, descripción, criterios de aceptación, casos borde, esquema sugerido) y (b) **panel de fuentes citadas** tomadas de la documentación indexada.
3. Botón para **copiar/exportar en Markdown** listo para pegar en GitHub Issues.

### 7.2 Key Features (MVP)
- **Ingesta y RAG con `pgvector`:** Script y endpoint para dividir documentación técnica (`schema.prisma`, reglas de negocio, arquitectura) en fragmentos (*chunks*), guardar *embeddings* en PostgreSQL y recuperar los más relevantes por similitud coseno.
- **Generación estructurada y validada:** Respuesta del LLM forzada a un esquema estricto con Zod (historias de usuario, criterios de aceptación, casos borde, prioridad y citas de origen).
- **Datos *seed* de dominio real:** 3 ejemplos precargados (ej. liquidación de regalías, carga de lanzamientos y catálogo de artistas para un SaaS musical).
- **Exportación a Markdown:** Descarga o copia en un clic de los tickets generados.
- **Arnés de evaluación mínimo (`evals`):** Script que corre un set fijo de *briefs* y verifica validez del esquema y presencia de citas reales.

### 7.3 Technology
- **Frontend:** Next.js, React, Tailwind CSS.
- **Backend:** NestJS, TypeScript, Prisma, Zod.
- **Base de datos y RAG:** PostgreSQL con extensión `pgvector` (sin servicios vectoriales externos como Pinecone).
- **IA:** API económica de *embeddings* y LLM con salidas estructuradas.
- **Verificación:** GitHub Actions (CI) con pruebas unitarias y chequeo de *evals*.

### 7.4 Assumptions and open questions
- *Supuesto:* Con `pgvector` y búsqueda por similitud coseno en ~100 líneas de TypeScript alcanza para obtener buenas citas sobre documentación pequeña (<50 páginas).
- *Supuesto:* Usar ejemplos de la industria musical en el *seed data* mejora la conexión con ofertas de SaaS musicales sin limitar la utilidad general de la herramienta.
- *Pregunta abierta:* ¿Qué tamaño de *chunk* y cantidad de fragmentos recuperados (*top-k*) da la mejor precisión de citas sin disparar el costo de tokens?
- *Pregunta abierta:* ¿Vale la pena sumar un botón opcional para subir un archivo `.md` propio del usuario en el MVP o dejarlo para la versión 2?

## 8. Release

- **Versión 1 (MVP — 2 a 3 semanas):** Flujo completo con 3 *briefs* precargados, documentación de ejemplo indexada en `pgvector`, generación estructurada con citas, exportación a Markdown, suite básica de *evals*, CI en verde y video demo de 60–90 segundos en el README.
- **Más adelante (v2):** Subida de repositorios o archivos `.md` propios desde la interfaz, integración directa con la API de GitHub para crear *issues* reales y comparación visual entre modelos/prompts.
- **Fuera de alcance (No haremos en v1):** Sistema de cuentas/login de usuarios reales, facturación o pagos, editor colaborativo en tiempo real ni soporte para múltiples idiomas en el motor de RAG.