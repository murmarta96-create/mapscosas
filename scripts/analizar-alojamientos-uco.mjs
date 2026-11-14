import path from 'node:path';
import { parseArgs } from 'node:util';
import { atomicJSON, readJSON } from '../src/files.mjs';
import { MENU_CATEGORY } from '../src/serpapi.mjs';
import { analyzeCatalog } from './cruzar-catalogo-uco.mjs';

const root = path.dirname(import.meta.dirname);
const directory = path.join(root, 'data', 'alojamientos-mallorca');
const archive = path.join(root, 'data', 'restaurantes-mallorca');
const reviewedMethods = new Set(['transcripcion_visual', 'JSON-LD MenuItem']);

async function reviewedPhotos(id, entry, output) {
  if (!entry?.pdf_carta || entry.estado !== 'verificado') return null;
  const folder = path.join(output, entry.carpeta_relativa);
  const review = await readJSON(path.join(folder, 'carta-revisada.json'));
  if (!review) return null;
  const [ocr, manifest] = await Promise.all([
    readJSON(path.join(folder, 'lectura-carta.json')),
    readJSON(path.join(folder, 'manifest-cartas.json')),
  ]);
  if (ocr?.id_caib !== id || ocr.data_id !== entry.data_id || manifest?.id_caib !== id ||
      manifest.data_id !== entry.data_id || manifest.proveedor !== 'serpapi' || manifest.categoria?.id !== MENU_CATEGORY ||
      !Array.isArray(review.platos) || !review.platos.length || !/^\d{4}-\d{2}-\d{2}$/.test(review.fecha_revision)) {
    throw new Error(`${id}: la revisión requiere platos, fecha y una lectura de la ficha de Maps actual.`);
  }
  const details = new Map(manifest.fotos.filter(photo => photo.estado === 'descargada').map(photo => [photo.url_origen, photo.sha256]));
  const sources = new Map();
  const cartaId = `fotos-maps:${id}`;
  const date = manifest.actualizado_el?.slice(0, 10) ?? review.fecha_revision;
  const productos = review.platos.map(({ pagina, sha256, nombre, ingredientes_explicitos = [] }, index) => {
    const page = ocr.paginas[pagina - 1];
    if (typeof nombre !== 'string' || !nombre.trim() || !page || !/^[a-f0-9]{64}$/i.test(sha256) ||
        page.sha256 !== sha256 || details.get(page.url_origen) !== sha256 ||
        !Array.isArray(ingredientes_explicitos) || ingredientes_explicitos.some(value => typeof value !== 'string')) {
      throw new Error(`${id}: el plato ${index + 1} requiere nombre, página y SHA-256 de la foto vigente.`);
    }
    const fuente_id = `foto-maps:${pagina}`;
    sources.set(fuente_id, { id: fuente_id, tipo: 'foto_menu_google_maps', url: page.url_origen, consultado_el: date });
    return { id: `${cartaId}:${index + 1}`, nombre, ingredientes_explicitos, carta_id: cartaId, fuente_id };
  });
  return {
    id: `caib:${id}`, nombre: entry.nombre, ubicacion: entry, google_maps: {}, prioridad_geografica: 0,
    cartas: [{ id: cartaId, url: entry.enlace_maps, consultado_el: date,
      metodo: 'transcripcion_visual', fecha_revision: review.fecha_revision }],
    productos, fuentes: [...sources.values()],
  };
}

async function main() {
  const { values } = parseArgs({ options: { output: { type: 'string' } } });
  const output = path.resolve(values.output ?? path.join(root, 'cartas'));
  const [lodging, previous, indexed] = await Promise.all([
    readJSON(path.join(directory, 'alojamientos-confirmados.json')),
    readJSON(path.join(archive, 'restaurantes-mallorca.json')),
    readJSON(path.join(output, 'maps-por-id.json')),
  ]);
  if (!lodging || !previous) throw new Error('Falta el JSON de alojamientos confirmados o el catálogo anterior.');
  const byId = new Map(previous.establecimientos.map(restaurant => [restaurant.id, restaurant]));
  const restaurants = new Map();
  const owners = new Map();
  const covered = new Set();
  for (const hotel of lodging.establecimientos) {
    if (hotel.estado_verificacion !== 'revisado_fuente') continue;
    const targets = indexed?.[hotel.registro]?.registros_restauracion ?? [hotel.registro];
    let newMenus = false;
    for (const id of targets) {
      const entry = indexed?.[id];
      if (covered.has(entry?.enlace_maps)) continue;
      const menu = await reviewedPhotos(id, entry, output);
      if (!menu) continue;
      covered.add(entry.enlace_maps);
      restaurants.set(menu.id, menu);
      owners.set(menu.id, hotel.registro);
      newMenus = true;
    }
    for (const link of [...hotel.registros_restauracion, ...hotel.fichas_externas_restauracion]) {
      if (restaurants.has(link.id_catalogo) || (newMenus && targets.length === 1 && !link.registro)) continue;
      const restaurant = byId.get(link.id_catalogo);
      if (!restaurant?.cartas.length) continue;
      const sources = new Map(restaurant.fuentes.map(source => [source.id, source]));
      const cartas = restaurant.cartas.filter(menu =>
        reviewedMethods.has(menu.metodo) && menu.url && sources.get(menu.fuente_id)?.url,
      );
      const menuIds = new Set(cartas.map(menu => menu.id));
      const dishes = restaurant.productos.filter(dish =>
        menuIds.has(dish.carta_id) && dish.nombre && sources.get(dish.fuente_id)?.url,
      );
      if (!dishes.length) continue;
      const uniqueSources = new Set(cartas.map(menu => sources.get(menu.fuente_id).url));
      if ([...uniqueSources].some(url => covered.has(url))) continue;
      for (const url of uniqueSources) covered.add(url);
      const sourceIds = new Set([...cartas, ...dishes].map(item => item.fuente_id));
      restaurants.set(restaurant.id, {
        ...restaurant, cartas, productos: dishes, fuentes: restaurant.fuentes.filter(source => sourceIds.has(source.id)),
      });
      owners.set(restaurant.id, hotel.registro);
    }
  }

  const { catalog, opportunities } = await analyzeCatalog(restaurants.values(), archive);
  const result = {
    metadatos: {
      fecha_corte: lodging.metadatos.fecha_revision,
      alojamiento_base: 'alojamientos-confirmados.json',
      catalogo_uco: { archivo: catalog.archivo, referencias: catalog.total, condiciones: catalog.condiciones },
      cartas_texto_verificado: [...restaurants.values()].reduce((count, item) => count + item.cartas.length, 0),
      alcance: 'Cruce de cartas transcritas, revisadas a partir de fotos o publicadas en formato estructurado. Los encajes son candidatos para validar con cocina y compras.',
    },
    restaurantes_analizados: [...restaurants.values()].map(restaurant => ({
      id_catalogo: restaurant.id,
      registro_alojamiento: owners.get(restaurant.id),
      nombre: restaurant.nombre,
      cartas: restaurant.cartas.map(({ id, url, consultado_el, metodo, fecha_revision }) =>
        ({ id, url, consultado_el, metodo, fecha_revision })),
      total_elementos_carta: restaurant.productos.length,
    })),
    oportunidades: opportunities.map(({ establecimiento_id, nombre, propuestas, fuentes }) => ({
      id_catalogo: establecimiento_id, registro_alojamiento: owners.get(establecimiento_id), nombre, propuestas, fuentes,
    })),
  };
  const file = path.join(directory, 'oportunidades-uco.json');
  await atomicJSON(file, result);
  console.log(`${restaurants.size} restaurantes analizados. ${file}`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
