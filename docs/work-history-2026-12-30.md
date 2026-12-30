# Historial del TODO archivado — 2026-12-30

**D84 · Un spinner mientras se espera.** Terminada. La pidió la persona: `Waiting for the model. Ctrl+C stops it.` no se movía, y no se notaba que algo estaba en marcha.

- **Ahora** se ve `⠹ Waiting for the model`, y lo mismo con las herramientas, los `!`, la lista de `/models` y los servidores MCP.
- **Sin mencionar `Ctrl+C`,** por decisión de la persona, porque es una tecla conocida. Las teclas están en `docs/runtime.md`. Solo queda en `Stopping. Press Ctrl+C again to exit.`, donde hace otra cosa.
- **Cómo:** `ResponsePreview` sube hasta el renglón del aviso, cambia un solo carácter y devuelve el cursor a donde estaba. Así no se rompe con los avances de línea ni con lo que se escribe. No agrega dependencias.
- **Cambia lo decidido en D65:** ahí no se contaban los segundos porque algunas terminales vuelven al final con cada salida nueva. Con el spinner les pasa eso, y la documentación dice qué opción apagar.
- **Pruebas:** en una terminal real, con un emulador que da lo que se ve en cada paso: Enter sin texto, dos renglones escritos, salidas que mueven la pantalla, un aviso de dos renglones, otro ancho y `Ctrl+Z`. Se rompieron a propósito 7 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** al cambiar el ancho, el emulador no reacomoda los renglones como hacen algunas terminales. La consola de Linux sin entorno gráfico puede no tener los caracteres braille.
