# Flujos de fixture — SaaS musical sintético

Documentación sintética de prueba de los flujos del fixture. Los identificadores son inventados y no contienen datos personales.

## Flujo de lanzamiento de fixture

La carga usa un idempotencyKey y un payloadHash. Si el hash coincide con una carga previa, se devuelve el resultado original sin crear otro lanzamiento.

## Flujo de pago de fixture

El pago requiere un estado aprobado y una conciliación sin diferencias antes del cierre del lote.
