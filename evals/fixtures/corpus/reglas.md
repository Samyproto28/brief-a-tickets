# Reglas de fixture — SaaS musical sintético

Documento sintético de prueba para el chequeo hermético. Usa identificadores inventados como `art_fixture_001` y `Sello Fixture`; no contiene datos personales ni información de empresas reales.

## Liquidación de fixture

### Redondeo de fixture

Cada línea se redondea con half-up a dos decimales y el total se suma desde líneas ya redondeadas. El redondeo se aplica una sola vez por línea al final del cálculo.

### Arrastre de fixture

El saldo negativo se arrastra al periodo siguiente por artista y moneda. El arrastre nunca se compensa entre artistas distintos ni entre monedas distintas.

## Catálogo de fixture

### Alias de fixture

Un alias normalizado redirige al artista destino cuando el origen está fusionado. Las búsquedas usan el alias normalizado antes de crear un artista nuevo.
