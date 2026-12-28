# ADR-0002: Demo key y BYOK en dos caminos

- Estado: aceptada
- Fecha: 28-dic-2026
- Slice: `fundaciones`

## Contexto

La Demo pública tiene que permitir que un reclutador o un Product Owner pruebe el flujo completo en menos de 2 minutos sin registrarse. El PRD excluye cuentas, login y pagos para v1. A la vez, el repo es público y la clave del proyecto vive en el servidor, así que cualquier endpoint que llame a un proveedor de IA queda expuesto a abuso y a gasto no controlado.

El dueño fijó un presupuesto de API de USD 0 al mes y no cargará crédito en OpenRouter. La clave demo se acota con límites de la aplicación y con los límites de los modelos free de OpenRouter, sin crédito cargado. Si la Demo se agota o se apaga, el visitante necesita una salida que no dependa del presupuesto del proyecto.

## Decisión

Se ofrecen dos caminos para una Generación, sin registro en ninguno.

### Camino demo

Es el camino por defecto. La API usa la clave server-side `OPENROUTER_API_KEY_DEMO`, que nunca se envía al navegador ni se expone en `/api/status`. El Camino demo está protegido por cuatro controles:

- Rate limit por IP con ventana deslizante, cubeta propia (`RATE_LIMIT_DEMO_PER_10MIN=5`), respuesta 429 con `Retry-After` y código `RATE_LIMITED`.
- Tope diario de generaciones demo (`DAILY_DEMO_GENERATION_CAP=100`). Al agotarse responde 429 con código `DEMO_CAP_REACHED`.
- Tope diario de gasto (`DAILY_BUDGET_USD=1.00`) sobre LLM y embeddings. La API estima el peor costo antes de llamar al proveedor y registra el uso real después. Si el gasto acumulado supera el tope, rechaza sin llamar al proveedor.
- Kill switch `DEMO_KEY_ENABLED`, con default `false`. Apagarlo desactiva el Camino demo sin desplegar.

La clave de OpenRouter no tiene crédito cargado, así que el abuso del Camino demo no genera gasto directo y queda acotado por el rate limit, los topes diarios de generaciones, los límites de los modelos free (50 requests/día y 20/min), el manejo server-side de la clave y la rotación prevista. Los contadores diarios se guardan en PostgreSQL y sobreviven a reinicios o deploys. El rate limit en memoria es por instancia y se reinicia con el deploy.

### Camino BYOK

Es un camino opcional. El visitante pega su propia clave de OpenRouter en un campo de tipo password de la web. La clave:

- Vive solo en el estado de React de la pestaña. No se escribe en `localStorage`, `sessionStorage`, cookies ni base de datos.
- Viaja en el header `X-Visitor-LLM-Key` de esa request. La API la usa solo para la llamada al LLM de esa Generación.
- Nunca se persiste, nunca se registra en logs y nunca se devuelve en errores, URLs o respuestas. El logger con allowlist y el filtro de errores de la API ya descartan headers y detalles internos.
- Se usa solo si `BYOK_ENABLED=true`. Si llega el header con la flag apagada, la API responde 400 `BYOK_DISABLED`. Con el header válido y la flag encendida, la request toma el Camino BYOK antes de evaluar la demo.

El Camino BYOK tiene su propio rate limit por IP (`RATE_LIMIT_BYOK_PER_10MIN=10`). No consume el tope diario de generaciones demo. Los embeddings siguen siendo server-side y de costo cero según `docs/adr/0003-openrouter-ia-y-secretos.md`. La clave del visitante no se usa para embeddings. El uso de embeddings se contabiliza en el presupuesto diario con el precio configurado, que es 0 para el camino de costo cero.

La web muestra un aviso de privacidad junto al campo BYOK que indica que la clave se guarda solo en memoria de la pestaña y que no se almacena.

### Precedencia y kill switches

El orden de evaluación de una request de Generación es:

1. Si `GENERATION_ENABLED=false`, la API responde 503 `GENERATION_DISABLED` para cualquier camino y no invoca al proveedor. Este es el kill switch maestro.
2. Si la request trae el header `X-Visitor-LLM-Key` y `BYOK_ENABLED=false`, la API responde 400 `BYOK_DISABLED`.
3. Si `BYOK_ENABLED=true` y la request trae el header, se usa el Camino BYOK.
4. Si no, si `DEMO_KEY_ENABLED=true`, se usa el Camino demo con sus topes y rate limit.
5. Si no hay camino disponible, la API responde 503 `DEMO_DISABLED`.

Si la Demo está agotada o `DEMO_KEY_ENABLED=false`, el Camino BYOK puede seguir funcionando mientras `GENERATION_ENABLED=true` y `BYOK_ENABLED=true`. Si el dueño apaga `GENERATION_ENABLED`, se apaga todo, incluido BYOK. `ADMIN_INGEST_ENABLED` queda fuera de estos caminos, con default `false` y apagado en producción.

| Flag                   | Default | Efecto al apagarla                                                                 |
| ---------------------- | ------- | ---------------------------------------------------------------------------------- |
| `GENERATION_ENABLED`   | `false` | Apaga toda Generación y responde 503 `GENERATION_DISABLED` sin llamar al proveedor |
| `DEMO_KEY_ENABLED`     | `false` | Apaga el Camino demo. Responde 503 `DEMO_DISABLED` si no hay BYOK                  |
| `BYOK_ENABLED`         | `false` | Rechaza el header BYOK con 400 `BYOK_DISABLED`. La Demo sigue si está habilitada   |
| `ADMIN_INGEST_ENABLED` | `false` | Responde 404 en el endpoint admin. Siempre `false` en producción                   |

### Alcance en `fundaciones`

En esta slice solo existen las decisiones, las flags en la configuración validadas con default `false`, el contrato público de `/api/status` con `generationEnabled`, `demoKeyEnabled` y `byokEnabled`, y `OPENROUTER_API_KEY_DEMO` como variable opcional. No hay endpoints de generación, rate limit, topes diarios ni BYOK operativo. La implementación operativa llega en `endurecimiento-demo`, después de `flujo-demo`, y se prueba con proveedor falso, reloj falso y contadores en PostgreSQL. `SECURITY.md` y el threat model documentan el alcance real de cada slice.

## Consecuencias

- Un reclutador puede probar la Demo sin cuenta y sin clave. El Camino demo tiene cupo, gasto y velocidad acotados por IP.
- El riesgo de abuso de la clave demo queda acotado por el rate limit, los topes diarios, los límites de los modelos free de OpenRouter (50 requests/día y 20/min), el manejo server-side de la clave y la rotación, sin crédito cargado. El contador diario en base sobrevive reinicios. El rate limit en memoria puede reiniciarse con un deploy o multiplicarse si hay más de una instancia.
- El visitante que quiera seguir cuando la Demo está agotada puede usar su propia clave. El costo y la disponibilidad de esa llamada pasan al visitante.
- La clave del visitante no toca disco, logs ni base. Un XSS en la web sigue siendo el riesgo principal de la pestaña, y se mitiga con CSP y headers en `endurecimiento-demo`.
- La UI necesita estados específicos para cupo agotado, demo apagada, rate limit y BYOK, y un aviso de privacidad claro.
- Los tests de seguridad necesitan centinelas para el Brief y para la clave BYOK, y deben verificar que ninguno aparece en logs, errores ni respuestas.
- El presupuesto diario incluye los embeddings del Camino BYOK, con precio 0 mientras el proveedor sea de costo cero. Si el precio cambia o se usa otro proveedor, el control de gasto cubre también ese camino.

## Alternativas consideradas

- **Solo clave demo.** Es la experiencia más simple, pero un abuso o un cupo agotado deja la Demo inutilizable hasta el día siguiente. Sin crédito cargado, el cupo real depende de los límites de los modelos free (50 requests/día y 20/min) y de los topes de la aplicación.
- **Solo BYOK.** Evita el abuso de una clave compartida, pero obliga al reclutador a conseguir y pegar una clave antes de ver el flujo. Rompe el requisito de probar en menos de 2 minutos sin fricción.
- **Registro, cuentas o login.** Está fuera de alcance en v1 y suma PII, sesiones y operación. No se adopta.
- **Guardar la clave BYOK en `localStorage` o en el servidor.** Persistir la clave agranda el riesgo de fuga y contradice la promesa de privacidad. Se descarta.
- **Proxy sin límites con la clave demo.** Es simple de programar, pero expone la clave y el presupuesto a cualquier visitante. No se acepta.
- **Clave demo por sesión o cookie.** Agrega estado y seguimiento sin resolver el abuso distribuido, y una cookie implica más riesgo de privacidad. El rate limit por IP y los topes diarios cubren el objetivo.
