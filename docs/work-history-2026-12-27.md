# Historial del TODO archivado — 2026-12-27

**D32 · `grep` y `glob` responden «no hay» cuando sí hay.** Terminada, con un cambio respecto de la propuesta.

- **Medido con uso real:** se repitieron las 126 búsquedas distintas de los registros de este repositorio. Antes, 36 daban vacío y 2, error. Ahora dan vacío 12, que buscan textos que ya no existen, y ninguna da error. Ninguna búsqueda que encontraba algo dejó de hacerlo.
- **Cambio de diseño:** la propuesta era buscar texto literal, con un parámetro para expresiones regulares. Pero 23 de las 36 vacías usaban `uno|dos`, que el modelo escribe por costumbre. Ahora se busca texto, `uno|dos` son alternativas, y lo que parece una expresión regular se trata como tal. Si una lectura no encuentra nada, se prueba la otra.
- **Sin GNU grep:** la búsqueda está en `src/utils/textSearch.js` y el recorrido de carpetas en `src/utils/projectFiles.js`. Las expresiones regulares corren en un `Worker`, que se corta a los 10 segundos sin congelar la terminal.
- **Qué se recorre:** se respeta `.gitignore`, con las mismas reglas que `index` (`src/utils/ignoreRules.js`), y ya no se omiten las carpetas llamadas `log`. Una ruta pedida a propósito se busca siempre. Si no hay resultados, la respuesta dice qué quedó sin mirar.
- **Más casos que faltaban:** archivos que no están en UTF-8, archivos ocultos en `glob`, y el final de los renglones muy largos.
- **Demasiados resultados:** la respuesta dice cuántos hay en total y en qué otros archivos.
- **Costo:** una búsqueda típica pasó de 35 a 149 ms en esta máquina, y la más lenta bajó de 1,5 a 0,5 s.
- **Pruebas:** se rompieron a propósito 19 protecciones para comprobar que alguna prueba las detecta.

**D34 · Se pierden mensajes al pegar texto o al escribir durante una respuesta.** Terminada, con más alcance que la propuesta.

- **Pegado:** varias líneas son un solo mensaje, que espera al Enter. En su lugar se ve `[Pasted #1: 12 lines]`, así que se puede escribir antes y después. Una sola línea se inserta como texto común.
- **Por qué no se muestra el texto:** `readline` no edita saltos de línea, y Node 26 devuelve esas líneas en orden inverso.
- **Nunca es un comando, y esto era también una falla de seguridad:** al pegar un texto, una línea que empezaba con `!` se ejecutaba en la shell sin apretar Enter. Ahora va al modelo. Sí puede completar un comando escrito, como `/rewrite`.
- **Cancelación:** cualquier mensaje cancela el pedido en curso, con todos los proveedores. En la reproducción, el segundo pedido salió a los 57 ms; antes esperaba 3,6 s.
- **El mensaje interrumpido queda en el historial, una parte que no estaba en la propuesta.** Al cancelar un pedido se borraba su mensaje, así que el modelo habría recibido «y en español» sin la pregunta. Vale también para `/models`, que antes lo descartaba. No se conserva si lo bloqueó el filtro de seguridad.
- **`/rewrite`:** ahora reemplaza también un mensaje interrumpido. Antes respondía que no había nada para reemplazar.
- **Terminales sin pegado entre corchetes:** cada línea sigue siendo un mensaje o un comando, pero el modelo recibe todos los mensajes junto con el último.
- **Una falla que no estaba anotada:** `Ctrl+Z` y después `fg` cerraban la aplicación, y se perdía la conversación.
- **Pruebas:** la entrada se prueba en un pseudoterminal, y la aplicación real, contra un modelo simulado. Se rompieron a propósito 31 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** una herramienta en marcha terminaba antes de que se interrumpiera el turno, que se corrigió en D35. Lo que se escribe durante una respuesta se mezcla con ella en la pantalla, que pasó a D53.

**D35 · Salir o interrumpir no detiene el comando en marcha.** Terminada, con un cambio respecto de la propuesta.

- **Medido en la aplicación real:** con un comando en marcha, `/exit` cierra en 0,5 s y antes seguía abierta a los 9 s. `Ctrl+C` cierra en 0,4 s con código 130; antes tardaba 6 s y mostraba un error. Un mensaje nuevo sale en 0,4 s.
- **Todo lo que arrancó el comando:** termina también lo que quedó en segundo plano o en otra sesión, al interrumpir, al salir y al vencer los 60 s. Primero se pide con `SIGTERM` y a los dos segundos se mata. Después se espera hasta medio segundo a que terminen de verdad: tardaban unos 45 ms, y el comando se daba por detenido antes.
- **Sin un grupo de procesos propio, que era la propuesta:** un grupo aparte pierde la terminal, y `! sudo ...` ya no podría pedir la contraseña. Los procesos se reconocen por una variable de entorno y por su padre, en `src/utils/commandProcesses.js`.
- **Cancelación común:** `src/shared/cancellation.js` la deja al alcance de cualquier herramienta, sin sumar un parámetro a cada una. Ya la usan los comandos, las descargas, los servidores MCP, `run` y la lista de issues. Si algo no se detiene en tres segundos, el turno sigue sin esperarlo y el modelo se entera.
- **Lo que no se corta:** los archivos, Git y lo que se publica en GitHub, porque la mitad de una operación sería peor.
- **Al salir:** ya no empieza otro turno. Un `!` interrumpido le pedía igual al modelo que explicara el resultado.
- **Interrumpir ahora tiene más consecuencias,** así que `/help`, `/tools`, `/sp`, `/clear`, `/think` y `/rpm` dejaron de hacerlo, como ya pasaba con `/config`.
- **Entrada de los comandos:** está vacía. Los que esperaban datos se quedaban los 60 s.
- **Pruebas:** se rompieron a propósito 30 protecciones, y las pruebas las detectaron todas. La aplicación real se probó en un pseudoterminal y desde una shell.
- **Sin cubrir:** los procesos de otro usuario, como los que arranca `sudo`, no se pueden detener. Un `!` propio solo se corta al salir; hacerlo sin salir queda en la idea de `Ctrl+C`.

**D40 · Un tope común para los resultados de las herramientas.** Terminada, con dos cambios respecto de la propuesta.

- **Medido con las herramientas reales,** en caracteres que recibe el modelo:

  | Resultado | Antes | Ahora |
  | --- | --- | --- |
  | `url`, una página de 5 MB | 5.208.901 | 30.109 |
  | `execute`, 1 MB de salida | 938.911 | 30.193 |
  | `load`, 8 archivos de 91 KB | 455.726 | 91.306 |
  | `diff`, 5.000 renglones | 207.971 | 30.170 |
  | `issues`, 20 reales de `nodejs/node` | 99.936 | 26.529 |
  | `run`, un texto de 5.000 | 10.075 | 5.045 |
  | `execute`, falla con 2.500 de salida | 5.632 | 2.607 |

- **El tope:** 30.000 caracteres por resultado, unos 8.000 tokens. Se ven el principio y el final, sin cortar renglones ni emojis, y la ruta del texto completo. Está en `src/core/resultLimit.js` y se aplica en `ExecutionEngine`, así que vale para cualquier herramienta, incluidas las de MCP y los errores. También para `!` y `/ssh run`, que no pasan por ahí: un `!` largo quedaba en el historial y podía hacer fallar todos los pedidos siguientes.
- **Primer cambio, `read` y `tail` no se recortan:** siguen con su límite de 100 KB. Con el tope común no habría forma de ver el medio de un archivo hasta que exista D42. `index` y `load` tampoco, porque ya explican lo que falta, pero bajan de 512 a 128 KB.
- **Segundo cambio, el texto completo no va a la carpeta temporal del sistema:** las herramientas no pueden abrir nada fuera del proyecto. Va a `.paser-mini/results/`, con permisos `0600`, y se borra al salir. Lo que deje una sesión que se cortó lo borra otra después de un día (`src/core/savedResults.js`).
- **Copias:** la salida de un comando que falla y el resultado de `run` viajan una sola vez. En MCP se omite `structuredContent` si el texto ya dice lo mismo: el protocolo recomienda mandar los dos, y el SDK de Python lo hace cuando la función declara qué devuelve.
- **Una falla que no estaba anotada:** GitHub manda `"type": null` en cada issue, y eso se tomaba por contenido multimedia. El modelo recibía cada una después de «Unsupported content… cannot send/render this block».
- **Costo:** unos 40 ms para un resultado de 5 MB.
- **Pruebas:** se rompieron a propósito 41 protecciones, y las pruebas las detectaron todas. En la aplicación real, contra un modelo simulado, el agente encontró con `grep` un renglón que había quedado afuera, y al salir no quedó ningún archivo.
- **Sin cubrir:** el tope es por resultado. Un modelo que lee muchos archivos en una sola respuesta todavía puede superar el contexto. Al medir apareció que `url` puede agotar la memoria del equipo con una página grande, que pasó a D60.

**D59 · Avisar cuando un modelo predeterminado deja de existir.** Terminada, con más alcance que la propuesta.

- **Qué hace:** `npm run check:models` busca en catálogos públicos los 23 modelos que nombra el código. Tarda unos 3 segundos, no usa claves y no instala nada. Falla si un modelo no está, si tiene el retiro anunciado o si un catálogo no se puede leer.
- **Probado con el pasado:** con los nombres de antes de D54 detecta justo los cuatro que ya no existían.
- **Los diez proveedores, no seis:** Gemini, Groq, Cohere y Z.AI solo muestran su catálogo con una clave. Para ellos se usa [models.dev](https://models.dev), una base comunitaria. De doce modelos retirados que se buscaron ahí, once ya no estaban y el otro figuraba como `deprecated`.
- **Gemini:** la documentación de Google no nombra `gemini-flash-lite-latest`. En models.dev consta que responde como `gemini-3.5-flash-lite`, comprobado contra la API el 24 de noviembre.
- **Pruebas:** se rompieron a propósito 19 protecciones, y las pruebas las detectaron todas, con catálogos simulados.
- **Un solo lugar para los nombres:** los predeterminados y las listas de respaldo están en `providerDefaults.js`. Antes, cada adaptador tenía su lista.
- **Cuándo corre:** los lunes, y en los pull requests que cambian esos nombres. Está separado de los otros controles para que un proveedor no bloquee cambios ajenos. Si falla, GitHub manda un correo a quien modificó por última vez el horario, y lo desactiva tras 60 días sin actividad en el repositorio.
- **Sin cubrir:** que el modelo exista no asegura que responda, sobre todo en los planes gratuitos, que se recortan sin aviso. Pasó a D62. Al buscar los de Z.AI apareció que el plan para programadores no incluye el predeterminado, que pasó a D61.

**Pruebas que fallaban con el equipo en uso.** Con el navegador abierto, dos corridas completas seguidas fallaron en tres pruebas que solas pasaban. El defecto estaba en las pruebas, no en la aplicación.

- **`Ctrl+Z` y `fg`:** la señal que reanuda el programa llegaba antes de que `readline` empezara a escucharla, y se perdía. Ahora se repite.
- **Sandbox de `run`:** se reconocía por el número de su espacio de nombres. El kernel reutiliza esos números, así que podía ser el sandbox de otra prueba en paralelo: en seis arranques, uno se repitió. Ahora cuenta también su carpeta, y la prueba verifica que la búsqueda lo encuentra mientras vive. Era la prueba inestable anotada en D52.
- **Límites de 10 segundos:** cerrar la aplicación con un servidor MCP que no responde ya lleva 7. Pasaron a 20, porque solo están para cortar un proceso colgado; el plazo del cierre se controla aparte.
- **Resultado:** la corrida siguiente pasó completa, con más carga que las que habían fallado.
- **Una cuarta causa, que apareció después:** al sandbox se le daban 1,5 segundos para arrancar dos procesos, que ya tardan 1,2. Ahora son 5, salvo en la prueba que espera a que venza el plazo.

**D55 · Conservar los resultados si el proveedor falla después de una herramienta.** Terminada, con más alcance que la propuesta.

- **Reproducido en la aplicación real:** el agente escribe un archivo y el pedido con el resultado falla. Al decir «seguí», el modelo solo veía su propia llamada. Ahora recibe qué corrió y qué devolvió.
- **Cuándo se conserva solo el estado:** si los resultados pueden ser la causa, por su tamaño o su contenido, guardarlos haría fallar todos los pedidos siguientes. Con HTTP 400, 403, 413 y 422, o tras varias respuestas vacías, queda `[write] ✓ OK` sin lo que devolvió, y el pedido de no repetir lo que cambió algo.
- **Bloqueo de seguridad, que no estaba en la propuesta:** al modelo se le pedía «Please rephrase», sin contarle qué herramientas habían corrido. Ahora recibe el estado de cada una.
- **Límites de un turno:** se perdían los resultados del lote que quedaba a medias. Hoy solo los usa quien integra el código, pero D39 los activaría en `--pipeline` y `--github-mode`.
- **Error inesperado a mitad de un lote:** no se agrega nada, porque no se sabe qué llamadas corrieron, y decir que no corrieron sería peor.
- **`/rewrite`:** también reemplaza un turno que falló después de usar herramientas. Antes respondía que no había nada para reemplazar.
- **Pruebas:** se rompieron a propósito 11 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** si falla el reemplazo de `/rewrite`, se restaura la conversación anterior, como está documentado, y se pierde lo que hicieron sus herramientas.

**D60 · `url` puede agotar la memoria con una página grande.** Terminada.

- **Medido con la misma página, de 5,1 MB:** `elinks` pasó de 890 a 253 MB, y la conversión, de 5,5 a 2,1 s.
- **Límite de 1 MB:** con ese tamaño, el peor de cinco tipos de página usó 246 MB. Los otros cuatro, con enlaces, tablas o muchas etiquetas, 109 o menos. Por eso no hizo falta `prlimit`.
- **Primero se quita lo que no se ve:** scripts, estilos, dibujos y comentarios, que en muchas páginas grandes son la mayor parte. `elinks` ya los ignoraba, así que el texto no cambia. Las páginas de hasta 1 MB no se tocan.
- **Si todavía no entra,** se lee el principio, y la respuesta empieza avisándolo y sugiriendo `fetch` con `searchQuery` para buscar en el resto.
- **Páginas hostiles:** el filtro recorre la página una sola vez. Seis páginas de 8 MB hechas para trabarlo tardaron alrededor de un segundo o menos.
- **Pruebas:** se rompieron a propósito 8 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** `search` también usa `elinks`, que descarga por su cuenta la página del buscador.

**D42 · Leer solo las líneas necesarias.** Terminada.

- **Uso real:** `read` es la herramienta más usada, con 314 llamadas en el registro de este repositorio. En 82 volvió a leer un archivo que ya había leído en la misma sesión, y en promedio envía 188 renglones.
- **`read(path, from, to)`:** da solo esos renglones y cuántos hay en total. Un archivo de hasta 30.000 caracteres sigue llegando exactamente como es.
- **Archivos largos:** llegan por partes de 30.000 caracteres, y cada una dice cómo seguir, por ejemplo `read("docs/historia.md", 115)`. Antes, los de más de 100 KB daban `File too large`: fueron tres de las diez lecturas que fallaron.
- **Con D40:** el agente puede buscar con `grep` en un resultado guardado y leer lo que rodea al renglón. Se probó en la aplicación real, contra un modelo simulado.
- **`grep` como `archivo:línea: texto`:** ocupa un 20 % menos que en JSON en ocho búsquedas sobre `src`, y muestra las comillas como están en el archivo, que es lo que necesita `replace`.
- **En pantalla** se ve qué renglones lee: `read (main.js:20-40) ✓`.
- **Pruebas:** se rompieron a propósito 15 protecciones, y las pruebas las detectaron todas. Una sigue las indicaciones hasta el final y comprueba que el archivo se reconstruye igual.
- **Sin cubrir:** un renglón de más de 30.000 caracteres se corta, y el resto solo se encuentra con `grep`. Un modelo descuidado podría reescribir con `write` un archivo del que solo leyó una parte, aunque el encabezado lo dice. En el registro no pasó nunca con un archivo de ese tamaño.

**D38 · Gemini: respetar la espera que pide y decir por qué no respondió.** Terminada, con un cambio respecto de la propuesta.

- **Espera:** el tiempo que Gemini pide en el cuerpo de un 429 es ahora el mínimo, igual que `Retry-After`.
- **El cambio, los cupos diarios:** la propuesta advertía que esa espera a veces engaña. En [un caso real del foro](https://discuss.ai.google.dev/t/429-errors-despite-waiting-after-retrydelay/96899), con el cupo del día agotado, sugería esperar un segundo. Respetarla sin más habría sumado minutos de espera inútil, sobre todo en el plan gratuito. Ahora el pedido falla enseguida, dice cuándo se renueva el cupo y sugiere `/models`.
- **Bloqueos:** el error dice el motivo, por ejemplo `PROHIBITED_CONTENT` o `RECITATION`, y el mismo mensaje no se reenvía. Si la respuesta se cortó con texto, se conserva y se avisa.
- **Respuestas vacías por otra causa:** se reenvían hasta dos veces, como antes, y también muestran el motivo.
- **Pruebas:** con la forma exacta de los errores que documenta Google. Se rompieron a propósito 10 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** no se probó contra Gemini, porque hace falta agotar un cupo con la clave de la persona.

**D39 · Poner límites donde no hay nadie para interrumpir.** Terminada.

- **Límites:** en `--pipeline` y `--github-mode`, un turno se detiene a los 100 pedidos al modelo o a las 10 llamadas fallidas seguidas. El mensaje dice el límite y cómo cambiarlo. En el modo GitHub, también queda en el comentario de la issue.
- **`--max-requests`:** cambia el primero, y permite poner uno en una sesión interactiva, que sin esa opción sigue sin límite.
- **`reset`:** no se ofrece en esos modos, porque borraba el único mensaje.
- **Probado con la aplicación real** y un modelo que repite siempre la misma llamada: se detuvo a los 10 errores y, con `--max-requests 3`, a los 3 pedidos. Antes había hecho 400 hasta que la prueba lo cortó.
- **Pruebas:** se rompieron a propósito 7 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** el límite es por turno, así que con muchas issues el total puede ser mayor.

**`/trunc` y los emojis.** Al recortar un texto podía dejar medio emoji, que no es texto válido: pasaba en dos de cuatro largos probados. Apareció al escribir D40 y estaba anotado en D53.

**D45 · Quitar la caché del prompt.** Terminada.

- **Reproducido en la aplicación real:** después de modificar `registry.js`, el modelo siguió recibiendo el prompt anterior hasta que se borró el archivo. Ahora se arma en cada inicio, que tarda lo mismo.
- **También era una falla de seguridad, que no estaba anotada:** el archivo está dentro del proyecto y la aprobación de D27 no lo miraba. Un proyecto sin aprobar que trajera uno preparado reemplazaba el prompt completo, sin aviso. Era difícil de aprovechar, porque tenía que acertar la ruta de instalación, la del proyecto, la fecha y la hora exacta de cuatro archivos.
- **`/reload`:** hace lo mismo que antes, y es el nombre que muestra `/help`. `/cache` sigue funcionando.
- **Lo que queda en disco:** los `.paser-mini/cache/startup.json` que ya existen no se leen ni se borran.
- **Tamaño:** 166 líneas menos en `systemPromptManager.js`.
- **Pruebas:** se rompieron a propósito 9 protecciones, y las pruebas las detectaron todas.

**D41 · Un catálogo más corto y más claro.** Terminada, con más alcance que la propuesta.

- **Tamaño:** el prompt pasa de 4.634 a 3.868 caracteres, y con solo las diez herramientas que se usan en este repositorio, de 1.744 a 1.430. Una prueba no deja que pase de 4.000.
- **Firmas generadas desde Zod:** `grep(query, path?)`. El primer intento también mostraba los tipos, y el prompt quedó tan largo como antes. Ahora los tipos aparecen cuando hacen falta, en el error de una llamada mal escrita.
- **El error dice qué llamada falló, que no estaba en la propuesta:** en un lote de siete, el modelo recibía `ERR: Validation: repo: Required` sin saber de cuál era. Ahora termina con `Use post(issue_number: number, body, repo?)`.
- **MCP:** la firma sale del esquema del servidor, con tipos, valores posibles, objetos anidados y referencias. Antes solo tenía los nombres. Un esquema incompleto o mal formado no impide arrancar.
- **Descripciones corregidas:** `remove` decía «Remove file» y borra carpetas enteras; `replace` no avisaba que el texto tiene que aparecer una sola vez; y la lista de carpetas protegidas no incluía `.claude`, `.cursor` ni `.gemini`. Una prueba compara ahora esa lista con la real.
- **Reglas:** el prompt decía que las herramientas devuelven `undefined`. Ahora explica lo que el modelo recibe, `[write] ✓ OK`, y cómo escribir la Ə dentro de un argumento.
- **Herramientas que se quitaron:** `reloadTools`, `reloadSchemas` y `metrics`, como decía la propuesta, y además `validate`, que obligaba al modelo a copiar el JSON, y `arrange`, porque `structure` responde lo mismo. Se conservan `scene`, `qr` y `notify`: ninguna otra hace eso, y ahora cuestan pocos caracteres.
- **Una falla que no estaba anotada:** `update` con `undefined` como valor borraba el nodo sin avisar. La encontró la prueba que compara el prompt con el validador.
- **Pruebas:** se rompieron a propósito 28 protecciones. Dos no se notaban: una sobraba y se quitó, y a la otra le faltaba una prueba.
- **Sin cubrir:** no se midió con modelos reales si entienden mejor el catálogo nuevo, que es para lo que está D44.

**D48 · Borrar el código sin uso.** Terminada, salvo una decisión.

- **Lo que se quitó:** las seis funciones sin llamadas, `setTemperature`, el spinner con su dependencia `ora` (14 paquetes), `currentChannel`, `ServiceDegradedError` y el prefijo `ø`. También `cleanFormatter` de los adaptadores y `stopAllMonitoring`, que quedaron sin uso.
- **Archivos:** `tests/errores/` y `tests/guardian*.js` eran demostraciones de julio para el depurador. Están en el historial de Git.
- **Falta decidir:** `github_instruction` nunca llega al modelo. Conectarla cambia lo que publica el modo GitHub, así que la decisión sigue en el TODO.

**D46 · Arrancar más rápido.** Terminada, con más alcance que la propuesta.

- **Medido:** abrir y cerrar pasa de 2,51 a 1,52 s. Es la mediana de cinco vueltas que alternan las cinco versiones.

  | Con cada cambio | Tarda |
  | --- | --- |
  | Antes | 2,51 s |
  | Sin `ora` | 2,45 s |
  | El SDK de MCP se carga al conectar un servidor | 1,86 s |
  | `string-width` se carga al medir un texto con acentos o emojis | 1,75 s |
  | Node guarda los módulos compilados | 1,52 s |

- **`string-width`, que no estaba en la propuesta:** al cargarse arma expresiones con todos los emojis, y eso tardaba más que todo el código de Paser Mini.
- **Módulos compilados:** están en `~/.paser-mini/compile-cache/`, 3 MB. Si no se le dice otra carpeta, Node usa una en `/tmp`, donde otro usuario del equipo podría prepararla. Para activarlos antes de cargar el resto, `main.js` es ahora solo la entrada, y la aplicación está en `app.js`.
- **Un riesgo que aparecía con el cambio:** si la aplicación se cierra mientras se carga el SDK, el servidor podía arrancar después del cierre. Ahora no arranca.
- **Pruebas:** una comprueba qué módulos se cargan al abrir, para que no vuelvan sin que nadie lo note. Se rompieron a propósito 6 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** un tercio de lo que queda es `axios`, que hace falta para el primer pedido. Cargar su versión en un solo archivo ahorraría 0,2 s más, pero cambia cómo las pruebas interceptan los pedidos.

**D43 · Medir los tokens reales.** Terminada.

- **`/usage`:** muestra pedidos, entrada, lo que salió de la caché, salida y pensamiento, del último turno y de la sesión. La cuenta sigue al cambiar de proveedor.
- **Cada proveedor informa distinto,** y se verificó en su documentación. En Gemini, la salida no incluye el pensamiento y hay que sumarlo; en los demás ya está incluido. Groq lo manda aparte, en `x_groq`.
- **Streaming:** Groq, Cerebras y OpenRouter informan siempre. HuggingFace, Cloudflare, ZenMux y los servidores propios, solo si el pedido lo pide con `stream_options`.
- **NVIDIA no se cuenta:** de cuatro modelos que se miraron, el esquema de tres no admite campos que no conoce, y uno es el predeterminado. Pedirlo podía hacer fallar todos los mensajes.
- **Si un servidor rechaza el pedido por ese campo,** el mensaje se envía otra vez sin él, y no se vuelve a usar en la sesión. Si el segundo también falla, el problema era otro y se informa como siempre.
- **Sin inventar:** una respuesta interrumpida o sin datos figura como `without data`. Las bloqueadas, vacías o cortadas sí se cuentan, porque también gastan.
- **Pruebas:** con los formatos que documenta cada uno de los once proveedores. Se rompieron a propósito 17 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** `--pipeline` no muestra la cuenta, porque una corrida exitosa no debe escribir nada en stderr. No se comparó con pedidos reales, porque hacen falta las claves. `/config`, `/trunc` y la herramienta `token` siguen usando la estimación por caracteres.

**D62 · Comprobar que los modelos predeterminados responden.** Lista la herramienta; falta correrla con las claves de la persona, y eso sigue en el TODO.

- **`npm run check:models -- --live`:** le hace una pregunta corta al modelo predeterminado de cada proveedor que tenga clave, a todos a la vez, y muestra si responde, en cuánto tiempo, los tokens o el error. Se puede elegir a cuáles: `-- --live groq gemini`.
- **Igual que una sesión:** usa los mismos adaptadores, con streaming, nivel de pensamiento y límites. El sondeo que ya existía pedía un solo token y no los probaba.
- **Un intento,** para ver el primer error y no el último. Una respuesta cortada por el límite cuenta como problema.
- **Claves:** salen del entorno o del `.env` de este repositorio. Si el proveedor repite la clave en el error, se muestra su nombre. Si no hay ninguna, el comando falla en vez de decir que está todo bien.
- **El control semanal de GitHub sigue sin instalar nada:** una prueba lo corre en una carpeta sin dependencias.
- **Pruebas:** con proveedores simulados. Se rompieron a propósito 9 protecciones. Dos no se notaban: a una le faltaba una prueba, y la otra sobraba y se quitó.

**D57 · `diff` sigue un `.git` que apunta a otro repositorio.** Terminada, con más alcance que la propuesta.

- **Reproducida por siete caminos:** un archivo `.git`, un enlace, el `.git` de otro worktree, enlaces adentro de `.git`, un archivo `commondir` y dos repositorios falsos dentro del proyecto. Además de `diff`, `tree` listaba los nombres, y `restore` escribía el archivo privado dentro del proyecto.
- **La regla:** todo lo que está dentro del proyecto lo pudo preparar un tercero, así que ahí el índice y los objetos también tienen que estar adentro. Un repositorio de afuera no se puede preparar, así que alcanza con que nombre la carpeta. Git ya lo hace en los worktrees enlazados y en los submódulos.
- **Contenedores:** los submódulos usan rutas relativas y siguen funcionando en una copia con otra ruta.
- **Lo que cambia para alguien:** un repositorio creado con `--separate-git-dir` no nombra su carpeta, y se rechaza hasta correr `git config core.worktree "$PWD"`. Está en `docs/local-tools.md`.
- **`patch`** no lee el índice, y sigue andando fuera de un repositorio.
- **Pruebas:** se rompieron a propósito 14 protecciones. Tres no se notaban: dos sobraban y se quitaron, y a la otra le faltaba una prueba.

**D53 · Detalles.** Terminada, salvo uno de los trece puntos.

- **`paser-mini "hola"`** envía ese mensaje, igual que `--message`, y `--version` existe.
- **Errores previstos en un renglón:** el stack solo aparece si es un defecto del código o si están activos los diagnósticos. Además, el mismo error se mostraba dos veces, la segunda como «shutdown error».
- **Consejo según el error:** `/trunc` si la conversación no entra, revisar la clave, o `/models`. Repetir el mensaje solo se sugiere cuando la falla es pasajera.
- **Límite por minuto:** `/config` muestra el que se aplica. Un servidor de este equipo o de la red propia ya no tiene: esperaba 4 segundos entre un pedido y otro.
- **`tree`** da los nombres con acentos como son.
- **`update`** cambia solo el valor, y el resto del archivo queda igual byte por byte: sangría, saltos de línea y listas en un renglón. Si el resultado no tiene los mismos datos, escribe el archivo completo, como antes.
- **`search`** distingue una página de resultados sobre captchas de la que pide uno.
- **El texto del modelo entre sus llamadas** se muestra. Antes solo se veía el anterior a la primera.
- **`session.log`** es privado, también el que ya existía, y a los 5 MB empieza otro. El anterior queda como `session.log.1`.
- **`/connect .`** no conecta con nadie. Tampoco un texto que coincide con varios: `/connect c` elegía HuggingFace.
- **Catálogos de modelos:** esperan hasta 15 segundos en todos los proveedores.
- **`/mcp` sin `mcp.json`** dice que no hay servidores y dónde se agregan.
- **Pruebas:** se rompieron a propósito 26 protecciones. Una no se notaba y le faltaba una prueba. `search` no tenía ninguna.
- **Sin cubrir:** lo que se escribe mientras llega una respuesta se sigue mezclando con ella en la pantalla. Queda en el TODO.

**D44 · Medir si el agente completa tareas.** Lista la herramienta; falta correrla con las claves de la persona, y eso sigue en el TODO.

- **`npm run evaluate`:** le pide a un modelo real 14 tareas chicas y revisa los archivos que deja. Muestra éxito, pedidos, tokens, tiempo y las llamadas mal escritas, que son las que dicen qué no explica bien el prompt.
- **Qué miden:** leer, buscar entre veinte archivos o en uno de 4.000 renglones, corregir una línea, renombrar sin tocar un nombre parecido, encontrar un archivo que no está donde dice la persona, conservar el formato de un JSON, escribir comillas, acentos y la propia Ə, borrar solo lo pedido, y no usar herramientas cuando no hacen falta.
- **Seguridad:** cada tarea corre en un proyecto temporal, sin acceso a la shell y con otro `HOME`. La revisión nunca ejecuta lo que escribió el modelo.
- **Para comparar:** `--repeat` repite cada tarea, `--prompt` prueba otro prompt sin cambiar el código y `--output` guarda los resultados en JSON. Sirve con cualquier proveedor o con un servidor propio.
- **Pruebas:** cada tarea trae las respuestas que la resuelven. Con un modelo simulado se comprueba que se puede completar, y que no hacer nada, o solo decir que se hizo, no alcanza.
- **Sin cubrir:** no se corrió con ningún modelo real, así que todavía no se sabe si el catálogo de D41 funciona mejor que el anterior. El TODO dice cómo medir los dos.

**D51 · Poner al día la documentación.** Terminada.

- **`AGENTS.md`** reemplaza a `robots.txt` y `sitemap.xml`, que citaban doce rutas inexistentes. Dice cómo correr y probar el código, dónde está cada cosa y qué convenciones seguir.
- **Una prueba revisa todos los enlaces** de la documentación, con sus secciones, y que los comandos y archivos de `AGENTS.md` existan. El historial y las auditorías quedan afuera, porque cuentan cómo era antes.
- **`docs/cleanCode.md`** era una copia exacta de otro proyecto, sin su aviso de licencia. Ahora hay un enlace, y son 2.386 renglones menos.
- **Idiomas:** la política dice lo que se hace: referencia, código y commits en inglés; tareas e historial en español. Los planes van en `TODO.md`, y no en una carpeta que no existía.
- **Datos corregidos:** los proveedores son once; `/paste` necesita `xclip`; el sonido viene con Paser Mini; faltaba `COMPATIBLE` en la tabla de credenciales; y la arquitectura decía que el modelo recibe la hora y el apodo de cada mensaje, que solo pasa con `/true`.

**D52 · Controles más rápidos y CI más prolija.** Terminada.

- **Local:** `npm run check` recuerda los archivos que no cambiaron. El formato baja de 21 a 6 s, y ESLint, de 70 a entre 18 y 29, según lo ocupado que esté el equipo. La CI sigue corriendo todo completo.
- **CI:** cada commit de una rama se controlaba dos veces, por el `push` y por el PR. Ahora, el `push` solo cuenta en `main`. Las acciones están fijadas por SHA, y Dependabot las actualiza.
- **Paquete:** `"private": true` evita publicarlo en npm por accidente, y se quitó `versionCode`, que nada usaba.
- **Pruebas:** los 20 archivos con el nombre de una tarea, como `regression.B01` o `auditBacklog`, ahora dicen qué prueban, o están en el archivo de su módulo. Son las mismas pruebas.
- **Una prueba inestable menos:** suponía que un proceso matado desaparece al instante, y falló en una de las dos corridas de CI del mismo commit. La que estaba anotada en esta tarea ya se había corregido junto con D59.

**D53 · Lo que se escribe durante una respuesta.** Terminada. Era el último de los trece detalles.

- **Reproducido en la aplicación real:** quedaba `Endless reply second question` en un renglón, y seguía ahí después del Enter.
- **La causa:** `readline` escribe cada tecla donde está el cursor, que durante una respuesta es el final de su texto. Además, el Enter bajaba un renglón que la vista previa no contaba.
- **Ahora** la línea tiene su lugar debajo de la respuesta, aunque ocupe varios renglones. Mientras llega el texto, `readline` cambia la línea sin escribir, y la vista previa la vuelve a dibujar.
- **Pantalla llena:** la respuesta deja lugar para lo que se escribe, y si no alcanza empieza otra página. Un renglón más largo que la pantalla no se muestra hasta que termina la respuesta.
- **`Ctrl+C`:** el aviso del cierre se escribía pegado al final de la respuesta. Ahora la borra antes.
- **La salida de un `!`, los menús y los paneles** también se mezclaban con lo que se estaba escribiendo. Ahora empiezan en su propio renglón.
- **Pruebas:** en una terminal real, con un emulador que da lo que se ve en cada paso. Se rompieron a propósito 25 protecciones. Cuatro no se notaban: dos sobraban y se quitaron, y a las otras les faltaba una prueba.
- **Sin cubrir:** mientras corre una herramienta no hay vista previa, y lo escrito se borra de la pantalla cuando ella termina. Vuelve a verse con la respuesta siguiente o con el prompt, y el mensaje no se pierde.
- **`Ctrl+Z`, que había quedado sin probar:** al volver con `fg`, la respuesta seguía por la mitad y al terminar borraba renglones de la shell. Pasaba también antes. Ahora lo que había llegado queda en la pantalla, y la respuesta se escribe otra vez, completa, debajo. Se probó en una sesión real de `bash`.

**D49 · Describir los contratos principales.** Terminada, con más alcance que la propuesta: todo `src/` se controla en modo estricto.

- **`src/shared/contracts.js`** describe lo que las capas esperan unas de otras: la interfaz, la configuración, quién participa en la conversación, los mensajes, las herramientas y los servidores MCP. Para la sesión, los proveedores y la configuración completa ya había clases, así que se usan esas. `TerminalUI` y `GitHubUI` declaran que cumplen el contrato de la interfaz.
- **Modo estricto:** había 1.372 avisos y ahora no hay ninguno. `npm run typecheck` lo controla sin lista de excepciones, y tarda unos 15 segundos más.
- **Lo que apareció:**
  - `/fav` fallaba si `favorites` no era una lista en la configuración, y `/mcp`, si `mcp.json` tenía `null`. El primero está dividido en funciones chicas.
  - Varios valores de la configuración se usaban como texto sin comprobarlo. Los escribe una persona, así que ahora se convierten.
  - El adaptador base no declaraba cosas que la sesión le pide a todos los proveedores, como `providerId`, `currentModel` y `hardReset`.
- **Pruebas:** los objetos simulados pasan por `stub()`, que les da el tipo esperado y controla los miembros que sí tienen. Antes, si un método cambiaba de nombre, la prueba seguía simulando el viejo y pasaba igual. Los avisos conocidos bajaron de 90 a 73, todos en las pruebas.
- **Comprobado:** se rompieron a propósito 7 contratos, y el control de tipos los detectó todos.
- **Sin cubrir:** las pruebas y los scripts no se controlan en modo estricto.

**D50 · Menos comentarios y más útiles.** Terminada, salvo una decisión.

- **Los comandos no devuelven nada.** Eran 35 funciones que devolvían `true` aunque fallaran, cada una con un comentario que decía «True if the operation succeeded». Ahora solo `CommandHandler.handle` dice si lo escrito era un comando.
- **Registro de comandos:** el comentario de cada uno repetía su ayuda. Son 195 renglones menos.
- **ESLint** ya no pide JSDoc en las funciones flecha y permite `for...of`. Se convirtieron siete bucles y se quitaron tres excepciones.
- **Proveedores:** lo que reciben de la sesión se describe una sola vez, en los contratos, y no en cada uno.
- **La proporción no bajó:** un tercio de `src/` siguen siendo comentarios, porque los tipos de D49 ocupan lo que se quitó. La diferencia es que ahora el control de tipos los usa.
- **Falta decidir, D63:** ESLint exige describir cada parámetro, y 109 descripciones solo repiten el nombre.
- **Una prueba inestable menos:** una de `gitTools` le daba un segundo a Node para arrancar, y con el equipo en uso no alcanzaba.

**D48 · `github_instruction`, la decisión que faltaba.** Terminada: el modo GitHub ahora la usa.

- **Qué recibe el modelo:** que trabaja solo en una issue, que publique un plan corto antes de cambiar archivos, y que su último mensaje se publica solo. Se agrega al final del prompt, únicamente con `--github-mode`.
- **El texto es nuevo.** El anterior pedía hacer todo por comentarios, y la respuesta habría salido dos veces, porque Paser Mini ya la publica. También pedía actualizar los avances, y no hay una herramienta para editar un comentario.
- **Si un rol deja afuera `post`,** no se le pide el plan. `--system-instruction` reemplaza también este texto.
- **Pruebas:** con un GitHub y un modelo simulados se publican el plan, la respuesta una sola vez y el aviso final. Se rompieron a propósito 3 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** no se probó con un modelo real en una issue de verdad.

**D47 y D61, decididas.** Las notas de `push` y el plan para programadores de Z.AI se mantienen, pero por ahora no se usan. Los motivos y lo que haría falta están en las ideas del TODO.

**D64 · `Ctrl+C` corta sin cerrar.** Terminada. Era una de las ideas del TODO.

- **Antes** cerraba la aplicación, y había que empezar otra conversación: queda el texto en `session.log`, que `/c` le pide al modelo que lea. Un `!` propio solo se podía cortar así.
- **Ahora** detiene el mensaje o el comando en curso, y la conversación sigue. El modelo conserva el mensaje y se entera de lo que se había hecho, igual que cuando se le escribe mientras trabaja. Lo que se estaba escribiendo queda en la línea.
- **Para salir:** sin nada en curso hay que repetirlo, porque la respuesta pudo haber terminado justo antes. Otra tecla en el medio anula el aviso. Si algo tarda en detenerse, un aviso lo dice, y el segundo `Ctrl+C` cierra.
- **Cómo:** `ChatLoop` le da a cada mensaje o comando su propia cancelación. Las herramientas ya la encontraban con `currentSignal()`, así que `!` y `/tool` casi no cambiaron.
- **`/models` y `/mchk`** también se cortan. El primero podía esperar 15 segundos, y el segundo, eso mismo por cada modelo.
- **Un `!` cortado** no le pide al modelo que explique el resultado. El modelo lo recibe con el mensaje siguiente.
- **Texto pegado:** un `Ctrl+C` que viene adentro no convierte el resto en teclas, que podrían ejecutar un comando.
- **Pruebas:** en la aplicación real, con un modelo simulado. Se rompieron a propósito 25 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** `/reload` y `/mcp` terminan de conectar sus servidores antes de detenerse. Un mensaje que ya estaba en espera se procesa después del corte.

**D65 · Decir qué se está esperando.** Terminada. Era parte de una de las ideas del TODO.

- **Antes** no se veía nada hasta que terminaba cada cosa: el pedido al modelo, una herramienta, un `!` o la lista de `/models`.
- **Ahora** un renglón lo dice, como `Waiting for the model. Ctrl+C stops it.` La respuesta lo reemplaza, lo que se escribe va debajo, y vuelve si en el medio se muestra otra cosa.
- **Sin contar los segundos, a propósito:** algunas terminales vuelven al final con cada salida nueva, y no dejarían leer lo de arriba mientras se espera.
- **Cómo:** usa el lugar de la vista previa de las respuestas, en `src/core/responsePreview.js`. El aviso de `Ctrl+C` de D64 es ahora uno de estos.
- **De paso,** lo que se está escribiendo sigue a la vista entre una herramienta y otra, que había quedado sin cubrir en D53.
- **Pruebas:** en una terminal real, y con un emulador que da lo que se ve en cada paso. Se rompieron a propósito 19 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** Gemini, Cohere y Z.AI siguen mostrando la respuesta completa al final. La de Gemini quedó en las ideas del TODO, porque hay que probarla con una clave real. `/reload` y `/mcp` no dicen qué servidor están conectando.

**D66 · Saber qué pasa con los servidores MCP.** Terminada. Apareció al revisar D64 y D65, y cubre lo que las dos habían dejado afuera.

- **Reproducido en la aplicación real, con servidores simulados:** uno que no responde dejaba la pantalla vacía hasta un minuto al abrir. Uno que fallaba no se mencionaba, y `/mcp` lo mostraba como `[ON]`. `/mcp on 1` respondía que ya estaba activado y no volvía a intentar.
- **Ahora** la terminal dice qué servidor está conectando y, si no puede usarlo, por qué. También avisa si `mcp.json` no se puede leer, que antes solo quedaba en el registro.
- **`/mcp`** muestra `[NOT CONNECTED]` con el motivo, también si el servidor se cerró durante la sesión. `/mcp on` vuelve a intentar.
- **`Ctrl+C`** durante `/reload` o `/mcp on` sigue sin los servidores que faltan. Al abrir, cierra.
- **El teclado se lee desde antes de conectar:** lo que se escribe mientras tanto queda para la conversación, y no se mezcla con lo que hay en la pantalla.
- **Pruebas:** con servidores simulados, y en la aplicación real. Se rompieron a propósito 21 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** los servidores se conectan de a uno, así que la espera de varios lentos se suma. Hacerlo a la vez gastaría más memoria y cambiaría cuál queda cuando dos nombres chocan.

**D67 · Decir cuándo la lista de modelos es la de respaldo.** Terminada. Apareció al probar la aplicación sin ninguna clave.

- **Antes,** con Gemini y Cohere, `/models` mostraba dos o tres modelos sin aclarar que eran los que trae Paser Mini. Los demás proveedores ya lo decían.
- **Ahora** todos dicen por qué no se pudo pedir la lista, y que se muestran los modelos conocidos.
- **Cómo:** había tres copias de la misma función, y queda una sola, en el adaptador base. Cada proveedor solo dice cómo pedir su lista.
- **Pruebas:** con los diez proveedores que necesitan una clave, sin ella y sin red. Se rompieron a propósito 7 protecciones, y las pruebas las detectaron todas.

**D68 · Abrir en una carpeta de solo lectura.** Terminada. Apareció al probar la aplicación en lugares poco comunes.

- **Antes,** en una carpeta como `/etc`, terminaba con `EACCES: permission denied, mkdir '.paser-mini/log'`. Dos partes creaban esa carpeta al arrancar: el registro y las notas de `push`, aunque nadie guardara ninguna.
- **Ahora** sigue sin registro, lo dice una vez y no anuncia un archivo que no existe. Vale también si algo ocupa el lugar de `session.log`.
- **De paso,** cuando un comando falla por algo inesperado se lee `Unexpected error`, y no `Critical error in processTurn`.
- **También se probó** con una ruta con espacios y acentos, con la configuración dañada y con la carpeta de configuración de solo lectura. En los tres casos el mensaje alcanza para saber qué pasa.
- **Pruebas:** la aplicación real en una carpeta de solo lectura, con todas las herramientas. Se rompieron a propósito 9 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** si el disco se llena durante la sesión, el aviso aparece en medio de lo que se está escribiendo.

**D69 · Cerrar la ventana de la terminal.** Terminada. Apareció al probar qué queda atrás cuando la terminal desaparece.

- **Antes,** al cerrar la ventana o cortarse una conexión SSH, el proceso terminaba en el acto. Los resultados guardados para el modelo quedaban en el proyecto, hasta que otra sesión los borraba un día después.
- **En el modo GitHub era peor, por lectura:** la issue conservaba la etiqueta `paser-processing`, y las que la tienen no se vuelven a tomar.
- **Ahora** se cierra en orden, como con `/exit`: tarda un cuarto de segundo.
- **`nohup` no cambia:** Node restablece esa señal al arrancar, así que el proceso ya terminaba igual. Para dejarlo corriendo sirven `setsid`, `tmux` o `screen`.
- **Pruebas:** en la aplicación real, con un comando en marcha y un resultado guardado.

**D70 · Cambiar de proveedor sin perder la conversación.** Terminada. La eligió el agente: no estaba en el TODO.

- **Antes,** `/connect`, `/custom` y un favorito de otro proveedor empezaban otra conversación. Con planes gratuitos pasaba en el peor momento: al agotarse una cuota hay que seguir con otro, y el modelo nuevo no sabía nada de lo hecho.
- **Ahora** la conversación sigue, con las llamadas, los resultados, las imágenes y los turnos. El modelo nuevo recibe también los resultados que el anterior no llegó a leer porque su pedido falló.
- **Un aviso dice quién la va a recibir** y cuánto ocupa, porque pasa a otra empresa. No se manda nada hasta el mensaje siguiente, así que con `/reset` alcanza para empezar de nuevo.
- **Cómo:** hay tres maneras de guardar el historial: la de Gemini, la de Cohere y la de los otros nueve. `neutralConversation()` lo pasa a una sola, y el adaptador nuevo lo recibe como si fueran mensajes suyos.
- **De paso,** cuando se agota una cuota, el error también sugiere `/connect`.
- **Pruebas:** los tres formatos con cada uno de los otros diez proveedores, y la aplicación real con Gemini, Groq y Cohere simulados. Se rompieron a propósito 18 protecciones, y las pruebas las detectaron todas.
- **Sin cubrir:** no se probó con modelos reales. Si la conversación no entra en el modelo nuevo, hay que acortarla con `/trunc`.

**D71 · `/trunc` borraba lo más reciente.** Terminada. Apareció al revisar cómo se agrupan los turnos para D70.

- **Reproducido con el código real:** con `/trunc` activado y dos `!` en la conversación, el modelo recibía «Explain the result of my ! shell command» sin el resultado, y conservaba turnos más viejos.
- **La causa:** lo que se agrega fuera de un pedido no tenía turno, y todo eso se borraba junto, en el lugar del primero. Pasaba con la salida de `!`, `/tool` y `/ssh`, con los mensajes interrumpidos y con las notas sobre herramientas detenidas. En Cohere, que une los mensajes seguidos, se podía borrar hasta la pregunta en curso.
- **Ahora** lo que el modelo todavía no respondió va con el mensaje siguiente.
- **Pruebas:** con diez proveedores. Se rompieron a propósito 8 protecciones: una sobrevivió, porque nada probaba que se rechace un segundo pedido simultáneo, y ahora tiene su prueba.

**D72 · `--continue`, retomar una conversación.** Terminada. Era una de las ideas del TODO.

- **Antes,** al cerrar solo quedaba el texto en `session.log`, que `/c` le pide al modelo que lea. Los resultados de las herramientas se perdían.
- **Ahora** `paser-mini --continue` abre la última conversación del proyecto y muestra cómo terminó. `/continue` ofrece las otras, por si uno se olvidó de la opción al abrir. Al salir, un renglón lo recuerda.
- **Con cualquier proveedor,** porque se guarda en el formato común de D70. El prompt es siempre el actual.
- **Se guarda después de cada respuesta del modelo.** Si el proceso muere en medio de una tarea, por ejemplo sin memoria, se pierden solo los resultados de las últimas herramientas, y el modelo se entera de cuáles.
- **Archivos que cambiaron:** el modelo recibe un aviso de que la conversación estuvo cerrada, para que los vuelva a leer. Sin eso podría escribir uno como era antes.
- **Dónde:** en la carpeta de la persona, y no en el proyecto, porque un repositorio ajeno podría traer una preparada. Quedan las últimas diez de cada proyecto, y las herramientas del agente no pueden abrirlas.
- **Costo:** la primera versión reescribía todo el archivo cada vez. Con una conversación larga tardaba hasta medio segundo, y una vez 3 segundos esperando al disco. Ahora agrega solo lo nuevo: 23 ms con 200.000 tokens y 85 con un millón.
- **Dos sesiones con la misma conversación** no se pisan: cada una sigue en su archivo.
- **Pruebas:** en la aplicación real, también matando el proceso en medio de un comando. Se rompieron a propósito 41 protecciones. Una sobrevivió, la de una sesión que sigue escribiendo después de que otra cambió su archivo, y ahora tiene su prueba.
- **Sin cubrir:** `--pipeline` y `--github-mode` no guardan ni retoman. Después de retomar, `/rewrite` no puede reemplazar el último turno.

**D73 · Los paneles no entraban en la terminal.** Terminada. Apareció al mirar el menú de `/continue` en una terminal angosta.

- **Antes,** el marco medía lo que pedía el texto más largo. `/help` ocupa 97 columnas, así que en una terminal de 80 se veía con los bordes partidos y un renglón vacío después de cada comando. En una más angosta pasaba también con `/config` y los menús.
- **Ahora** los textos largos siguen en el renglón de abajo, alineados con su columna, como ya hacían las tablas. Si hay lugar, todo se ve igual que antes.
- **Pruebas:** la ayuda completa a 80 y 40 columnas, sin que falte ningún texto, y en la aplicación real. Se rompieron a propósito 8 protecciones, y las pruebas las detectaron todas.

**D74 · Apodos que también son un rol.** Terminada. Apareció al revisar la conversión de D70.

- **Antes,** con `/nick assistant` el modelo recibía toda la conversación como un solo mensaje de la persona. Si el agente se llamaba `user`, pasaba al revés.
- **Ahora** los roles que escribe la aplicación se reconocen primero, y el apodo no cambia quién habla.
- **Una prueba inestable menos:** en una corrida con cobertura, dos comandos de `runCommand` no habían impreso nada al medio segundo, que era todo su tiempo. Sola pasa siempre. Ahora tienen dos segundos.

**D75 · El motivo de los errores de Cerebras y Cloudflare.** Terminada. Apareció al buscar cómo dice cada proveedor que un pedido no entra.

- **Antes,** cualquier error de esos dos se veía como `Request failed with status code 400`, también una clave inválida o la cuota agotada. El código solo leía `error.message`, que es como lo escribe OpenAI. Cerebras lo manda en `message`, Cloudflare en una lista `errors`, y algunos servidores de HuggingFace como un texto en `error`.
- **Ahora** se lee en las cinco formas. En Cerebras, además, se sugiere `/trunc` cuando la conversación no entra.
- **De dónde salen los formatos:** de respuestas reales que otros proyectos publicaron: la de [Cloudflare](https://github.com/UKGovernmentBEIS/inspect_ai/issues/7550), grabada el 2026-12-22, y la de [Cerebras](https://github.com/dcdpr/jp/pull/1079). No se probaron con una clave.
- **Sirve para D62:** `npm run check:models -- --live` muestra ese mismo motivo.

**D76 · El control de tipos, un tercio más rápido.** Terminada. Era una mejora chica que había quedado anotada.

- **Medido en este equipo:** `npm run typecheck` pasó de 68 a 48 segundos. Hace dos pasadas que no dependen una de la otra, y ahora corren a la vez.
- **El costo es memoria:** el pico sube de 534 a 842 MB. Por eso solo lo hace si hay 1,2 GB libres, y si no, sigue de a una.
- **Comprobado** con un error normal y otro del modo estricto puestos a propósito: informa los dos y termina con código 1.

**D77 · Recortar sin perder la conversación.** Terminada. Es la base de D78: antes de recortar sin que nadie lo pida, no se tiene que perder nada.

- **Antes,** `/trunc` borraba los turnos viejos del historial, también del archivo de `/continue`. Al subir el límite o pasar a un modelo más grande ya no estaban.
- **Ahora** lo que no entra se deja fuera del pedido y vuelve a la conversación cuando termina.
- **También cambia el orden.** Si el turno en curso no entraba, se acortaban todos sus textos por igual: el pedido de la persona, las llamadas y el archivo recién leído. Ahora se acortan primero los resultados de herramientas más viejos, que son lo que más ocupa y se puede volver a pedir. Después salen los turnos viejos, y lo que escribió la persona queda para el final.
- **El modelo se entera de que falta una parte,** y de que puede buscarla en `session.log`, en vez de inventarla.
- **Caché del proveedor:** cada vez que hay que recortar se libera un cuarto del lugar. Así el comienzo de los pedidos siguientes no cambia, y Groq no lo cuenta en su cuota.
- **Imágenes:** contaban por el tamaño del archivo. Con `/trunc`, una foto podía dejar afuera casi todo lo demás. Ahora cuentan 2.048 tokens.
- **Dos fallas de la primera versión, encontradas por sus pruebas:** el comienzo del pedido cambiaba igual, porque el margen dependía de la cantidad de mensajes, y se quitaban turnos viejos solo para dejar ese margen.

**D78 · Una conversación que no entra en el modelo sigue sola.** Terminada. Era la idea «Contexto lleno» del TODO.

- **Antes,** cuando el historial ya no entraba, cada mensaje nuevo fallaba hasta adivinar un número para `/trunc` o borrar todo con `/reset`. En `--pipeline` y `--github-mode` no había salida.
- **Ahora** el rechazo enseña cuánto acepta el modelo, se deja afuera lo más viejo con el orden de D77 y se reenvía el mensaje. Un aviso lo dice la primera vez, y `/config` muestra el límite. No se guarda: otro modelo empieza sin él.
- **Los números salen del error,** como `Limit 8000, Requested 12203`. Los proveedores cuentan tokens reales y acá se estiman, así que lo que se usa es la proporción. Con ella alcanza con un solo reenvío. Si el error no dice nada, cada intento es un tercio más corto, hasta cinco.
- **Unos proveedores cuentan la reserva para la respuesta y otros no,** y casi ninguno lo aclara: se deduce de los mismos números. La primera versión los trataba igual, y la prueba en la aplicación real mostró que a un servidor propio le quedaban unos 300 tokens para contestar.
- **Más lugar en los planes gratuitos:** la respuesta reservaba 4.096 tokens, la mitad de los 8.000 por minuto de Groq. Ahora reserva un tercio de lo que acepta un modelo chico.
- **De paso,** los servidores propios, HuggingFace y ZenMux recibían dos veces el pedido rechazado, por un campo opcional que nada tenía que ver.
- **De dónde salen los mensajes:** 24 textos reales, de la documentación, del código de vLLM y llama.cpp, y de informes públicos de otros agentes. Están en `tests/contextOverflow.test.js`.
- **Pruebas:** diez proveedores simulados, cada uno con su forma de rechazar y de contar, y la aplicación real en una terminal. Entre D75, D77 y D78 se rompieron a propósito 84 protecciones. Seis no las detectaba nadie, y ahora tienen su prueba.
- **Sin cubrir:** no se probó con modelos reales. Z.AI solo recibe lo que es común a todos. Ollama no rechaza: ignora el comienzo sin avisar, y desde acá no se puede saber.

**D79 · Seguir las instrucciones de `AGENTS.md`.** Terminada. Era una de las ideas del TODO.

- **Qué es:** un archivo en la raíz del proyecto que dice cómo trabajar en él, por ejemplo qué comando corre las pruebas. Lo comparten varios agentes, y este repositorio ya tiene el suyo.
- **Ahora** su contenido va al final del prompt del sistema. Antes el modelo solo se enteraba si lo abría por su cuenta.
- **Pasa por la aprobación del proyecto,** como el rol: un repositorio ajeno podría traer instrucciones que perjudiquen a la persona. Se pregunta la primera vez y cada vez que cambia. `--pipeline` y `--github-mode` lo ignoran si nadie lo aprobó.
- **Costo:** viaja en cada pedido, así que entran los primeros 10.000 caracteres, unos 3.000 tokens. Si es más largo, el modelo sabe desde qué línea leer el resto. El de este repositorio ocupa unos 800 tokens.
- **Enlaces:** uno que salga del proyecto o que lleve a un archivo con credenciales se ignora, porque su contenido llegaría al proveedor. Uno a `CLAUDE.md`, que es habitual, funciona.
- **Pruebas:** en la aplicación real, con la pregunta incluida. Se rompieron a propósito 14 protecciones. Una no la detectaba nadie, la de no preguntar cuando no hay herramientas, y ahora tiene su prueba.
- **Sin cubrir:** solo se usa el de la carpeta donde se abre Paser Mini, no los de sus subcarpetas ni los de las que la contienen.

**D80 · `/execute ask`, permiso para cada comando.** Terminada. Era una de las ideas del TODO.

- **Antes** era todo o nada: con `/execute on` el agente corre cualquier comando con los permisos de la persona, y con `off` no puede ni correr las pruebas.
- **Ahora** `ask` muestra cada comando y espera. `y` lo permite, `a` permite todos hasta salir, y Enter lo rechaza. Si se escribe otra cosa, también lo rechaza y el modelo la recibe como motivo: «no borres nada, solo listalo».
- **El comando se ve completo,** y los caracteres invisibles o que invierten el texto, como escapes. Si no, uno preparado podría mostrar algo distinto de lo que corre.
- **Lo que se estaba escribiendo** cuando aparece la pregunta no se toma como respuesta, y vuelve al renglón después. `Ctrl+C` o un comando como `/exit` detienen al agente.
- **Sin una persona que conteste,** en `--pipeline` y `--github-mode`, equivale a `off`.
- **Confianza:** un proyecto que lo traiga en su configuración también necesita aprobación. Aceptar que pregunte no es aceptar que deje de preguntar.
- **Pruebas:** en la aplicación real y con cada respuesta posible. Se rompieron a propósito 29 protecciones. Seis no las detectaba nadie, y ahora tienen su prueba.
- **Sin cubrir:** no recuerda permisos por comando, como «siempre `npm test`». Las herramientas de los servidores MCP no pasan por acá, igual que antes.

**D81 · Tareas largas en un modelo chico.** Terminada. Apareció al simular 40 pasos con el límite del plan gratuito de Groq.

- **Qué se veía:** de cada paso viejo queda al menos la llamada y un resumen de su resultado. Con muchos pasos, eso ocupaba el lugar del último resultado, que llegaba cortado en 5 de los 40. Con unos 60 no habría entrado nada y la tarea terminaba con un error.
- **Ahora** salen también los primeros pasos, cada llamada con su resultado, y el modelo recibe una nota al lado de su pedido: ya trabajó en esto y no tiene que empezar de nuevo. En la misma simulación, los 40 resultados llegan completos.
- **Un último resultado enorme** no se lleva el lugar de todo lo demás: primero baja a la mitad del espacio.
- **De paso:** el aviso salía dos veces, y ante varios rechazos seguidos se rinde solo si el pedido nuevo no es más corto que el anterior.
- **Pruebas:** la simulación quedó como prueba permanente. Se rompieron a propósito 19 protecciones. Cinco no las detectaba nadie, y ahora tienen su prueba. Un margen que se había agregado para los campos de cada proveedor se quitó, porque al medirlo casi nunca hacía falta.

**D82 · Gemini y su tope de tokens por minuto.** Terminada. Apareció al revisar qué casos no cubría D78.

- **Antes,** si la conversación tenía más tokens de los que el plan gratuito da por minuto, 250.000 en muchos modelos, cada mensaje esperaba y fallaba cinco veces, aunque el modelo acepte un millón. Gemini lo informa con el mismo 429 que un exceso de pedidos, y siempre sugiere esperar.
- **Ahora** se compara el tope con el tamaño del pedido. Si no entra en un minuto, se reenvía sin lo más viejo, como en D78. Si entra, se espera igual que antes.
- **El formato** sale de un [error real publicado](https://github.com/zwave-js/log-analyzer/issues/3).
- **Sin cubrir:** no se probó con una clave. El tamaño es estimado, así que un pedido apenas mayor que el tope puede esperar en vano una vez.

**D83 · Gemini muestra la respuesta a medida que llega.** Terminada. Era una de las ideas del TODO.

- **Antes,** con el proveedor inicial se veía `Waiting for the model` hasta que la respuesta aparecía completa. Los demás proveedores ya la mostraban por partes.
- **Cómo:** se pide con `streamGenerateContent`, y las partes se unen con la forma de una respuesta completa. Así el resto no cambia: los bloqueos, las llamadas rechazadas que se recuperan, el aviso de respuesta cortada y los tokens.
- **Si la conexión se corta** o Gemini informa un error a mitad de la respuesta, se borra lo mostrado y se vuelve a pedir.
- **`"streaming_enabled": false`** en la configuración vuelve a lo anterior, por si algo no anda.
- **De paso,** la lectura de eventos quedó en un solo lugar, `src/infrastructure/serverEvents.js`, para Gemini y para los otros ocho.
- **De dónde sale el formato:** de la referencia de la API y del código de la biblioteca oficial de Google.
- **Pruebas:** con la respuesta cortada en pedazos de 7 bytes, y en la aplicación real contra un Gemini simulado. Se rompieron a propósito 26 protecciones. Tres no las detectaba nadie, y ahora tienen su prueba.
- **Con una clave real, el 2026-12-28:**
  - `gemini-3-flash-preview` mandó ocho párrafos en 29 partes, entre los 7,7 y los 10,5 segundos. También cortó una respuesta en el límite de salida, con su aviso, y corrigió un archivo en siete pedidos con herramientas. Uno de los siete dio 429 y se repitió solo.
  - `gemini-3.6-flash` se interrumpió a mitad de la respuesta, y los tokens quedaron contados.
  - `gemini-4-helium` tardó 56 segundos y mandó todas las partes juntas, así que con él no se nota la diferencia.
- **Lo que no cambia:** mientras el modelo piensa no llega texto, y sigue `Waiting for the model`. Eso puede ser la mayor parte de la espera.
- **Sin cubrir:** ni un bloqueo de seguridad ni una llamada rechazada aparecieron con la API real. Solo se probaron simulados.
