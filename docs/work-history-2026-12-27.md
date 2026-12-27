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
