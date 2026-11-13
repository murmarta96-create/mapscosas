# Material de este chat

Este repositorio contiene el bot actual preparado para SerpApi y el material generado anteriormente en el mismo chat. La ampliación del repositorio no ejecuta nuevas búsquedas ni descargas.

- `src/`, `bot.mjs`, `test/`: implementación actual del bot, con ejecución y descarga explícitas.
- `entrada/`: copia local del registro CAIB utilizada para preparar el bot.
- `cartas/`: JSON de planificación, enlaces por ID y colas. Los registros pendientes no tienen una ficha verificada.
- `scripts/`: scripts anteriores de conversión del registro, recopilación de fuentes y cruce con el catálogo UCO. Son independientes del punto de entrada del bot.
- `data/restaurantes-mallorca/`: datos, fuentes, cartas e imágenes que ya se habían obtenido antes de detener aquella recopilación, además del catálogo UCO aportado en el chat.
- `docs/archivo-chat-inventario.json`: inventario de esa exportación.

Los JSON anteriores son una fotografía del trabajo de aquella fase: no acreditan cobertura completa de cartas ni validación comercial de las propuestas. Los registros externos no conciliados pueden corresponder a duplicados del registro oficial. Las menciones en reseñas no equivalen a platos confirmados en una carta.

Los snapshots HTML se han preparado para archivo: se han retirado sus scripts ejecutables y campos de sesión. Se conservan los datos JSON-LD y el contenido HTML de consulta. Los scripts pueden volver a descargar las fuentes cuando se ejecuten expresamente; los snapshots archivados no son una copia ejecutable íntegra de las webs.

La configuración privada, las claves API, los tokens y las credenciales no se incluyen. El fichero `.env.example` contiene únicamente el nombre de la variable que hay que configurar. Los valores ficticios de las pruebas no son credenciales reales.

El repositorio no incluye el código ajeno a este trabajo que estaba en la carpeta de marketing antes de comenzar el chat. Para ejecutar el bot actual, utiliza las instrucciones del README principal.

Las fuentes públicas se conservan con sus URLs y atribuciones. La fuente CAIB identifica al Consell de Mallorca y al catálogo Dades Obertes GOIB. Las cartas y fotografías mantienen los derechos de sus autores; incluirlas como evidencia no concede una licencia de reutilización.
