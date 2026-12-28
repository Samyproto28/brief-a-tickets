# ADR-0005: Repo público, licencia MIT y convenciones de idioma

- Estado: aceptada
- Fecha: 28-dic-2026
- Slice: `fundaciones`

## Contexto

Brief a Tickets Técnicos es una pieza de portafolio para roles de Product Engineer (AI-First) y, a la vez, un producto desplegado. Los reclutadores y Tech Leads tienen que poder revisar el código, el historial, las decisiones y las pruebas sin pedir acceso.

El proyecto lo mantiene una sola persona, sin segundo revisor humano. El repo público agrega riesgo de cadena de suministro y hace visibles los errores de seguridad. El proceso de trabajo ya vive en archivos markdown locales y el dueño trabaja en español.

## Decisión

- El repositorio es público en GitHub con el nombre `brief-a-tickets`, en la cuenta personal del dueño. La URL real se registra en W1 en un archivo de entorno ignorado y se publica en el README al lanzar.
- La licencia es MIT. El archivo `LICENSE` en la raíz usa el año 2026 y el titular "Brief a Tickets contributors". No incluye datos personales del dueño.
- El tracker de issues es local en markdown bajo `.scratch/`. Cada slice tiene `spec.md`, `architecture.md` e `issues/NN-slug.md`. El tablero es `.scratch/SPRINT.md`. Los estados de triage se registran como `Status:` en cada issue. GitHub se usa para PRs y CI, no como tracker principal.
- La documentación se escribe en español: `docs/prd.md`, `WORKFLOW.md`, `GLOSSARY.md`, ADRs, specs, tickets, threat model, `CONSTRAINTS.md` y `SECURITY.md`.
- El código, los identificadores, los nombres de archivos de código y los commits se escriben en inglés. Los commits de trabajo, fix y el squash merge a `main` siguen Conventional Commits en inglés, por ejemplo `feat(api): ...` o `docs(fundaciones): ...`. Los commits de merge local que integran tickets de una slice (`merge: ticket NN ...`) quedan exentos; no se reescriben y el commit final a `main` es un squash conventional.
- El reporte privado de vulnerabilidades usa el canal de GitHub Security Advisories (private vulnerability reporting). El dueño activa ese canal en W2 como paso humano. `SECURITY.md` es un borrador en `fundaciones` y se completa en `endurecimiento-demo`.
- El repo no contiene secretos ni PII. `.env*` está ignorado salvo `.env.example` con placeholders. Los fixtures, Briefs y documentos del Corpus son sintéticos.
- CI es fork-safe: corre con `permissions: contents: read` de base, sin secretos de proveedores en jobs de PR, sin `pull_request_target` y con `dependency-review` en PR. La única excepción es `pull-requests: read` (solo lectura) en `secret-scan`, porque `gitleaks-action@v3` lista los commits del PR por API y sin ese permiso falla con 403. Los checks requeridos de `main` se configuran en W2.

## Consecuencias

- Cualquier persona puede clonar, instalar y correr los checks con los comandos canónicos. El historial y las decisiones quedan auditables.
- La licencia MIT permite reutilizar el código con atribución. Cualquier contribución entra bajo la misma licencia.
- Un repo público expone todo el historial. Un secreto commiteado queda comprometido aunque se borre después. Las claves viven en paneles y archivos ignorados, y gitleaks, push protection y la revisión del dueño actúan como controles.
- Los PRs de forks corren sin secretos. Cualquier workflow futuro que necesite secretos tiene que separarse en un workflow manual o disparado por el dueño, como `evals:real`.
- El tracker local no muestra issues en la interfaz de GitHub. Los tickets viajan con el código y el tablero se actualiza a mano en cada gate.
- La documentación en español y el código en inglés conviven. Los términos del dominio se usan en español según `GLOSSARY.md`. Los identificadores de código se mantienen en inglés.
- Sin un segundo revisor humano, la revisión del dueño es obligatoria en cada PR. Los checks automatizados y el `@code-review` no reemplazan esa aprobación.
- El canal de reporte privado no está activo hasta que se ejecute W2. `SECURITY.md` lo declara como borrador para no afirmar controles que todavía no existen.

## Alternativas consideradas

- **Repo privado hasta el lanzamiento.** Evita exposición temprana, pero un portafolio privado no se puede verificar. El proyecto se construye en público desde el primer commit.
- **Apache 2.0 o AGPL.** Apache agrega avisos y patentes que no aportan al objetivo. AGPL restringe la reutilización en un portafolio. MIT es la licencia más simple y permisiva.
- **GitHub Issues como tracker.** Es cómodo en la interfaz, pero suma un servicio y separa las decisiones del código local. El tracker en `.scratch/` ya existe y se versiona con cada slice.
- **Documentación en inglés.** Amplía la audiencia, pero el dueño y el vocabulario del proyecto están en español. El código y los commits en inglés cubren la revisión técnica.
- **Reporte de vulnerabilidades por email público.** Expone una dirección personal y depende de un canal externo. El reporte privado de GitHub queda dentro de la plataforma y se activa en W2.
- **Sin licencia explícita.** Implica todos los derechos reservados y bloquea la reutilización. MIT aclara el permiso desde el inicio.
