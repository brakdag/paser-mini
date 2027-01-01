# Historial del TODO archivado — 2027-01-01

**D89 · Esperar con `sleep`.** Terminada. La pidió la persona: en el navegador, un video u otro contenido puede tardar más que el DOM, y el agente no tenía cómo esperarlo.

- **Lo que había:** `execute("sleep 10")`, que necesita `/execute`, y `wait_for` de Chrome DevTools, que espera a que aparezca un texto y sin `timeout` se rinde a los 5 segundos. No sirve para algo que no cambia el texto.
- **`sleep(ms)`** espera entre 1000 y 60000 milisegundos. Menos de 1000 se rechaza, porque casi siempre son segundos escritos por error, y el modelo recibe cómo se escribe.
- **Un solo pedido:** las llamadas de una respuesta corren en orden, así que el modelo puede abrir la página, esperar y mirarla sin otro pedido en el medio.
- **Se interrumpe enseguida** con `Ctrl+C`, `/pause` o un mensaje.
- **Sin agrandar el prompt:** estaba a 8 caracteres de su tope de 4000, que no se subió. Para hacerle lugar se acortaron las descripciones de `diff`, `restore`, `issues`, `analysis`, `remove` y `tree`.
- **Pruebas:** con el reloj simulado, la llamada siguiente no empieza antes de los 10 segundos; una interrupción termina la espera; los valores fuera de rango se rechazan.
- **Sin cubrir:** no se probó con un modelo real ni con el navegador por MCP.
