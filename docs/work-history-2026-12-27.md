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
