# Historial del TODO archivado — 2026-12-31

**D86 · Pausar al agente con `/pause` y seguir con `/resume`.** Terminada. La pidió la persona: mientras el agente usa el navegador, a veces quiere hacer una parte a mano. Un mensaje como «pará» le devuelve el turno al modelo, que sigue trabajando, así que lo frenaba con `/trunc 0` y después escribía «continúa».

- **`/pause`** corta el turno, como cualquier comando que no es inmediato, y no le envía nada al modelo. Hace lo mismo que `Ctrl+C`, con un nombre fácil de encontrar.
- **`/resume`** le pide al modelo que siga y que primero mire el estado actual, porque la persona pudo cambiar algo. Un mensaje común también lo hace seguir.
- **Corta, no suspende:** el comando o la herramienta en marcha se detiene, y el modelo se entera de lo que alcanzó a hacer. Esperar a que termine el paso necesitaba más código, y la persona ya usaba el corte.
- **La tecla Pausa no se agregó:** las terminales, por lo general, no se la mandan a los programas.
- **Pruebas:** en una terminal real con un modelo simulado: `/pause` detiene un comando del agente sin otro pedido al modelo, y `/resume` envía lo que se había hecho y el mensaje.
- **Sin cubrir:** no se probó con un modelo real ni con el navegador por MCP. Una acción del navegador que ya empezó puede terminar igual.

**D87 · Lo que el modelo dice entre sus pasos, en `session.log`, y el nivel de `/think` en `/config`.** Terminada. La pidió la persona: esas líneas `* thought:` le servían para recuperar el contexto, y ya casi no aparecían.

- **Causa:** el prompt del sistema dejó de pedirlas el 2026-06-16, en `af203bc`. Desde entonces dependía de cada modelo, y muchos llaman a sus herramientas sin decir nada.
- **Ahora** el prompt pide una oración corta antes de las llamadas: qué encontró, qué hace después y por qué. Es texto de la respuesta, así que también queda en la conversación y ocupa algunos tokens.
- **La terminal ya no lo muestra,** porque la persona no quiere leerlo. Se ve mientras llega la respuesta y después se borra. `--pipeline` y `--github-mode` lo siguen informando en sus diagnósticos.
- **El razonamiento interno no se guarda:** puede tener miles de tokens en cada paso, y no todos los proveedores lo envían.
- **`/config`** muestra el nivel de `/think`, y si es el que viene por omisión.
- **Pruebas:** en una terminal real con un modelo simulado, el texto está en `session.log` y no en la pantalla.
- **Sin cubrir:** no se probó con un modelo real; alguno puede no hacer caso. Si un modelo explica algo importante junto a una llamada, solo queda en el log. Con Z.AI, sin un nivel elegido, `/config` dice `medium (default)`, pero se envía `low`.

**D88 · Elegir con `/budget` cuánto lugar tiene el modelo para pensar y responder.** Terminada. La pidió la persona, que prefiere regular a mano `/trunc`, `/think` y `/rpm` en vez de un ajuste automático.

- **El problema:** Nemotron 3.5 Super reserva 32768 tokens para la salida, y `/trunc` los incluye. En una simulación con `/trunc 25000`, el modelo recibía 3 de 19 mensajes y el último resultado cortado a 128 caracteres, sin que se supiera por qué.
- **`/budget <n>`** guarda `max_tokens`, que ya existía pero solo se cambiaba a mano en el archivo. `/budget 0` vuelve al límite de cada modelo. No interrumpe al agente ni agrega pedidos.
- **Muestra lo que se envía,** no lo que se reserva: en Gemini y OpenRouter son distintos.
- **El aviso:** `/budget` y `/trunc` dicen cuánto queda para la conversación si la salida ocupa más de la mitad. No cambian nada por su cuenta.
- **No es un tope solo para el pensamiento:** la documentación de NVIDIA dice que en la variante VL de este modelo ese tope deja la respuesta vacía.
- **Medición de la persona en build.nvidia.com:** sin 429 con `/trunc 25000` a unas 7 RPM, sin la reserva grande, y con `/trunc 60000` a 3 RPM. Los dos dan unos 180.000 tokens por minuto, contando la reserva. NVIDIA no lo documenta.
- **Pruebas:** todos los proveedores reales, con transporte simulado, envían el valor elegido y vuelven al suyo con 0.
- **Sin cubrir:** no se probó con un modelo real. Los reintentos por un 429 siguen sin respetar `/rpm`.
