import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { enrich } from './enriquecer-directorios.mjs';
import { matchCatalog } from './cruzar-catalogo-uco.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'data/restaurantes-mallorca');
const read = async name => JSON.parse((await readFile(path.join(dir, name), 'utf8')).replace(/^\uFEFF/, ''));
const save = async (name, data) => writeFile(path.join(dir, name), JSON.stringify(data, null, 2) + '\n', 'utf8');
const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const optional = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const countBy = (rows, key) => Object.fromEntries([...new Set(rows.map(key))].sort().map(k => [k, rows.filter(r => key(r) === k).length]));
const sourceUrl = 'https://intranet.caib.es/opendatacataleg/es/dataset/empreses-restauracio-entreteniment-mallorca/resource/2bd0216c-e472-46a9-82bd-eda6e7e56f72';

async function build() {
  await mkdir(dir, { recursive: true });
  const raw = await readFile(path.join(dir, 'fuente-caib.geojson'));
  const source = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
  const resource = (await read('recurso-caib.json')).result;
  const enrichments = await read('enriquecimiento.json');
  if (source.type !== 'FeatureCollection' || !Array.isArray(source.features)) throw Error('Fuente GeoJSON no válida');
  const ids = new Set();
  const rows = source.features.map((feature, index) => {
    const p = feature.properties;
    const signature = optional(p.Signatura);
    const id = signature ? `caib:${signature}` : `caib:fila-${index + 1}`;
    if (ids.has(id)) throw Error(`Identificador duplicado: ${id}`);
    ids.add(id);
    const coords = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
    const query = [p['Denominació comercial'], p['Direcció'], 'Mallorca'].filter(Boolean).join(' ');
    const r = {
      id, nombre: optional(p['Denominació comercial']), tipo: optional(p.Grup),
      subgrupo: optional(p.Subgrup), categoria: optional(p.Categoria),
      registro: { signatura: signature, matricula: optional(p['Núm. Matrícula']), estado: optional(p.Estat), fecha_inicio_original: optional(p["Inici d'activitat"]) },
      ubicacion: { municipio: optional(p.Municipi), localidad: optional(p.Localitat), direccion: optional(p['Direcció']), codigo_postal: p['Direcció']?.match(/\b07\d{3}\b/)?.[0] ?? null, isla: 'Mallorca', pais: 'ES', latitud: coords?.[1] ?? null, longitud: coords?.[0] ?? null },
      aforo_maximo: /^\d+$/.test(p['Aforament màxim'] ?? '') ? Number(p['Aforament màxim']) : null,
      contacto: { telefono: null, web: null, email: null, redes_sociales: [] },
      google_maps: { estado: 'pendiente', consulta: query, url_busqueda: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`, url_ficha: null, nombre: null, categoria: null, direccion: null, valoracion: null, numero_opiniones: null, verificado_el: null, coincidencia: null, limitaciones: [] },
      cartas: [], productos: [], senales_no_verificadas: [],
      prospeccion_uco: { estado: 'pendiente_catalogo_y_carta', productos_recomendados: [], puntuacion: null, motivos: [], requiere_validacion_comercial: true },
      fuentes: [{ id: 'caib', tipo: 'registro_oficial', url: sourceUrl, fecha_datos: resource.last_modified, consultado_el: enrichments.fecha_consulta }],
      datos_originales: p,
    };
    const e = enrichments.establecimientos[id];
    if (e) {
      r.contacto = { ...r.contacto, ...e.contacto };
      r.google_maps = { ...r.google_maps, ...e.google_maps };
      r.cartas = e.cartas ?? [];
      r.productos = e.productos ?? [];
      r.senales_no_verificadas = e.senales_no_verificadas ?? [];
      r.fuentes.push(...(e.fuentes ?? []));
    }
    return r;
  });
  for (const id of Object.keys(enrichments.establecimientos)) if (!ids.has(id)) throw Error(`Enriquecimiento sin establecimiento: ${id}`);
  const extraCoverage = await enrich(rows, dir);
  const catalog = await matchCatalog(rows, dir);
  for (const r of rows) {
    const sources = new Set(r.fuentes.map(f => f.id));
    for (const item of [...r.cartas, ...r.productos, ...r.senales_no_verificadas]) {
      if (!sources.has(item.fuente_id)) throw Error(`Fuente ausente: ${r.id} / ${item.fuente_id}`);
    }
    if (r.ubicacion.latitud !== null && (Math.abs(r.ubicacion.latitud) > 90 || Math.abs(r.ubicacion.longitud) > 180)) throw Error(`Coordenadas inválidas: ${r.id}`);
  }
  const metadata = {
    version: '1.0.0', generado_el: new Date().toISOString(), fecha_consulta: enrichments.fecha_consulta,
    fuente_principal: { url: sourceUrl, descarga: resource.url, fecha_actualizacion: resource.last_modified, atribucion: 'Consell de Mallorca - Direcció Insular de Transició i Ordenació Turística; catálogo Dades Obertes GOIB', licencia_catalogo: 'Creative Commons Attribution', sha256: createHash('sha256').update(raw).digest('hex') },
    alcance: 'Registro completo de establecimientos; enriquecimiento inicial parcial de Google Maps y cartas. Los enlaces de búsqueda no son fichas verificadas.',
    convenciones: { null: 'Desconocido o no verificado', array_vacio: 'Sin datos recopilados; no implica ausencia de productos o carta', estado_alta: 'Estado administrativo del registro; no acredita apertura actual', productos: 'Solo platos o bebidas comprobados en una carta; las menciones en reseñas van en senales_no_verificadas', ingredientes: 'Solo explícitos en la fuente; no se infieren recetas, proveedores ni compras', precio: 'Importe observado, no garantiza vigencia' },
    cobertura: { total_registros: rows.length, registros_oficiales: source.features.length, restaurantes_registro_oficial: rows.filter(r => r.tipo === 'Restaurant').length, fichas_maps_verificadas: rows.filter(r => r.google_maps.estado === 'verificado').length, establecimientos_con_productos: rows.filter(r => r.productos.length).length, cartas_recopiladas: rows.reduce((n, r) => n + r.cartas.length, 0), productos: rows.reduce((n, r) => n + r.productos.length, 0), ...extraCoverage, registros_con_propuestas_uco: rows.filter(r => r.prospeccion_uco.productos_recomendados.length).length, por_tipo: countBy(rows, r => r.tipo), por_estado: countBy(rows, r => r.registro.estado) },
    catalogo_uco: catalog,
  };
  await save('restaurantes-mallorca.json', { metadata, establecimientos: rows });
  await writeFile(path.join(dir, 'restaurantes-mallorca.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  await save('resumen.json', { ...metadata, catalogo_uco: {...catalog, productos: undefined} });
  await save('muestra-enriquecida.json', { metadata: {...metadata,catalogo_uco:{...catalog,productos:undefined}}, establecimientos: rows.filter(r => r.productos.length) });
  await save('sa-pobla-y-alrededores.json', { metadata: {...metadata,catalogo_uco:{...catalog,productos:undefined}}, establecimientos: rows.filter(r=>r.prioridad_geografica<=2) });
  console.log(JSON.stringify(metadata.cobertura, null, 2));
}

async function query() {
  const args = process.argv.slice(3);
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
  const text = value('--texto'), municipality = value('--municipio'), product = value('--producto');
  const limit = Number(value('--limite') ?? 20);
  if (!Number.isInteger(limit) || limit < 1) throw Error('--limite debe ser un entero positivo');
  const d = await read('restaurantes-mallorca.json');
  const result = d.establecimientos.filter(r =>
    (!text || normalize([r.nombre, r.tipo, r.ubicacion.direccion].join(' ')).includes(normalize(text))) &&
    (!municipality || normalize(r.ubicacion.municipio) === normalize(municipality)) &&
    (!product || r.productos.some(p => normalize(JSON.stringify(p)).includes(normalize(product)))) &&
    (!args.includes('--solo-restaurantes') || r.tipo === 'Restaurant') &&
    (!args.includes('--solo-alta') || r.registro.estado === 'Alta') &&
    (!args.includes('--con-carta') || r.cartas.length > 0) &&
    (!args.includes('--maps-verificado') || r.google_maps.estado === 'verificado')
  );
  console.log(JSON.stringify({ total: result.length, mostrados: Math.min(limit, result.length), establecimientos: result.slice(0, limit) }, null, 2));
}

const command = process.argv[2] ?? 'build';
if (command === 'build') await build();
else if (command === 'query') await query();
else throw Error('Uso: node scripts/restaurantes-mallorca.mjs build|query [--municipio MUNICIPIO] [--texto TEXTO] [--producto PRODUCTO] [--solo-restaurantes] [--solo-alta] [--con-carta] [--maps-verificado] [--limite 20]');
