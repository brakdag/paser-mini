# Historial del TODO archivado — 2026-12-30

**D84 · Un spinner mientras se espera.** Terminada. La pidió la persona: `Waiting for the model. Ctrl+C stops it.` no se movía, y no se notaba que algo estaba en marcha.

- **Ahora** se ve `⠹ Waiting for the model`, y lo mismo con las herramientas, los `!`, la lista de `/models` y los servidores MCP.
- **Sin mencionar `Ctrl+C`,** por decisión de la persona, porque es una tecla conocida. Las teclas están en `docs/runtime.md`. Solo queda en `Stopping. Press Ctrl+C again to exit.`, donde hace otra cosa.
- **Cómo:** `ResponsePreview` sube hasta el renglón del aviso, cambia un solo carácter y devuelve el cursor a donde estaba. Así no se rompe con los avances de línea ni con lo que se escribe. No agrega dependencias.
- **Cambia lo decidido en D65:** ahí no se contaban los segundos porque algunas terminales vuelven al final con cada salida nueva. Con el spinner les pasa eso, y la documentación dice qué opción apagar.
- **Pruebas:** en una terminal real, con un emulador que da lo que se ve en cada paso: Enter sin texto, dos renglones escritos, salidas que mueven la pantalla, un aviso de dos renglones, otro ancho y `Ctrl+Z`. Se rompieron a propósito 7 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** al cambiar el ancho, el emulador no reacomoda los renglones como hacen algunas terminales. La consola de Linux sin entorno gráfico puede no tener los caracteres braille.

**D85 · `/think` con Nemotron 3 Ultra en NVIDIA.** Terminada. La pidió la persona.

- **Antes,** Ultra pensaba siempre al máximo y `/think` no lo cambiaba, sin decirlo.
- **Ahora** `minimal` no piensa, `low` y `medium` usan su modo intermedio, y `high` es lo de antes. Como el nivel inicial es `medium`, piensa menos que antes si no se cambia.
- **Cómo:** cada perfil de `modelProfiles.js` dice qué campos manda en cada nivel, porque Super usa `reasoning_effort` y Ultra, `chat_template_kwargs`.
- **De dónde sale el formato:** de la [referencia de NVIDIA](https://docs.api.nvidia.com/nim/reference/nvidia-nemotron-3-ultra-550b-a55b-infer).
- **Pruebas:** lo que se envía en cada nivel, con respuestas simuladas.
- **Sin cubrir:** no se probó con una clave real. GLM, Qwen 4, Laguna y Nemotron 3.5 Lightning siguen pensando siempre en NVIDIA.
