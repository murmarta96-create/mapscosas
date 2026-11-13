# Bot CAIB → Google Maps → Cartas, con SerpApi

Proyecto independiente en JavaScript, sin dependencias npm. Requiere **Node.js 22 o posterior** y una clave de **SerpApi**. No utiliza la API ni la clave de Google Cloud.

El [archivo del chat](docs/ARCHIVO-DEL-CHAT.md) describe los datos, imágenes y scripts anteriores que también se conservan en este repositorio. El punto de entrada del bot actual sigue siendo `bot.mjs`.

**Estado actual: preparado, sin búsquedas reales ni descargas de cartas ejecutadas.** Las pruebas utilizan datos ficticios. Ejecutar sin opciones solo genera archivos locales a partir del registro CAIB ya descargado.

## Configuración

Obtén la clave en tu [cuenta de SerpApi](https://serpapi.com/manage-api-key). En PowerShell:

```powershell
cd "C:\Users\marta.mur\Documents\mcp-rrss\caib-cartas"
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Completa y guarda:

```dotenv
SERPAPI_API_KEY=TU_CLAVE_DE_SERPAPI
```

Si ya existía un `.env` de una configuración anterior, añade esta variable. No se convierte una clave de Google Cloud en una de SerpApi. `.env` está excluido de Git; no publiques su contenido.

## Modos separados

### 1. Preparar los datos sin consultar SerpApi

```powershell
node bot.mjs
```

Lee `entrada/caib.geojson` y genera los JSON de planificación, el índice por ID y la cola de descargas. No consulta fichas, categorías ni cartas, ni descarga imágenes. Los enlaces de ficha siguen en `null` hasta localizar cada establecimiento.

Para actualizar únicamente el registro público del Govern:

```powershell
node bot.mjs --actualizar-caib
```

Ese comando descarga exclusivamente el GeoJSON del CAIB. También se acepta `--input C:\datos\caib.geojson` para usar otra copia del mismo formato.

### 2. Localizar fichas, sin consultar cartas

**No ejecutado durante la preparación.** Cuando decidas comenzar, una prueba pequeña sería:

```powershell
node --env-file=.env bot.mjs --run --limite 5 --max-api-requests 5
```

`--run` llama al motor `google_maps` de SerpApi para buscar cada establecimiento. No llama al motor de fotos. Compara nombre, dirección y coordenadas con el CAIB y deja los casos dudosos para revisión. Si lo identifica, guarda `place_id`, `data_id` y un enlace de Maps anclado a la identidad encontrada.

El enlace se construye con el `place_id` devuelto por SerpApi. Si no hay `place_id`, se obtiene el CID de `data_cid` o de la parte correspondiente del `data_id`. No se considera una URL de búsqueda por nombre como una ficha verificada. `url_origen` identifica el método empleado.

Sin `--limite` ni filtros recorre todos los registros del CAIB, en su orden original. La configuración por defecto admite hasta 100 intentos API por ejecución; al alcanzarlos guarda el avance y termina con código 2. Repite el comando para continuar con los pendientes. Ajusta ese techo a tu cuota y presupuesto antes de lanzar toda la lista.

### 3. Descargar fotos de Carta, solo con autorización explícita en el comando

**Preparado para más adelante; no ejecutado.** La descarga requiere ambas opciones:

```powershell
node --env-file=.env bot.mjs --run --descargar-cartas --limite 5 --max-api-requests 30
```

Primero localiza las fichas seleccionadas. Si esa fase no se detiene por cuota o error global, procesa las fichas verificadas que tienen `data_id`:

1. Consulta `google_maps_photos` para descubrir las categorías.
2. Busca la categoría `Menu`, `Menú` o `Carta` y usa la ID devuelta para ese local.
3. Consulta solo esa categoría y recorre `next_page_token` hasta agotarla.
4. Descarga las imágenes originales, valida su contenido y conserva origen y autor cuando esté disponible.

Las fotos generales de la llamada de descubrimiento nunca se descargan. No se utiliza una categoría fija que pudiera corresponder a otra sección. Si el proveedor no devuelve categorías, se registra un error reintentable; si devuelve categorías sin Carta, queda `sin_seccion_carta`.

No se extraen platos, precios ni texto por OCR: este bot guarda las fotos de la sección Carta. La clasificación y la antigüedad de las fotografías dependen de Maps y del proveedor.

## Organización por ID del CAIB

```text
cartas/
  plan-enlaces.json
  enlaces-google-maps.json
  maps-por-id.json
  cola-bot-cartas.json
  resumen-enlaces.json
  resumen-cartas.json             # solo después de activar la fase de fotos
  restaurantes/
    R%2F6294/
      caib.json
      google-maps.json
      manifest-cartas.json        # solo al procesar las fotos
      carta-<identificador>.jpg
```

La columna `Signatura` identifica los registros. La ID original `R/6294` se conserva en los JSON. Windows no admite `/` dentro de un nombre de carpeta, por lo que se codifica reversiblemente como `R%2F6294`. No se inventan IDs: si faltan o se repiten, el programa se detiene antes de consultar la API.

`maps-por-id.json` está indexado por la ID exacta del CAIB:

```json
{
  "R/6294": {
    "nombre": "RESTAURANT PLAÇA VUIT",
    "enlace_maps": null,
    "place_id": null,
    "data_id": null,
    "estado": "pendiente",
    "carpeta_relativa": "restaurantes/R%2F6294"
  }
}
```

`enlace_maps` se rellena al verificar la ficha. `enlace_busqueda` es independiente. El JSON global conserva todos los registros aunque se ejecute con filtros. La cola de fotos incluye solo fichas verificadas con un `data_id` utilizable.

## Filtros, límites y reanudación

- `--municipio "PALMA"`: limita el municipio.
- `--solo-restaurantes`: selecciona el grupo `Restaurant`.
- `--id "R/6294"`: selecciona una ID exacta.
- `--limite 5`: selecciona los primeros cinco del filtro, no los cinco siguientes pendientes.
- `--max-api-requests 100`: techo de intentos API compartido entre búsquedas y fotos, incluidos reintentos. No equivale a euros ni garantiza que encaje en un plan gratuito.
- `--delay-ms 1000`: pausa entre llamadas; ajusta también los límites horarios de tu plan.
- `--max-pages 100`: techo de páginas de Carta por local. Al alcanzarlo queda `parcial`; para avanzar más allá hay que aumentarlo.
- `--output D:\datos\cartas`: cambia la carpeta de salida.
- `--reintentar-finales`: vuelve a consultar estados terminados, sin borrar archivos.

Los registros resueltos se omiten al reanudar. Los errores, interrupciones y resultados parciales se reintentan. Para las fotos se vuelve al principio de la categoría porque los cursores pueden caducar, pero se omiten las imágenes ya guardadas. Si falta un archivo descargado, se intenta recuperarlo. Un cambio de ficha no mezcla automáticamente fotos de dos establecimientos: requiere revisión.

Ctrl+C conserva el avance. Un fallo de autenticación, saldo o cuota detiene el lote; no se siguen consumiendo consultas. `.enlaces.lock` impide dos ejecuciones simultáneas sobre la misma salida. Tras un apagado brusco puede quedar ese bloqueo: verifica que no haya otro proceso antes de retirarlo manualmente.

Al migrar desde una salida antigua de Google Places, los JSON originales por establecimiento no se borran. La planificación de SerpApi los deja pendientes para no omitir la obtención del `data_id` necesario. La descarga de fotos sigue desactivada.

## Pruebas locales

```powershell
npm test
```

Se utilizan respuestas de API simuladas, imágenes ficticias y carpetas temporales. No se necesita clave ni se consulta SerpApi. Se comprueban identificación, URLs por ID, límites, errores, paginación de Carta, exclusión de fotos generales y reanudación.

Documentación de SerpApi consultada el 13 de noviembre de 2026:

- [Google Maps API: búsqueda e identificadores](https://serpapi.com/google-maps-api)
- [Google Maps Photos API: categorías y paginación](https://serpapi.com/google-maps-photos-api)
- [Registro oficial del CAIB](https://intranet.caib.es/opendatacataleg/es/dataset/empreses-restauracio-entreteniment-mallorca/resource/2bd0216c-e472-46a9-82bd-eda6e7e56f72)
