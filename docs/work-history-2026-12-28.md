# Historial del TODO archivado — 2026-12-28

**D63 · Decidir si cada parámetro necesita una descripción.** Terminada. La persona decidió que no: si el nombre se explica solo, como en `read(filePath)`, la descripción sobra.

- **Antes,** ESLint exigía una descripción en cada `@param`, `@returns` y `@property`, y muchas solo repetían el nombre, como `@param {string} name - Tool name`.
- **Ahora** alcanza con el tipo y el nombre, y `jsdoc/informative-docs` marca las descripciones que no dicen nada. Se quitaron las 107 que encontró. Las demás se conservan, porque dicen algo más.
- **La regla** está en `eslint.config.js` y en las convenciones de `AGENTS.md`. Cada función sigue necesitando su JSDoc.
- **Pruebas:** solo cambian comentarios y la configuración de ESLint, así que no hay pruebas nuevas.
- **Sin cubrir:** la regla compara palabras. Una descripción que repite el nombre con sinónimos no la marca.

**D62 · Probar los modelos predeterminados con pedidos reales.** Cerrada sin hacerla, por decisión de la persona. Los planes gratuitos cambian todo el tiempo y a veces no tienen disponibilidad, así que el resultado vence enseguida. Cuáles funcionan se sabe por el uso. `npm run check:models` sigue avisando, sin claves, si un modelo predeterminado deja de existir.

**D44 · Medir el agente con modelos reales.** Cerrada sin hacerla, por el mismo motivo: no vale la pena medir modelos gratuitos que el año que viene pueden no estar. Queda sin saberse si el prompt de D41 funciona mejor que el anterior, y si convienen las llamadas nativas de cada proveedor. `npm run evaluate` se conserva.
