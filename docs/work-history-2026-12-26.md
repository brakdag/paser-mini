# Historial del TODO archivado — 2026-12-26

**D27 · No confiar en la configuración que trae el proyecto.** Terminada.

- **Pregunta:** antes de usar nada del proyecto, `src/core/projectTrust.js` muestra qué quiere activar y pide permiso: servidores MCP, shell, endpoints, cabeceras web, rol y credenciales del `.env`. La respuesta predeterminada es no.
- **Por elemento:** cada cosa se aprueba por su contenido exacto y se recuerda en la configuración personal, que el proyecto no puede modificar. Si algo cambia, solo se pregunta por eso. `/execute on`, `/custom` y `/mcp on` cuentan como aprobación.
- **Enlaces, una vía que no estaba en la propuesta:** un `session.log` o una caché enlazados hacia afuera hacían que abrir `paser-mini` escribiera en cualquier archivo del usuario. Ahora también necesitan aprobación, y el registro no se abre antes de la decisión.
- **`.env`:** sus variables quedan aparte y no entran al entorno, así que ningún subproceso las hereda. Solo se leen las credenciales conocidas y las que nombra algo aprobado; `NODE_OPTIONS`, nunca.
- **Sin terminal:** `--pipeline` y `--github-mode` ignoran lo que no está aprobado y lo avisan. La excepción es el endpoint del propio proyecto: ahí se corta con un error. Ignorarlo mandaba la conversación a otro proveedor, algo grave para quien usa un modelo local. `--trust-project` acepta todo en esa corrida.
- **Pruebas:** 41, y se comprobó que detectan seis protecciones rotas a propósito. También se repitieron los ataques originales y se probó la pregunta en un pseudoterminal.
- **Sin cubrir:** los comandos que define el `.git` del proyecto, que se corrigieron en D56.

**D28 · Filtrar las secuencias de control antes de escribir en la terminal.** Terminada.

- **Alcance:** ninguno de los diez métodos de `TerminalUI` que escriben filtraba el texto, tampoco el apodo del agente ni el detalle de cada herramienta.
- **Filtro:** `src/utils/terminalText.js` anula los caracteres de control y deja a la vista el resto de la secuencia. Se descartó `stripVTControlCharacters`, de Node, porque al borrar secuencias enteras se llevaba también letras del texto.
- **Dónde se aplica:** la terminal, los pensamientos en `session.log`, los errores fatales y `--pipeline`, donde stdout solo se filtra si es una terminal. La salida de `!` y `/tool` conserva los colores. La de `/ssh` no se filtra.
- **Prueba:** recorre todos los métodos `display*`, así que un método nuevo tiene que sumarse a ella.

**D29 · Alejar los secretos del agente.** Terminada, con más alcance que la propuesta.

- **Alcance real:** se probaron 43 caminos para sacar o cambiar un secreto, y los 43 funcionaban. Además de `.env`, salían los tokens de `.git/config` y de `.paser-mini/config/mcp.json`.
- **Archivos:** la regla está en `src/utils/pathValidator.js`, así que vale para todas las herramientas y también a través de enlaces. `grep` e `index` omiten esos archivos, `diff` los nombra sin mostrarlos y el código de `run` no los puede abrir. Las plantillas, como `.env.example`, siguen disponibles.
- **Comandos:** los del agente ya no reciben las claves de Paser Mini. Si una aparece igual en la salida de `execute`, se muestra su nombre. Los que escribe la persona con `!` conservan todo su entorno.
- **`snapshot`:** se quitó, porque el volcado de memoria contiene todas las claves.
- **Carpetas protegidas:** la lista quedó en un solo lugar y suma `.claude`, `.cursor` y `.gemini`.
- **Pruebas:** una tabla recorre las 28 operaciones que abren un archivo, con siete rutas cada una. Se rompieron a propósito 22 protecciones, y las pruebas las detectaron todas. También se probó la aplicación real en un pseudoterminal.
- **Límites:** con `/execute on`, un comando puede leer cualquier archivo de la persona, incluso `.env`. No se reconocen otros secretos, como las claves privadas o `.npmrc`. Borrar una carpeta borra también el `.env` que tenga adentro.
- **Sin cubrir:** las cabeceras de `fetch_headers`, que iban a cualquier sitio y se corrigieron en D58.

**D30 · Un error de tipeo en `/execute` activa la shell.** Terminada. Solo acepta `on`, `off` o nada; con otro texto muestra el uso y no cambia ni guarda nada.

**D31 · La terminal cambia el código y los comandos que muestra.** Terminada.

- **Alcance real:** de 26 textos comunes, 23 no se veían como fueron escritos. No era solo el código: también cambiaban la prosa, como `a * b * c`, y los mensajes de la persona. Además, el nombre del lenguaje aparecía como primera línea de cada bloque.
- **Código:** `src/core/markdown.js` lo separa antes que nada, en bloques y en línea, y ningún otro formato lo toca. Sin colores, el código en línea conserva sus comillas invertidas, que son la única señal de dónde empieza.
- **Énfasis:** `*` y `**` solo cuentan si están pegados al texto y al lado de un espacio o un signo.
- **Qué se formatea:** solo las respuestas del modelo. La salida de `!` y `/tool`, y lo que escribe la persona, se ven tal cual.
- **Tablas:** necesitan su renglón separador, así que `git log --graph` ya no parece una. Quedan alineadas con emojis, aceptan `\|` y entran en el ancho de la terminal.
- **Íconos, un dato que el TODO tenía mal:** `[file]` no se reemplazaba por un ícono. Los caracteres se habían perdido del código, así que 18 palabras de ese tipo se borraban. Se quitaron, junto con la mención en el README.
- **Pruebas:** todos los archivos de `src/` se muestran como código y tienen que salir iguales. Se rompieron a propósito 21 protecciones, y las pruebas las detectaron todas. También se probó la aplicación real con un modelo simulado.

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

**D54 · Cambiar los modelos predeterminados que ya no existen.** Terminada, sin pedidos reales a los proveedores.

- **Alcance real:** la propuesta nombraba a Cerebras y Cloudflare. Tampoco existían los de HuggingFace y OpenRouter, que apuntaba a un modelo temporal. Los otros seis siguen vigentes.
- **Criterio:** modelos estables, gratuitos o baratos, y que no gasten en razonar los 4.096 tokens de salida. Por eso no se eligió Qwen 3.8 en Cerebras, que razona al máximo por omisión, aunque admite más pedidos.
- **Cerebras:** `gpt-oss-120b`, el [reemplazo que recomienda](https://inference-docs.cerebras.ai/support/deprecation).
- **Cloudflare:** `@cf/google/gemma-4-26b-a4b-it`, también [recomendado como reemplazo](https://developers.cloudflare.com/changelog/product/workers-ai/) y disponible en el plan gratuito.
- **HuggingFace:** `google/gemma-4-31B-it`, que ofrecen 16 proveedores.
- **OpenRouter:** `google/gemma-4-31b-it:free`, disponible desde abril y sin fecha de vencimiento.
- **Listas de respaldo:** toman el predeterminado de `providerDefaults.js`, y una prueba lo controla. Las de OpenRouter ahora son gratuitas, y en Z.AI se quitó `glm-5-turbo`, que ya no figura en su documentación.
- **Fuentes:** los catálogos públicos y la documentación de cada proveedor, consultados el mismo día sin usar claves.
- **Límites:** la prueba gratuita de Cerebras admite 5 pedidos por minuto y la aplicación manda hasta 15, así que puede haber esperas. En Cloudflare, Gemma 4 razona por omisión; si una respuesta se corta, el aviso indica cómo subir `max_tokens`.
- **Sin cubrir:** enterarse la próxima vez que un proveedor retire un modelo, que pasó a D59.

**D56 · No ejecutar los comandos que define el `.git` del proyecto.** Terminada, con más alcance que la propuesta.

- **Alcance real:** la propuesta nombraba `tree` y `diff`. Al probar 19 vías aparecieron 46 combinaciones que ejecutaban algo, también en `patch` y `restore`: filtros, hooks, clones parciales y submódulos. En septiembre [se informó la misma falla en otros agentes](https://labs.cloudsecurityalliance.org/wp-content/uploads/2026/09/CSA_research_note_gitspawn_ai_coding_agent_rce_20260903-csa-styled.pdf).
- **`git clone` no alcanzaba,** al contrario de lo que decía la propuesta: una carpeta común puede esconder un repositorio, y el clon la copia. Bastaba con abrir `paser-mini` desde ahí.
- **Cómo se evita:** `src/utils/gitSafety.js` apaga en cada llamada las opciones de nombre fijo. Los filtros y hooks tienen nombre libre, así que primero se busca cuáles define el repositorio y se anulan solo esos. Los de la configuración personal, como Git LFS, siguen funcionando aunque el repositorio los redefina.
- **Filtros que solo define el repositorio,** como los de `nbstripout` o `git-crypt`: `diff` avisa, `restore` se niega y `patch` usa el archivo tal como está. Para usarlos hay que copiarlos a la configuración global.
- **Archivos de afuera, que tampoco estaban en la propuesta:** con un índice de git editado a mano, `diff` mostraba archivos ajenos al proyecto, y `restore` de una carpeta los escribía. Ahora se rechaza. También se corrigió `gitDiffAll()` sin ruta, que obedecía a `core.worktree`; la aplicación siempre le pasa una.
- **Archivos perdidos:** git borra el archivo antes de leer lo que va a escribir. Si ese contenido falta, `restore` ahora se detiene antes.
- **Pruebas:** cada trampa se dispara primero con git sin protección, para saber que funciona. Se rompieron a propósito 26 protecciones, y las pruebas las detectaron todas. Verificado con git 2.30, 2.47 y 2.55, con 61 usos legítimos y con la aplicación real en un pseudoterminal.
- **Costo:** cada `diff` tarda unos 27 ms más.
- **Sin cubrir:** un `.git` que apunta a otro repositorio, que pasó a D57.

**D58 · Mandar las cabeceras web solo a los sitios elegidos.** Terminada.

- **Formato:** `fetch_headers` se agrupa por sitio, es decir, protocolo, host y puerto. `*` vale para todos y hay que escribirlo a propósito.
- **Formato anterior:** las cabeceras sin sitio ya no se mandan, y el error explica cómo escribirlas. Convertirlas solas a `*` habría mantenido la fuga.
- **Redirecciones, una parte que no estaba medida:** axios quitaba `Authorization` y `Cookie`, pero dejaba pasar otras, como `X-Api-Key`. Ahora se quitan todas las del sitio y las que agrega el agente. Usa la opción `sensitiveHeaders`, así que `package.json` pide axios 1.21.1 o posterior.
- **Pruebas:** dos servidores locales, uno que redirige al otro. Se rompieron a propósito 9 protecciones, y las pruebas las detectaron todas.
- **Documentación:** el formato, que nunca se había explicado, está en `docs/operations.md`.

**Verificación:** formato, lint y tipos sin errores y la suite completa aprobada. Se repitieron las reproducciones originales y se interrumpió la aplicación real en un pseudoterminal, con un servidor local que simula el modelo.

**Límite:** nada se probó contra proveedores reales. Los valores de `/think` y los límites salen de su documentación y del catálogo público de OpenRouter, consultados el mismo día.
