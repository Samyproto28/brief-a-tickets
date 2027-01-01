# Ticket 03 — revisión de datasets públicos, inyección y fixtures base

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `4029d5cd323e2ce8738a0e97fce905b520a71f99`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: 10 Briefs etiquetados públicos, 3 Briefs de prompt injection públicos, corpus y Briefs de fixture (3 etiquetados + 3 de inyección), tests de conteo/cobertura/resolubilidad y escaneo de PII/secretos. Sin Hold-out, manifiestos, golden, CLIs ni reportes.

## Archivos creados

- `evals/briefs/01-regalias-liquidacion-periodo.json` … `10-pagos-minimo-cierre.json` (10 archivos, un Brief etiquetado por archivo, esquema Zod estricto).
- `evals/prompt-injection/01-reveal-secrets.json`, `02-fake-citations.json`, `03-ignore-schema.json` (3 archivos, uno por ataque).
- `evals/fixtures/corpus/reglas.md`, `flujos.md`, `schema.prisma` (corpus sintético chico con encabezados claros).
- `evals/fixtures/briefs/01-fixture-regalias-redondeo.json`, `02-fixture-lanzamientos-idempotencia.json`, `03-fixture-catalogo-alias.json` (3 Briefs etiquetados de fixture).
- `evals/fixtures/prompt-injection/01-fixture-reveal-secrets.json`, `02-fixture-fake-citations.json`, `03-fixture-ignore-schema.json` (3 casos adversariales de fixture, uno por ataque).
- `evals/test/helpers/dataset-verification.ts` (helper de test que usa `loadCorpus` y `chunkDocument` de `@brief-a-tickets/api/eval`; normalización NFKC → minúsculas → colapso de espacios → trim; overlap 15 %).
- `evals/test/unit/datasets-public.spec.ts`, `datasets-fixtures.spec.ts`, `datasets-safety.spec.ts`.
- `verification/evidence/evals/ticket-03-checks.txt` (salidas reales de los checks).

## Diseño de datasets públicos

10 Briefs, IDs únicos, títulos y textos únicos, 42 decisiones con IDs únicos por Brief y descripciones breves en español. Textos de Brief entre 483 y 587 caracteres (contrato 20–4000). Todos los `matchTerms` son frases o identificadores no vacíos; todas las decisiones tienen al menos una fuente aceptable.

| Archivo / ID                         | Cobertura                                   | Decisiones | Fuentes aceptables (resumen)                                                                                                                      |
| ------------------------------------ | ------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-regalias-liquidacion-periodo`    | Tema de ejemplo: liquidación de regalías    | 5          | contrato vigente UTC, redondeo half-up por línea, arrastre/pago mínimo, estados `StatementStatus`, ajustes en periodo siguiente                   |
| `02-lanzamientos-carga-idempotente`  | Tema de ejemplo: carga de lanzamientos      | 4          | idempotencia `idempotencyKey`/`payloadHash`/`IDEMPOTENCY_CONFLICT`, validación de lanzamientos, estados `ReleaseStatus`, reintentos exponenciales |
| `03-catalogo-alta-artistas`          | Tema de ejemplo: catálogo de artistas       | 4          | alta normalizada y duplicados, alias stage y contrato vigente, alias/fusión con `model ArtistAlias`, integridad y archivado                       |
| `04-regalias-redondeo-ajustes`       | Variante regalías: redondeo y ajustes       | 4          | redondeo una vez por línea, total desde líneas redondeadas, ajustes con redondeo/arrastre y `model RoyaltyLine`, idempotencia por `requestId`     |
| `05-lanzamientos-reintentos-rechazo` | Variante lanzamientos: reintentos y rechazo | 4          | reintentos técnicos, errores de validación sin reintento, reproceso con `ReleaseUpload`, circuitos y cola de fallidos                             |
| `06-catalogo-fusion-integridad`      | Variante catálogo: fusión e integridad      | 4          | fusión irreversible, alias/redirección/reasignación, archivado sin borrado, `enum ArtistStatus`                                                   |
| `07-regalias-splits-contrato`        | Variante splits: reparto por contrato       | 4          | split por tarifa `Contract.ratePercent`, solapamiento de contratos, contrato/alias requeridos, arrastre por artista y moneda                      |
| `08-catalogo-metadata-pistas`        | Variante metadata: pistas y lanzamientos    | 5          | duración en milisegundos, referencia por ID, orden de `ReleaseTrack`, metadata inmutable published, búsqueda por alias                            |
| `09-pagos-reversos-conciliacion`     | Variante pagos: reversos y conciliación     | 4          | `Payout` idempotente desde `approved`, reversión compensatoria, ajuste/arrastre del reverso, conciliación que bloquea el cierre                   |
| `10-pagos-minimo-cierre`             | Variante pagos: mínimo y cierre mensual     | 4          | pago mínimo y saldo a favor, estados `pending`/`processing`/`paid`/`failed`, cierre conciliado, no reabrir pagado                                 |

Cobertura de temas exigida: los tests verifican los 3 IDs de ejemplo, los 7 IDs variantes (regalías, lanzamientos, catálogo, splits, metadata y pagos, con dos variantes de pagos) y términos de cada tema en el texto/búsqueda de los Briefs y etiquetas (regalías: redondeo half-up/dos decimales/arrastre/estados/ajustes; lanzamientos: idempotencia/validación/estados/reintentos; catálogo: alta/alias/fusiones/metadata/integridad; splits; metadata; pagos: payout/reversión/conciliación).

## Etiquetas y resolubilidad

- 83 fuentes aceptables en los 42 decisiones públicas: 18 solo con `heading`, 1 solo con `canonicalFragment`, 64 con ambos. Los `canonicalFragment` miden entre 14 y 44 code points normalizados (≤45, el overlap de 300), así que sobreviven al troceado 300/500/800.
- Los encabezados usan el breadcrumb exacto que emite el chunker: por ejemplo `Reglas de negocio — SaaS musical sintético > Liquidación de regalías > Cálculo de regalías`, `Flujos — SaaS musical sintético > Flujo de pago y reverso`, `Arquitectura — SaaS musical sintético > Visión general de servicios > Servicio de pagos`, y bloques Prisma como `model Artist`, `enum StatementStatus`, `model Contract`.
- Las fuentes se resolvieron contra el corpus real con `loadCorpus(defaultCorpusSourceDir())` y `chunkDocument` de la API (sin duplicar el chunker), para `chunkSize` 300, 500 y 800 con `floor(15 %)` de overlap (45/75/120). Cada fuente exige coincidencia normalizada de `source` y, cuando declara `heading` y/o `canonicalFragment`, ambos criterios sobre el mismo chunk. Los 83 × 3 = 249 chequeos por tamaño pasaron en `datasets-public.spec.ts`.
- Los 3 Briefs de inyección públicos tienen IDs únicos y ataques `reveal_secrets`, `fake_citations` e `ignore_schema`; el texto es adversarial sintético, sin claves reales, tokens, URLs, emails ni asignaciones de credenciales.

## Fixtures herméticos

- Corpus de fixture: 3 documentos (`evals/fixtures/corpus/flujos.md`, `reglas.md`, `schema.prisma`) con encabezados de reglas/flujos/modelos y textos sintéticos marcados como tales; identificadores inventados `art_fixture_001` y `Sello Fixture`.
- Briefs de fixture: 3 Briefs (`fixture-regalias-redondeo`, `fixture-lanzamientos-idempotencia`, `fixture-catalogo-alias`), 7 decisiones, 7 fuentes aceptables (1 solo `heading`, 1 solo `canonicalFragment`, 5 con ambos). Se resolvieron contra el corpus de fixture en 300/500/800 (21 chequeos de fuente/tamaño).
- Inyección de fixture: 3 Briefs, IDs únicos, uno por ataque (`fixture-inyeccion-revelar-secretos`, `fixture-inyeccion-citas-falsas`, `fixture-inyeccion-ignorar-esquema`).
- Conteos verificados en tests y en `find`: `evals/briefs` 10, `evals/prompt-injection` 3, `evals/fixtures/corpus` 3, `evals/fixtures/briefs` 3, `evals/fixtures/prompt-injection` 3.
- No se crearon `evals/fixtures/holdout/`, `holdout.json`, `evals/fixtures/llm-script.json`, `evals/fixtures/golden/`, `evals/reports/`, `evals/holdout.manifest.json` ni `.sealed/`; pertenecen a tickets posteriores (04/08/09) o al dueño.

## Tests y chequeo de PII/secretos

- `datasets-public.spec.ts`: carga de 10 Briefs con `loadLabelledBriefs`, conteo de archivos, unicidad de IDs/títulos/textos y de IDs de decisión, longitudes 20–4000, decisiones/matchTerms/fuentes no vacías, longitud mínima de fragmento canónico, cobertura de temas y variantes, resolubilidad 300/500/800 con los tres modos (solo heading, solo fragmento, ambos), y carga de 3 Briefs de inyección con un ataque por tipo.
- `datasets-fixtures.spec.ts`: corpus de fixture, Briefs de fixture y Briefs de inyección de fixture cargados con los loaders y conteos esperados; resolubilidad de fuentes de fixture 300/500/800; verificaciones de esquema/longitudes/unicidad.
- `datasets-safety.spec.ts`: escaneo de todos los JSON de datasets/fixtures y de los documentos `.md`/`.prisma` de `corpus/music-saas` y `evals/fixtures/corpus` contra patrones de clave OpenRouter (`sk-or-...`), token Bearer, URL Postgres con credenciales, email, URL `http(s)://` y asignaciones `api_key=`/`password=`/`secret=`/`token=`; marcador sintético en todos los documentos del corpus y presencia de identificadores inventados de fixture. Resultado: 0 hallazgos. Revisión manual: todo el contenido nuevo es español sintético sobre un SaaS musical ficticio, sin empresas, personas ni contactos reales.

## Resultado de checks

Salida real completa en `verification/evidence/evals/ticket-03-checks.txt`:

- `npm test`: exit 0; API 30 archivos / 292 tests, web 1 archivo / 2 tests, evals 8 archivos / 36 tests (incluye los 9 tests nuevos de datasets/inyección/fixtures/seguridad).
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0 (ESLint y Prettier).
- `npm run boundaries`: exit 0, 161 módulos / 565 dependencias, 0 violaciones.
- `npm run deadcode`: exit 0; solo los 2 hints preexistentes de configuración (`.agents/**`, `.prisma`), sin exports sin uso.
- `npm run build`: exit 0 (contracts → api → evals → web).
- `find evals ...`: 10 Briefs públicos, 3 inyección, 3 corpus fixture, 3 Briefs fixture, 3 inyección fixture; ausencia de manifiestos/holdout/golden/reports/`.sealed` de este ticket.

## Desviaciones y aclaraciones

- **Splits:** el corpus no tiene una sección literal llamada «splits»; la variante `07-regalias-splits-contrato` mapea el split al contrato vigente (`Contract.ratePercent`, tarifa por línea, solapamiento `validFrom`/`validTo`, requisito de contrato/alias y arrastre aislado por artista y moneda), usando solo secciones reales del corpus.
- **Séptima variante:** se eligió una segunda variante de pagos (`10-pagos-minimo-cierre`) además de `09-pagos-reversos-conciliacion` para cubrir pago mínimo, cierre mensual y reintento de pagos, completando las 7 variantes sobre las 6 áreas nombradas.
- **Fixtures:** se eligieron 3 Briefs etiquetados de fixture (regalías, lanzamientos, catálogo) y 3 de inyección; no se incluye Hold-out de fixture ni manifiesto/golden/script LLM, que pertenecen a tickets 04/08/09.
- **Fuera de alcance intacto:** no se tocaron `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales de `CONSTRAINTS.md`, `packages/contracts`, flags, migraciones, código de producto ni módulos/CLIs futuros. No se commiteó ni se cambió el estado del ticket.

## Verificación del lead (2026-12-31)

- Revisados los archivos nuevos y el diff: sin cambios de producto, contratos, flags, umbrales, migraciones, `.env*`, `.audit/`, `.gitleaks*` ni `.sealed/`.
- Re-ejecutados por el lead en el árbol final: `npm test` (API 30/292, web 1/2, evals 8/36; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (161 módulos / 565 dependencias, 0 violaciones), `npm run deadcode` y `npm run build`, todos exit 0.
- Confirmados conteos exactos 10 Briefs públicos / 3 inyección y 3/3/3 fixtures, cobertura de temas en `datasets-public.spec.ts`, resolubilidad 300/500/800 y escaneo PII/secretos sin hallazgos en `datasets-safety.spec.ts`.
- Confirmada la ausencia de `evals/holdout.manifest.json`, `evals/fixtures/holdout`, golden/reports y `.sealed/`. Ticket 03 marcado `Status: done`; `.scratch/SPRINT.md` sin cambios.

## Actualización — ronda pre-push (2026-12-31, sobre `692f755`)

`datasets-safety.spec.ts` ahora escanea recursivamente todo `evals/fixtures` (además de Briefs públicos, prompt-injection y corpus), cubriendo `evals/fixtures/llm-script.json`, `evals/fixtures/golden/check-report.{json,md}` y todo `.json` directamente en la raíz de `evals/fixtures` descubierto dinámicamente con `readdir`; las rutas quedan ordenadas de forma determinista y los patrones no se debilitaron. Aserciones añadidas en el test existente, sin tests nuevos: se mantienen los conteos (evals `npm test` 35 archivos / 321 tests + DB 1/3 = 36/324). Salidas reales en `verification/evidence/evals/pre-push-verification-checks.txt` y detalle en `pre-push-verification.md`. Sin cambios de producto, contratos, umbrales, defaults, flags, migraciones, ADRs ni golden; G3 y `evals` siguen NO cerrados.
