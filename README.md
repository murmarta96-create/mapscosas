# Catálogo y cartas de Mallorca

El catálogo reúne restauración y ocio con los alojamientos que tienen al menos un servicio documentado de desayuno, comida, cena o bufé. Usa las Signaturas del GOIB como identificadores, por ejemplo `R/6294`. [Registro de restauración y entretenimiento](https://intranet.caib.es/opendatacataleg/es/dataset/empreses-restauracio-entreteniment-mallorca) · [Registro de alojamientos](https://intranet.caib.es/opendatacataleg/es/dataset/allotjaments-turistics-mallorca)

## Ejecutar

Con Node.js 22.1 o posterior, instala las dependencias y genera el catálogo local.

```powershell
npm ci
npm run plan
npm run buscar -- "plaça vuit"
```

Para consultar SerpApi, copia `.env.example` a `.env` y rellena `SERPAPI_API_KEY`. También puedes definir la variable de entorno. `npm run cartas` procesa todo el catálogo y actualiza sus dos archivos al terminar el lote.

```powershell
npm run cartas
npm run cartas -- --solo-restaurantes --id "R/6294"
npm run cartas -- --alojamientos
```

`--id AG/373` procesa las fichas de restauración vinculadas al alojamiento. Para los alojamientos sin ficha vinculada, el bot usa el primer nombre de restaurante documentado o el nombre del alojamiento. `--municipio`, `--limite` y `--output ruta` acotan el trabajo o cambian el destino. `npm run enlaces` actualiza las fichas de Maps. `node bot.mjs --actualizar-caib` descarga el GeoJSON oficial.

## Buscar y abrir cartas

`cartas/catalogo-mallorca.csv` contiene el catálogo para Excel. Ábrelo como UTF-8 con separador `;` e importa **Código postal** como texto. Las primeras columnas son **Nombre**, **Carta o menú** y **Google Maps**. Cada ruta de PDF se guarda junto al enlace de la ficha de Maps de origen. Si hay varias cartas en una fila, las rutas y enlaces se muestran en el mismo orden. Las rutas son relativas a `cartas/`. `cartas/catalogo-mallorca.json` guarda cada pareja de PDF y enlace por separado.

Los locales vinculados a un alojamiento se agrupan en su fila. El catálogo también reúne las licencias de restauración con el mismo nombre, dirección con número, municipio, estado y titular. Las Signaturas y categorías vinculadas aparecen en sus propias columnas. Cada perfil de restauración puede aportar su propio PDF.

```powershell
npm run buscar -- "palma carrer marina"
npm run buscar -- "R/6294"
npm run buscar -- --output "D:\datos\cartas" "R/6294"
```

`cartas/maps-por-id.json` es el índice de consulta. Guarda nombre, dirección original, calle y número cuando constan, código postal, municipio, coordenadas, enlace de Maps, web y ruta del PDF cuando están disponibles. Las fichas verificadas en el archivo del proyecto se reutilizan si coinciden con el registro actual. Las fichas pendientes tienen un enlace de búsqueda. La consulta por número de registro de un alojamiento muestra también los enlaces de sus restaurantes vinculados.

```text
entrada/
  caib.geojson
  fuente.json
cartas/
  maps-por-id.json
  restaurantes/R%2F6294/
    caib.json
    google-maps.json
    manifest-cartas.json
    carta-<id-foto>.jpg
    carta.pdf
```

Los JSON de planificación, enlaces, cola y resúmenes permiten consultar el avance. El manifiesto guarda las URLs originales de las fotos y el cursor de la última página procesada. Cada foto de Menú ocupa una página del PDF. La búsqueda local funciona con archivos guardados y admite mayúsculas y acentos indistintamente.

## Cobertura y reanudación

- SerpApi filtra directamente por la categoría Menú, `CgIYIQ`. El PDF contiene las fotos que Maps devuelve para esa categoría. `sin_seccion_carta` indica que esa consulta no devolvió fotos utilizables de la categoría. [Documentación de Google Maps Photos](https://serpapi.com/google-maps-photos-api)
- `--max-api-requests` limita los intentos de búsqueda y fotos por ejecución. `--max-pages` limita las páginas de fotos por local y ejecución. Repitiendo el comando, el bot continúa desde el cursor guardado y reutiliza las imágenes descargadas.
- Si se borra el PDF, repetir el comando permite regenerarlo con las fotos guardadas. `--reintentar-finales` vuelve a consultar también los estados terminados. `requiere_revision` identifica coincidencias dudosas de Maps.
- `Ctrl+C` guarda el avance. Si una ejecución se cierra de golpe y deja `.enlaces.lock`, comprueba que el proceso haya terminado antes de retirar el archivo.

## Alojamientos de Mallorca

`data/alojamientos-mallorca/alojamientos-confirmados.json` es la lista comercial. Cada ficha tiene una fuente revisada que documenta al menos uno de los campos de desayuno, comida, cena o bufé, con fecha de consulta. Los campos restantes quedan como `null` cuando falta documentación.

`data/alojamientos-mallorca/alojamientos.json` conserva el cruce de los 1.874 registros del GOIB con el provisional, las consultas automáticas y las revisiones individuales. Las fichas descartadas conservan su motivo. Las fichas que comparten restauración apuntan a una ficha principal. Las coincidencias confirmadas con la lista anterior reutilizan sus identificadores.

```powershell
python scripts/generar-alojamientos.py data/alojamientos-mallorca/consultas-automaticas.jsonl
```

## Leer cartas y cruzar con UCO

```powershell
npm run leer-cartas -- --id "R/7466"
npm run leer-cartas -- --id "R/7466" --segmentar
npm run analizar-uco
```

El OCR lee las fotos descargadas y guarda `lectura-carta.json` con texto por foto, bloques, enlace original y confianza. Descarga los modelos de español, catalán e inglés la primera vez. `--idiomas` elige los idiomas y `--output` indica otra carpeta de cartas.

`--segmentar` usa la adaptación del código adjunto. Envía a OpenAI el texto de cada foto y guarda las secciones y palabras clave junto al OCR original. Los rangos y palabras clave se comprueban contra ese texto. Este paso requiere `OPENAI_API_KEY` en `.env`. El OCR y sus secciones quedan pendientes de cotejo con la foto. [Documentación de salidas estructuradas](https://developers.openai.com/api/docs/guides/structured-outputs)

El análisis UCO cruza las cartas transcritas o estructuradas del catálogo anterior con los alojamientos confirmados. Para agregar una carta de Google Maps, coteja el OCR con las fotos y guarda `carta-revisada.json` junto a `lectura-carta.json`. Incluye `fecha_revision` con formato `AAAA-MM-DD` y `platos` con `nombre`, `pagina`, `sha256` de la foto que figura en la lectura e `ingredientes_explicitos` cuando consten. Cada propuesta enlaza su carta o foto y cita la referencia UCO. El resultado queda en `data/alojamientos-mallorca/oportunidades-uco.json`.

`data/alojamientos-mallorca/carta-son-sabater-fuente-oficial.pdf` se preparó con la imagen publicada en la [web de Zafiro](https://www.zafirohotels.com/info/SonSabater/HtmlCena/carta.html#Espa%C3%B1ol). La descarga de Google Maps utiliza su propio manifiesto en `cartas/`.

Ejecuta `npm test` para verificar el flujo con SerpApi simulado. Los [scripts y datos anteriores](docs/ARCHIVO-DEL-CHAT.md) forman parte del archivo del proyecto.
