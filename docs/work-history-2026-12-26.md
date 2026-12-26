# Historial del TODO archivado — 2026-12-26

**D27 · No confiar en la configuración que trae el proyecto.** Terminada.

- **Pregunta:** antes de usar nada del proyecto, `src/core/projectTrust.js` muestra qué quiere activar y pide permiso: servidores MCP, shell, endpoints, cabeceras web, rol y credenciales del `.env`. La respuesta predeterminada es no.
- **Por elemento:** cada cosa se aprueba por su contenido exacto y se recuerda en la configuración personal, que el proyecto no puede modificar. Si algo cambia, solo se pregunta por eso. `/execute on`, `/custom` y `/mcp on` cuentan como aprobación.
- **Enlaces, una vía que no estaba en la propuesta:** un `session.log` o una caché enlazados hacia afuera hacían que abrir `paser-mini` escribiera en cualquier archivo del usuario. Ahora también necesitan aprobación, y el registro no se abre antes de la decisión.
- **`.env`:** sus variables quedan aparte y no entran al entorno, así que ningún subproceso las hereda. Solo se leen las credenciales conocidas y las que nombra algo aprobado; `NODE_OPTIONS`, nunca.
- **Sin terminal:** `--pipeline` y `--github-mode` ignoran lo que no está aprobado y lo avisan. La excepción es el endpoint del propio proyecto: ahí se corta con un error. Ignorarlo mandaba la conversación a otro proveedor, algo grave para quien usa un modelo local. `--trust-project` acepta todo en esa corrida.
- **Pruebas:** 41, y se comprobó que detectan seis protecciones rotas a propósito. También se repitieron los ataques originales y se probó la pregunta en un pseudoterminal.
- **Sin cubrir:** los comandos que define el `.git/config` del proyecto, que pasaron a D56.

**D28 · Filtrar las secuencias de control antes de escribir en la terminal.** Terminada.

- **Alcance:** ninguno de los diez métodos de `TerminalUI` que escriben filtraba el texto, tampoco el apodo del agente ni el detalle de cada herramienta.
- **Filtro:** `src/utils/terminalText.js` anula los caracteres de control y deja a la vista el resto de la secuencia. Se descartó `stripVTControlCharacters`, de Node, porque al borrar secuencias enteras se llevaba también letras del texto.
- **Dónde se aplica:** la terminal, los pensamientos en `session.log`, los errores fatales y `--pipeline`, donde stdout solo se filtra si es una terminal. La salida de `!` y `/tool` conserva los colores. La de `/ssh` no se filtra.
- **Prueba:** recorre todos los métodos `display*`, así que un método nuevo tiene que sumarse a ella.

**D30 · Un error de tipeo en `/execute` activa la shell.** Terminada. Solo acepta `on`, `off` o nada; con otro texto muestra el uso y no cambia ni guarda nada.

**D33 · `replace` y `sed` dañan los archivos que no están en UTF-8.** Terminada.

- **Edición:** `src/utils/textFile.js` rechaza la edición sin tocar el archivo. Vale también para `update`, que tenía la misma falla con los JSON.
- **Lectura:** `read` muestra esos archivos como Windows-1252, con un aviso, y rechaza los binarios.
- **Sin cubrir:** el código que escribe el modelo para `run` puede leer y volver a escribir un archivo por su cuenta.

**D36 · Al interrumpir, el modelo no se entera de lo que ya se hizo.** Terminada.

- **Nota en el historial:** incluye lo que devolvió cada herramienta y las llamadas que no se ejecutaron. Vale si se interrumpe entre dos herramientas, durante el pedido que lleva los resultados o justo después de una respuesta con llamadas.
- **Tamaño:** unos 20.000 caracteres. Un resultado enorme guardado entero haría fallar todos los pedidos siguientes.
- **Excepciones:** no se conservan los resultados que provocaron un bloqueo de seguridad, ni se agrega nada después de la herramienta `reset`, que corta el turno por el mismo camino pero vacía el historial.
- **Mensajes seguidos:** la nota y el mensaje nuevo son dos mensajes de usuario seguidos, que [vLLM rechaza con Mistral](https://github.com/vllm-project/vllm/issues/6862) y [con Gemma 3](https://discuss.vllm.ai/t/problem-with-gemma3-and-vllm/2084). El adaptador común ahora los une en el pedido. Con eso queda resuelto también el caso de `!`, que estaba en D53.
- **Sin cubrir:** los fallos del proveedor, que pasaron a D55.

**D37 · Las respuestas largas se pierden en seis proveedores.** Terminada, con un cambio respecto de la propuesta.

- **Respuestas cortadas:** se conservan y se avisan en los ocho proveedores que reciben la respuesta por partes. También se acepta una respuesta terminada aunque falte `[DONE]`.
- **Límite de salida:** solo subió el de OpenRouter, de 4096 a 8192, que aceptan sus 14 modelos gratuitos. En los demás sigue en 4096: [Cerebras descuenta del cupo](https://inference-docs.cerebras.ai/support/rate-limits) el límite completo, y el modelo predeterminado de HuggingFace tiene 8.000 tokens de contexto. El aviso indica dónde cambiar `max_tokens`, que Z.AI antes ignoraba.
- **`/think`:** ahora vale para OpenRouter, Z.AI y los modelos GPT-OSS de Groq, con los valores que documenta cada uno. Z.AI sigue en `low` hasta que se elija un nivel.

**Verificación:** formato, lint y tipos sin errores y la suite completa aprobada. Se repitieron las reproducciones originales y se interrumpió la aplicación real en un pseudoterminal, con un servidor local que simula el modelo.

**Límite:** nada se probó contra proveedores reales. Los valores de `/think` y los límites salen de su documentación y del catálogo público de OpenRouter, consultados el mismo día.
