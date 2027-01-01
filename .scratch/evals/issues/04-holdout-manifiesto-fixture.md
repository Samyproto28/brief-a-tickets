# 04: Hold-out sellado: preflight SHA-256, manifiesto atómico y Hold-out de fixture

**What to build:** Se implementa el esquema estricto del documento de Hold-out con versión y exactamente 3 Briefs etiquetados con el mismo formato que los públicos, y el manifiesto exacto con conteo 3 y SHA-256 hexadecimal en minúsculas de 64 caracteres calculado sobre los bytes crudos del archivo sin parsear, normalizar, re-serializar ni cambiar finales de línea. El preflight verifica existencia, lectura, manifiesto válido, hash coincidente, esquema, exactamente 3 Briefs, IDs únicos y etiquetas antes de cualquier acceso a base o proveedor, y falla cerrado con errores saneados sin contenido del Hold-out ni credenciales. El comando de escritura genera el manifiesto de forma atómica solo si el archivo sellado existe y valida; el comando de verificación lo compara. Se agregan el Hold-out de fixture y su manifiesto de fixture versionados para pruebas herméticas. No se crea ni versiona `evals/holdout.manifest.json` con placeholders, no se crea `.sealed/holdout.json` y los tests no leen el Hold-out real.

**Blocked by:** 03 — Datasets públicos: 10 Briefs etiquetados, 3 de prompt injection y fixtures base.

Status: done

- [x] El manifiesto tiene solo `{ count: 3, sha256 }`, el hash se calcula sobre bytes crudos y el documento de Hold-out exige exactamente 3 Briefs etiquetados con IDs únicos y sin campos extra.
- [x] El preflight rechaza archivo ausente, manifiesto ausente/inválido, conteo incorrecto, hash incorrecto, campos extra, etiquetas vacías, IDs duplicados y cantidad distinta de 3, sin tocar DB ni proveedor y sin exponer contenido.
- [x] El comando de escritura es atómico y solo escribe tras validar; el de verificación acepta el archivo válido y rechaza manipulados; ambos comandos raíz están disponibles sin depender del Hold-out real.
- [x] Existen Hold-out y manifiesto de fixture versionados para el chequeo hermético; no existe manifiesto real placeholder y los tests no leen `.sealed/`.
- [x] Guardrail/evidencia: `npm test` con positivos/negativos de manifiesto, hash, atomicidad y errores saneados; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salida real de `npm test`, `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en `verification/evidence/evals/ticket-04-checks.txt`; revisión de preflight, manifiesto y fixtures en `verification/evidence/evals/ticket-04-review.md`.

**Nota de cierre (2026-12-31):** implementado y verificado en `slice/evals`; `verifyHoldoutFiles` con hash SHA-256 sobre bytes crudos (`90cc3db9548cf4d27afba3b3dc94d04b92581134ce68da4146f02805bff50c4e` para el fixture de 5235 bytes), escritura atómica y scripts raíz `evals:holdout:write`/`evals:holdout:verify`; evals 10 archivos / 59 tests verdes; sin manifiesto real ni `.sealed/`.
