import { mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CAIB_URL, normalize, recordsFromGeoJSON } from './caib.mjs';
import { exportCatalog, groupLicenses } from './catalogo.mjs';
import { collectMenuPhotos } from './cartas.mjs';
import { archivedMaps, exportLinks, initialLink, resolveLink } from './enlaces.mjs';
import { atomicJSON, atomicWrite, downloadPhoto, loadProjectEnv, readJSON } from './files.mjs';
import { SerpApi } from './serpapi.mjs';

const root = path.dirname(import.meta.dirname);
const options = {
  help: { type: 'boolean', short: 'h' },
  input: { type: 'string' },
  output: { type: 'string' },
  run: { type: 'boolean' },
  'actualizar-caib': { type: 'boolean' },
  'descargar-cartas': { type: 'boolean' },
  alojamientos: { type: 'boolean' },
  'solo-restaurantes': { type: 'boolean' },
  municipio: { type: 'string' },
  id: { type: 'string' },
  limite: { type: 'string' },
  'max-api-requests': { type: 'string', default: '100' },
  'delay-ms': { type: 'string', default: '1000' },
  'max-pages': { type: 'string', default: '100' },
  'reintentar-finales': { type: 'boolean' },
};

function integer(value, name, minimum = 1) {
  const result = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(result) || result < minimum) {
    throw new Error(`--${name} debe ser un entero >= ${minimum}.`);
  }
  return result;
}

async function loadRecords(input, refresh) {
  if (refresh) {
    const response = await fetch(CAIB_URL, { signal: AbortSignal.timeout(90_000) });
    if (!response.ok) throw new Error(`CAIB HTTP ${response.status}`);
    const source = await response.text();
    const records = recordsFromGeoJSON(JSON.parse(source.replace(/^\uFEFF/, '')));
    await atomicWrite(input, source);
    await atomicJSON(path.join(root, 'entrada', 'fuente.json'), {
      url: CAIB_URL, descargado_el: new Date().toISOString(),
    });
    return records;
  }

  const source = await readJSON(input);
  if (!source) throw new Error(`No se encontró un GeoJSON válido en ${input}. Usa --actualizar-caib o --input.`);
  return recordsFromGeoJSON(source);
}

async function lodgingRecords(records, required) {
  const file = path.join(root, 'data', 'alojamientos-mallorca', 'alojamientos-confirmados.json');
  const confirmed = await readJSON(file);
  if (!confirmed?.establecimientos) {
    if (required) throw new Error('Falta la lista de alojamientos confirmados.');
    return null;
  }
  const available = new Map(records.map(record => [record.id_caib, record]));
  const ids = new Set();
  const hotels = new Map();
  const byHotel = new Map();
  const features = [];
  for (const hotel of confirmed.establecimientos) {
    const services = [hotel.buffet_detectado, ...Object.values(hotel.buffet_servicios_documentados ?? {})];
    if (hotel.estado_verificacion !== 'revisado_fuente' || !services.includes(true)) continue;
    if (available.has(hotel.registro) || hotels.has(hotel.registro)) {
      throw new Error(`Registro duplicado en el catálogo: ${hotel.registro}`);
    }
    hotels.set(hotel.registro, hotel);
    const registered = hotel.registros_restauracion.map(link => available.get(link.registro)).filter(Boolean);
    const sites = new Map();
    for (const record of registered) {
      const site = normalize(`${record.nombre} ${record.direccion}`).replace(/[^\p{L}\d]+/gu, ' ').trim();
      if (!sites.has(site)) sites.set(site, record.id_caib);
    }
    const targets = new Set(sites.size ? sites.values() : [hotel.registro]);
    for (const id of targets) ids.add(id);
    byHotel.set(hotel.registro, targets);
    const { longitud, latitud } = hotel.coordenadas;
    features.push({
      properties: {
        Signatura: hotel.registro, 'Denominació comercial': hotel.nombre, Direcció: hotel.direccion,
        Municipi: hotel.municipio, Localitat: hotel.localidad, Grup: hotel.tipo_alojamiento, Estat: hotel.estado_registro,
        nombres_comerciales: [...(hotel.restaurantes ?? []), hotel.nombre_comercial].filter(Boolean),
        web_documentada: hotel.fuentes.find(source => source.tipo === 'Web oficial' && source.estado_consulta === 'leida')?.url,
        registros_restauracion: [...targets].filter(id => id !== hotel.registro),
      },
      geometry: { type: 'Point', coordinates: [longitud, latitud] },
    });
  }
  const lodgings = features.length ? recordsFromGeoJSON({ type: 'FeatureCollection', features }) : [];
  for (const lodging of lodgings) lodging.nombres_comerciales = lodging.propiedades_caib.nombres_comerciales;
  return { ids, hotels, lodgings, byHotel };
}

async function collect(records, output, values, key, archive) {
  const controller = new AbortController();
  const { signal } = controller;
  const stop = () => controller.abort();
  const api = new SerpApi({
    apiKey: key,
    maxRequests: integer(values['max-api-requests'], 'max-api-requests'),
    delayMs: integer(values['delay-ms'], 'delay-ms', 0),
    signal,
  });
  const maxPages = integer(values['max-pages'], 'max-pages');
  const links = { proveedor: 'serpapi', seleccionados: records.length, procesados: 0, omitidos: 0, estados: {} };
  const photos = { procesados: 0, fotos_descargadas: 0, errores_pdf: 0, estados: {} };
  const menu = values['descargar-cartas'];
  const common = { api, signal, archive, requireDataId: menu, retryFinal: values['reintentar-finales'] };
  const photoOptions = { ...common, maxPages, download: downloadPhoto, summary: photos, log: console.log };
  let stopped = false;
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    for (const record of records) {
      if (signal.aborted) break;
      const dir = path.join(output, 'restaurantes', record.carpeta);
      const { link, skipped } = await resolveLink(record, dir, common);
      links[skipped ? 'omitidos' : 'procesados']++;
      links.estados[link.estado] = (links.estados[link.estado] ?? 0) + 1;
      if (!skipped) console.log(`${record.id_caib}: ${link.estado}`);
      if (link.estado === 'pendiente_reanudar') {
        stopped = true;
        break;
      }
      if (!menu || signal.aborted) continue;
      const manifest = await collectMenuPhotos(record, dir, link, photoOptions);
      if (!manifest) continue;
      photos.procesados++;
      photos.errores_pdf += Number(Boolean(manifest.pdf_error));
      photos.estados[manifest.estado] = (photos.estados[manifest.estado] ?? 0) + 1;
      if (manifest.estado === 'pendiente_reanudar') {
        stopped = true;
        break;
      }
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
  const counts = { detenido: stopped || signal.aborted, llamadas_serpapi: api.calls };
  await atomicJSON(path.join(output, 'resumen-enlaces.json'), { ...links, ...counts });
  console.log(JSON.stringify({ ...links, ...counts }, null, 2));
  if (menu) {
    await atomicJSON(path.join(output, 'resumen-cartas.json'), { ...photos, ...counts });
    console.log(JSON.stringify({ ...photos, ...counts }, null, 2));
  }
  if (counts.detenido) return 2;
  return links.estados.error || photos.estados.error || photos.errores_pdf || photos.estados.parcial ? 1 : 0;
}

async function main() {
  const { values } = parseArgs({ options });
  if (values.help) {
    console.log(`node bot.mjs                                    Prepara el catálogo local.
node bot.mjs --actualizar-caib                    Actualiza el registro oficial.
node bot.mjs --run                               Localiza fichas con SerpApi.
node bot.mjs --run --descargar-cartas             Descarga fotos de Menú para todo el catálogo.
node bot.mjs --run --descargar-cartas --alojamientos   Procesa los alojamientos confirmados.
Filtros: --solo-restaurantes --id "R/6294" --municipio "PALMA" --limite 5
Opciones: --input ruta --output ruta --max-api-requests 100 --delay-ms 1000 --max-pages 100 --reintentar-finales`);
    return;
  }
  if (values['descargar-cartas'] && !values.run) throw new Error('--descargar-cartas requiere --run.');
  if (values['actualizar-caib'] && values.input) throw new Error('Omite --input al utilizar --actualizar-caib.');
  if (values.alojamientos && (values.input || values['solo-restaurantes'])) {
    throw new Error('Usa --alojamientos con el registro del proyecto y sin --solo-restaurantes.');
  }

  let apiKey;
  if (values.run) {
    if (!Object.hasOwn(process.env, 'SERPAPI_API_KEY')) loadProjectEnv();
    apiKey = process.env.SERPAPI_API_KEY?.trim();
    if (!apiKey) throw new Error('Falta SERPAPI_API_KEY. Configura la clave de SerpApi en .env.');
  }

  const input = values.input ? path.resolve(values.input) : path.join(root, 'entrada', 'caib.geojson');
  const output = values.output ? path.resolve(values.output) : path.join(root, 'cartas');
  const limit = values.limite === undefined ? undefined : integer(values.limite, 'limite');
  await mkdir(output, { recursive: true });
  const lockFile = path.join(output, '.enlaces.lock');
  const lock = await open(lockFile, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw new Error(`Ya existe ${lockFile}. Comprueba si el bot sigue en ejecución.`);
    throw error;
  });

  try {
    await lock.writeFile(String(process.pid));
    const all = await loadRecords(input, values['actualizar-caib']);
    const lodging = values.input ? null : await lodgingRecords(all, values.alojamientos);
    const catalog = lodging ? all.concat(lodging.lodgings) : all;
    const groups = groupLicenses(all, lodging);
    const archive = values.input ? null : await archivedMaps(all, path.join(root, 'data', 'restaurantes-mallorca'));
    const municipality = normalize(values.municipio);
    const targets = lodging?.byHotel.get(values.id);
    let scope = null;
    if (values.alojamientos) scope = targets ?? lodging.ids;
    else if (values.id) scope = targets;
    else if (!values['solo-restaurantes']) scope = new Set([...groups.keys(), ...(lodging?.ids ?? [])]);
    const selected = catalog.filter(record =>
      (!scope || scope.has(record.id_caib)) &&
      (!municipality || normalize(record.municipio) === municipality) &&
      (!values.id || targets || record.id_caib === values.id) &&
      (!values['solo-restaurantes'] || record.tipo === 'Restaurant'),
    ).slice(0, limit);
    if (!selected.length) throw new Error('Ningún registro coincide con los filtros.');

    await atomicJSON(path.join(output, 'plan-enlaces.json'), {
      total_fuente: catalog.length, seleccionados: selected.length, registros: selected.map(initialLink),
    });
    if (values.run) process.exitCode = await collect(selected, output, values, apiKey, archive);
    else console.log(`Plan preparado: ${selected.length} de ${catalog.length} registros. Sin llamadas a SerpApi.`);

    const { indexed, verificados } = await exportLinks(catalog, output, archive);
    const total = await exportCatalog(indexed, lodging, groups, output, values.input ? input : CAIB_URL);
    console.log(`Catálogo: ${total} establecimientos. Fichas de Maps con data_id: ${verificados}.`);
  } finally {
    await lock.close();
    await unlink(lockFile);
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
