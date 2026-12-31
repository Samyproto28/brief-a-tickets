# Ticket 04 — revisión de Hold-out, manifiesto y fixture

Fecha: 2026-12-31
Rama: `slice/evals`
Base HEAD: `f142c09`
Estado del árbol: cambios sin commitear sobre el base; el lead revisa, verifica y commitea.
Alcance: schemas estrictos de Hold-out y manifiesto, SHA-256 sobre bytes crudos, preflight con errores saneados, escritura atómica del manifiesto, CLI `write`/`verify` con scripts raíz, Hold-out y manifiesto de fixture versionados y tests herméticos. Sin tocar `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, código de producto ni tickets futuros.

## Archivos creados y modificados

- `evals/src/datasets/schemas.ts`: agrega `holdoutDocumentSchema`, `holdoutManifestSchema` y tipos `HoldoutDocument`/`HoldoutManifest` con `.strict()`, versión `1`, exactamente 3 Briefs etiquetados y manifiesto `{ count: 3, sha256: 64 hex minúsculas }`.
- `evals/src/datasets/holdout.ts`: SHA-256 sobre bytes crudos, preflight `verifyHoldoutFiles`, escritura atómica `writeHoldoutManifest`, `HoldoutValidationError` con códigos finitos y mensajes estáticos.
- `evals/src/datasets/index.ts`: reexporta schemas, tipos, constantes, error y funciones de Hold-out.
- `evals/src/cli/holdout-manifest.ts`: entrypoint compilado con subcomandos `write|verify` y funciones exportadas `runHoldoutWriteCli`/`runHoldoutVerifyCli`.
- `evals/package.json`: scripts `holdout:write` y `holdout:verify` hacia `node dist/cli/holdout-manifest.js write|verify`.
- `package.json`: scripts raíz `evals:holdout:write` y `evals:holdout:verify` que delegan en el workspace con argumentos.
- `knip.json`: agrega `src/cli/holdout-manifest.ts` como entry del workspace `evals`.
- `evals/fixtures/holdout/holdout.json`: Hold-out de fixture versionado, sintético, `schemaVersion: 1`, 3 Briefs etiquetados completos (7 decisiones, IDs únicos).
- `evals/fixtures/holdout/holdout.manifest.json`: manifiesto de fixture exacto `{ "count": 3, "sha256": "90cc3db9548cf4d27afba3b3dc94d04b92581134ce68da4146f02805bff50c4e" }`.
- `evals/test/unit/datasets-schemas.spec.ts`: positivos/negativos de los schemas de Hold-out y manifiesto.
- `evals/test/unit/holdout.spec.ts`: fixture, SHA sobre bytes crudos, preflight positivo/negativo, errores saneados, escritura atómica, fallas de escritura, archivo manipulado y resolubilidad de fuentes 300/500/800.
- `evals/test/unit/holdout-cli.spec.ts`: strictness de argumentos, exit codes, salida saneada, éxito con manifiesto temporal, fallo seguro y fixture.
- `evals/test/unit/datasets-safety.spec.ts`: incluye `evals/fixtures/holdout/` en el escaneo de PII/patrones de secretos.
- `verification/evidence/evals/ticket-04-checks.txt`: salidas reales de los checks canónicos, smoke de CLI/scripts, hash de fixture y chequeos de ausencia.

## Diseño y formas

### Schemas

- `holdoutDocumentSchema`: `{ schemaVersion: z.literal(1), briefs: z.array(labelledBriefSchema).length(3) }.strict()`. Reutiliza el mismo `labelledBriefSchema` público, con decisiones, términos, fuentes aceptables y fragmento canónico ≥12 code points normalizados; cualquier campo extra o Brief sin etiquetas falla.
- `holdoutManifestSchema`: `{ count: z.literal(3), sha256: /^[0-9a-f]{64}$/ }.strict()`; rechaza mayúsculas, longitudes distintas de 64, no hex y campos extra.
- Tipos exportados: `HoldoutDocument`, `HoldoutManifest`.

### SHA-256 y preflight (`verifyHoldoutFiles`)

- Hash oficial: `createHash("sha256").update(Buffer).digest("hex")` sobre los bytes leídos con `readFile`, sin decodificar, parsear, normalizar, re-serializar ni convertir finales de línea. El test de sensibilidad compara LF con newline, LF sin newline, CRLF y JSON compacto: los cuatro hashes difieren, cada manifiesto coincide con el hash de sus bytes crudos y todos verifican.
- Orden de preflight: resolver rutas ancladas al repo → leer bytes del Hold-out → leer bytes del manifiesto → decodificar UTF-8 fatal y parsear manifiesto → validar conteo/schema estricto del manifiesto → comparar SHA-256 crudo → decodificar UTF-8 fatal y parsear Hold-out → validar conteo/schema estricto → verificar IDs de Brief únicos y IDs de decisión únicos por Brief → devolver Briefs validados en el orden del archivo (necesario para alias `holdout-01..03`).
- Devuelve solo `readonly LabelledBrief[]` tras validar todo. No toca DB, proveedor ni `.sealed/`; el path del Hold-out solo se lee si el caller lo pasa explícitamente.

### Errores tipados y saneados

`HoldoutValidationError` (`name: "HoldoutValidationError"`) lleva `code` finito y un mensaje estático de la tabla siguiente. Nunca incluye contenido del Hold-out, IDs, etiquetas, paths, mensajes del sistema de archivos ni credenciales; no adjunta `cause`.

| Código                          | Mensaje estático                                      |
| ------------------------------- | ----------------------------------------------------- |
| `invalid_path`                  | Holdout path is invalid                               |
| `holdout_missing`               | Holdout file is missing                               |
| `holdout_not_file`              | Holdout path is not a file                            |
| `holdout_unreadable`            | Holdout file is unreadable                            |
| `holdout_invalid_encoding`      | Holdout file is not valid UTF-8                       |
| `holdout_invalid_json`          | Holdout file is not valid JSON                        |
| `holdout_wrong_count`           | Holdout document must contain exactly 3 briefs        |
| `holdout_invalid_schema`        | Holdout document does not match the expected schema   |
| `holdout_duplicate_brief_id`    | Holdout document contains duplicate brief identifiers |
| `holdout_duplicate_decision_id` | Holdout brief contains duplicate decision identifiers |
| `manifest_missing`              | Holdout manifest is missing                           |
| `manifest_not_file`             | Holdout manifest path is not a file                   |
| `manifest_unreadable`           | Holdout manifest is unreadable                        |
| `manifest_invalid_encoding`     | Holdout manifest is not valid UTF-8                   |
| `manifest_invalid_json`         | Holdout manifest is not valid JSON                    |
| `manifest_wrong_count`          | Holdout manifest count must be 3                      |
| `manifest_invalid_schema`       | Holdout manifest does not match the expected schema   |
| `manifest_hash_mismatch`        | Holdout file hash does not match the manifest         |
| `manifest_write_failed`         | Holdout manifest could not be written                 |

- El conteo incorrecto del documento (briefs distinto de 3) y del manifiesto (`count` numérico distinto de 3) se clasifican con códigos específicos antes del parse estricto; el resto de violaciones de esquema/etiquetas vacías cae en `holdout_invalid_schema` o `manifest_invalid_schema`.
- Los errores de filesystem se mapean por código (`ENOENT`, `EISDIR`/`ENOTDIR`, resto) sin copiar el mensaje original.

### Escritura atómica (`writeHoldoutManifest`)

- Valida existencia, lectura, JSON, schema estricto, exactamente 3 Briefs, IDs únicos y etiquetas antes de tocar el manifiesto.
- Calcula el hash sobre los mismos bytes crudos ya leídos y escribe `{ count, sha256 }` con `JSON.stringify(..., null, 2) + "\n"` en un temporal oculto dentro del mismo directorio (`open(..., "wx")` → `writeFile` → `sync` → `close` → `rename`) y lo limpia con `unlink` best-effort ante cualquier fallo. No deja temporales en éxito ni en fallo.
- Acepta `manifestPath` opcional para fixtures/tests; por defecto usa `holdoutManifestPath()` (`evals/holdout.manifest.json`). No se creó ni se tocó el manifiesto real.

### CLI y scripts

- `evals/src/cli/holdout-manifest.ts` despacha `write` y `verify`; ambos aceptan estrictamente exactamente dos argumentos `--holdout <path>` (rechazan ausencia, duplicados, flags desconocidos, posicionales, `--holdout=valor`, valores vacíos/con espacios/null/con guion inicial).
- `runHoldoutWriteCli`/`runHoldoutVerifyCli` aceptan opciones inyectables para tests (`manifestPath`, `stdout`, `stderr`), sin exponer flags CLI extra. El binario real usa el manifiesto real por defecto.
- `write` imprime solo `{"count":3,"sha256":"..."}`; `verify` imprime `Holdout manifest verified`; ambos sin contenido del Hold-out. En fallo escriben solo `holdout error [<code>]: <mensaje estático>` en stderr y devuelven exit code 1; comandos inválidos usan `invalid_command`/`invalid_arguments` con mensaje estático; errores inesperados usan `unexpected_failure` genérico.
- Scripts workspace: `holdout:write` y `holdout:verify` → `node dist/cli/holdout-manifest.js write|verify`. Scripts raíz: `evals:holdout:write` y `evals:holdout:verify` → `npm run ... -w @brief-a-tickets/evals --`, con forwarding de argumentos verificado en la evidencia.

### Fixture

- `evals/fixtures/holdout/holdout.json` (5235 bytes): 3 Briefs sintéticos únicos (`holdout-fixture-regalias-redondeo`, `holdout-fixture-lanzamientos-idempotencia`, `holdout-fixture-catalogo-alias-pago`), 7 decisiones con IDs únicos por Brief, términos y fuentes no vacíos; fuentes contra `evals/fixtures/corpus` resueltas en chunk 300/500/800 con overlap 15 % (heading, fragmento canónico y ambos).
- Hash SHA-256 de los bytes exactos del fixture: `90cc3db9548cf4d27afba3b3dc94d04b92581134ce68da4146f02805bff50c4e`; manifiesto de fixture `{ "count": 3, "sha256": "90cc3db9548cf4d27afba3b3dc94d04b92581134ce68da4146f02805bff50c4e" }`.
- Escaneo de PII/secretos incluye `evals/fixtures/holdout/`; 0 hallazgos.
- No existe `evals/holdout.manifest.json`, no existe `.sealed/` ni `.sealed/holdout.json`; `grep -rn "\.sealed" evals/src evals/test` no tiene coincidencias.

## Tests y verificaciones

- `evals/test/unit/datasets-schemas.spec.ts`: schema de Hold-out y manifiesto positivos; campos extra en documento/Brief/decisión/fuente/manifiesto; versión incorrecta; conteos 0/2/4 y manifiesto 2/4; etiquetas vacías/retenciones inválidas/fragmento canónico corto; sha256 mayúscula/longitud/no hex; Brief sin etiquetas.
- `evals/test/unit/holdout.spec.ts`: fixture verificado y orden preservado; resolubilidad 300/500/800; paths relativos al repo independientes de cwd; hashes crudos LF/LF sin newline/CRLF/compacto distintos; faltante/no archivo/ilegible/UTF-8 inválido/JSON inválido de Hold-out y manifiesto; paths inválidos; manifiesto con conteo/schema/hash inválidos; Hold-out con versión/campos extra/conteo/etiquetas/IDs duplicados; errores sin sentinelas ni paths; verify rechaza archivo manipulado y acepta al restaurar; escritura atómica reemplaza manifiesto y no deja temporales; Hold-out inválido no sobrescribe target; fallo de target (directorio o directorio padre faltante) limpia temporales.
- `evals/test/unit/holdout-cli.spec.ts`: write/verify positivos con manifiesto temporal inyectado y fixture; salida solo manifiesto/estático; argumentos inválidos antes de tocar archivos para ambos comandos; contenido inválido no sobrescribe target; verify rechaza manipulación y manifiesto ausente con exit 1 y stderr saneado.
- Evidencia real completa en `verification/evidence/evals/ticket-04-checks.txt`: `npm test` exit 0 (API 30 archivos/292 tests, web 1/2, evals 10 archivos/59 tests), `npm run typecheck` exit 0, `npm run lint` exit 0, `npm run boundaries` exit 0 (165 módulos/592 dependencias, 0 violaciones), `npm run deadcode` exit 0 (solo 2 hints preexistentes), `npm run build` exit 0.
- Smoke compilado con manifiesto temporal inyectado: `writeExit: 0`, `verifyExit: 0`, imprime solo manifiesto y `Holdout manifest verified`; manifiesto real intacto.
- Smoke de scripts raíz: `npm run evals:holdout:verify -- --holdout evals/fixtures/holdout/holdout.json` falla con `manifest_missing` y exit 1 (esperado: manifiesto real ausente); `npm run evals:holdout:write -- --holdout .sealed/holdout.json` falla con `holdout_missing` y exit 1 (esperado: archivo sellado ausente). Ambos confirman existencia y forwarding de argumentos sin tocar archivos prohibidos.

## Desviaciones, aclaraciones y puntos para el lead

- **Conteo distinto de 3:** el schema ya usa `.length(3)`/`z.literal(3)`; para dar códigos distinguibles se inspecciona el JSON parseado antes del schema y se emite `holdout_wrong_count`/`manifest_wrong_count` cuando corresponde. El resto de fallas de esquema usa `*_invalid_schema`.
- **Etiquetas solo con espacios:** el schema de arquitectura usa `z.string().min(1)` sin `trim()` (igual que los Briefs públicos). Los tests cubren strings vacíos, arrays vacíos y ausencia de etiquetas; si el lead quiere rechazar además etiquetas whitespace-only, sería un cambio del schema compartido con los públicos.
- **Verify helper:** la comparación manifiesto-vs-archivo y la validación del Hold-out están en `verifyHoldoutFiles`; el CLI `verify` llama a esa función. No se agregó un helper exportado solo de manifiesto para no ampliar la superficie sin uso.
- **`--holdout=valor`:** se rechaza por strictness; solo se acepta la forma `--holdout <path>` documentada en la arquitectura.
- **Salida npm en fallos de scripts raíz:** el wrapper de npm imprime sus líneas de ciclo de vida (workspace y comando) al fallar; el CLI imprime únicamente código/mensaje estático y nunca contenido, IDs, etiquetas ni credenciales. La línea de comando puede contener el path indicado por el operador (`.sealed/holdout.json`), que no es contenido del Hold-out.
- **Smoke positivo del binario:** el binario real no acepta override de manifiesto (solo `--holdout`), así que el positivo compilado se probó llamando a las funciones exportadas con manifiesto temporal; el binario se probó con fallos seguros, comando inválido y scripts raíz. El archivo real `evals/holdout.manifest.json` permanece ausente.
- **Orden de lectura:** si faltan ambos archivos, `verifyHoldoutFiles` reporta `holdout_missing` porque lee primero el Hold-out; si el Hold-out existe y falta el manifiesto, reporta `manifest_missing`.
- **Fuera de alcance intacto:** no se tocaron `.env*`, `.audit/`, `scripts/w2-deploy-wizard.sh`, `.gitleaks*`, `.sealed/`, umbrales, flags, migraciones, contracts ni código de producto. No se commiteó ni se actualizó el estado del ticket ni `.scratch/SPRINT.md`.

## Verificación del lead (2026-12-31)

- Revisados `holdout.ts`, `cli/holdout-manifest.ts`, schemas, scripts y tests contra `.scratch/evals/architecture.md`: preflight valida bytes crudos, manifiesto `{count:3, sha256}` y Hold-out estricto/3 Briefs/IDs únicos antes de devolver datos; errores saneados con códigos finitos; escritura atómica con temporal + rename; CLI estricto `--holdout <path>`; scripts raíz con forwarding de argumentos.
- Re-ejecutados por el lead en el árbol final: `npm test` (API 30/292, web 1/2, evals 10/59; exit 0), `npm run typecheck`, `npm run lint`, `npm run boundaries` (165 módulos / 592 dependencias, 0 violaciones), `npm run deadcode` y `npm run build`, todos exit 0.
- Verificado por el lead `sha256sum evals/fixtures/holdout/holdout.json` = `90cc3db9548cf4d27afba3b3dc94d04b92581134ce68da4146f02805bff50c4e`, coincidente con `evals/fixtures/holdout/holdout.manifest.json`; `evals/holdout.manifest.json` y `.sealed/` ausentes; `grep` de `.sealed` en `evals/src` y `evals/test` sin coincidencias.
- Se acepta `z.string().min(1)` para etiquetas (igual que el schema público de Briefs); strings vacíos, arrays vacíos y campos faltantes se rechazan. Ticket 04 marcado `Status: done`; `.scratch/SPRINT.md` sin cambios.

## Actualización — ronda pre-push (2026-12-31, sobre `692f755`)

`datasets-safety.spec.ts` ahora escanea recursivamente todo `evals/fixtures` (incluido `holdout/` y también `llm-script.json`, `golden/check-report.{json,md}` y todo `.json` de la raíz del directorio descubierto con `readdir`), además de Briefs públicos, prompt-injection y corpus; los patrones de secretos/PII no se debilitaron. Aserciones añadidas en el test existente sin tests nuevos (conteos evals `npm test` 35 archivos / 321 tests + DB 1/3 = 36/324). Salidas reales en `verification/evidence/evals/pre-push-verification-checks.txt` y detalle en `pre-push-verification.md`. Sin cambios de producto, contratos, umbrales, defaults, flags, migraciones, ADRs ni golden; G3 y `evals` siguen NO cerrados.
