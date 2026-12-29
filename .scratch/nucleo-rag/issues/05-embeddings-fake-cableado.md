# 05: Embeddings falsos, selección de proveedor y carga perezosa sin modelo en salud

**What to build:** Se completa el puerto `EmbeddingsProvider` con un proveedor falso determinista sin red que vectoriza por hash de tokens en 384 dimensiones y normaliza L2, con las operaciones separadas de consulta y documentos. La factoría selecciona `fake` o `local` según la configuración validada, sin fallback automático entre proveedores, y la composición HTTP permite inyectar proveedor y loader en tests. Se completan las pruebas herméticas del adapter local con un runtime simulado para verificar prefijos E5 `query:`/`passage:`, dimensión 384, valores finitos, carga perezosa única con promesa singleton, timeout de inferencia con error tipado, artefacto ausente o corrupto y hash inválido sin descarga ni red. Con `APP_ENV=local` y `EMBEDDINGS_PROVIDER=local`, el arranque, `GET /api/status` y `GET /health` no invocan al loader ni leen la caché del modelo: en hermético, `/api/status` responde 200 y `/health` responde 503 genérico si la base es inalcanzable; con base real, `/health` responde 200 sin cargar el modelo.

**Blocked by:** 01 — Spike y benchmark bloqueante del modelo local y su artefacto; 02 — Contratos estrictos, errores tipados y configuración validada.

Status: ready-for-agent

- [ ] El proveedor falso devuelve vectores deterministas de 384 dimensiones, no nulos y normalizados L2, sin red ni estado externo.
- [ ] La factoría selecciona `fake|local` sin fallback y la composición acepta inyección para tests.
- [ ] El adapter local maneja prefijos E5, dimensión, finitud, carga perezosa singleton, timeout, y artefacto ausente/corrupto o hash inválido como error tipado sin descarga.
- [ ] `/health` y `/api/status` con `EMBEDDINGS_PROVIDER=local` no cargan el modelo ni acceden al artefacto.
- [ ] Guardrail/evidencia: `npm test` con tests del proveedor falso, adapter local simulado y HTTP perezoso (`/api/status` 200, `/health` 503 genérico en hermético, loader nunca llamado); `npm run test:db` con `/health` 200 y loader nunca llamado; `npm run typecheck`, `npm run lint`, `npm run boundaries`, `npm run deadcode` y `npm run build` en verde.

**Evidencia de done:** Salidas reales de `npm test`, `npm run test:db` y checks canónicos en verde, con la caché del modelo ausente o inaccesible en las pruebas herméticas.
