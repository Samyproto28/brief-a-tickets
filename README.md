# Brief a Tickets Técnicos

Monorepo de la demo pública que transforma un Brief en Tickets técnicos con Fuentes citadas, usando un Corpus técnico sintético, PostgreSQL con `pgvector` y proveedores falsos en tests/staging. Este es el README mínimo de la slice `nucleo-rag`; el README completo de lanzamiento llega en la slice `lanzamiento`.

## Embeddings locales de costo cero

Los embeddings se generan siempre server-side con costo cero, sin claves externas:

- Runtime: `@huggingface/transformers` `3.8.1` (Apache-2.0) sobre ONNX Runtime Node CPU `onnxruntime-node` `1.21.0` (MIT). Dependencias transitivas relevantes fijadas por lockfile: `sharp` `0.35.6` (Apache-2.0) y `tar` `8.2.3` (BlueOak-1.0.0), con overrides para evitar avisos de seguridad. CI y `render.yaml` fijan `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` para usar el binario CPU incluido y no descargar binarios CUDA durante la instalación.
- Modelo: `Xenova/multilingual-e5-small`, export ONNX q8 (`onnx/model_quantized.onnx`) de 384 dimensiones, máximo 512 tokens, multilingüe con español, pooling medio y normalización L2, prefijos E5 `query: ` para consultas/Briefs y `passage: ` para documentos/Chunks. La licencia del modelo base `intfloat/multilingual-e5-small` es MIT; la conversión ONNX de `Xenova` desciende de ese modelo base.
- Revisión fijada: `761b726dd34fb83930e26aab4e9ac3899aa1fa78` de `Xenova/multilingual-e5-small`.
- Manifiesto versionado: [`apps/api/src/embeddings/local-model-manifest.ts`](apps/api/src/embeddings/local-model-manifest.ts). Fija revisión, dimensión, cuantización, licencia, tamaño y SHA-256 de cada archivo:

| Archivo                     | Bytes     | SHA-256                                                            |
| --------------------------- | --------- | ------------------------------------------------------------------ |
| `config.json`               | 658       | `cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1` |
| `onnx/model_quantized.onnx` | 118308185 | `f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193` |
| `special_tokens_map.json`   | 167       | `d05497f1da52c5e09554c0cd874037a083e1dc1b9cfd48034d1c717f1afc07a7` |
| `tokenizer.json`            | 17082730  | `0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39` |
| `tokenizer_config.json`     | 443       | `a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b` |

- Fetch explícito: `npm run embeddings:fetch -w apps/api` descarga solo esa revisión por HTTPS, rechaza redirecciones fuera de dominios de Hugging Face, verifica tamaño y SHA-256 de cada archivo y escribe de forma atómica en `apps/api/.cache/embeddings/` (caché local del workspace ignorada por git con `.cache/`). Si los archivos ya verifican, no vuelve a descargar.
- Deploy: solo el build de `api-prod` en `render.yaml` ejecuta el fetch antes del start; `api-staging` no descarga el artefacto y conserva `EMBEDDINGS_PROVIDER=fake`. `npm run build`, CI, `npm test` y el runtime no descargan el modelo.
- Runtime: el adapter local solo lee la caché del workspace, verifica presencia y SHA-256 antes de cargar el modelo y carga el pipeline de forma perezosa con promesa singleton; nunca accede a red y falla con error tipado si el artefacto falta o está corrupto. El benchmark opt-in `npm run embeddings:bench -w apps/api` ejecuta el benchmark compilado con Node sobre `dist` (`node dist/embeddings/benchmark-embeddings-model.js`, requiere `npm run build` previo y no usa `tsx`). Las mediciones reales del 2026-12-29 en Render Free están registradas en [`docs/adr/0003-openrouter-ia-y-secretos.md`](docs/adr/0003-openrouter-ia-y-secretos.md): el primer intento falló por RSS pico 447.73 MB > 400 MB; el rerun de la opción A falló ambos umbrales (`peakRssMb=422.06` MB > 400 MB y `loadAndFirstEmbeddingMs=33402.74` ms > 30000 ms); el rerun de la opción A2 con el benchmark compilado ejecutado por Node falló solo por RSS pico (`peakRssMb=408.41` MB > 400 MB y `loadAndFirstEmbeddingMs=23796.37` ms <= 30000 ms, `passed=false`, exit code 1); el rerun de la opción A3 con `graphOptimizationLevel: "basic"` falló solo por RSS pico (`peakRssMb=404.04` MB > 400 MB, 4.04 MB sobre el umbral, `vmHwmMb=404.04` MB, `processRssMb=403.21` MB, `peakRssBytes=423661568`, `baselineProcessRssMb=48.73` MB, `loadAndFirstEmbeddingMs=23083.53` ms <= 30000 ms, `passed=false`, exit code 1); la opción A4, que cambia solo `graphOptimizationLevel` de `"basic"` a `"disabled"` manteniendo los otros cinco `sessionOptions`, el mismo modelo, revisión, hashes, dimensión, contratos y umbrales, está implementada y su rerun está pendiente. La evidencia está en `verification/evidence/nucleo-rag/`.
- Límites actuales: este README y los controles de modelo corresponden al ticket 01 de `nucleo-rag`; la ingesta admin, la Generación, el verificador de citas, la inyección de prompt y la migración vectorial se implementan en tickets posteriores y no se declaran activos acá.
