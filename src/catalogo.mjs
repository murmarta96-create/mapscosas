import path from 'node:path';
import { normalize } from './caib.mjs';
import { atomicJSON, atomicWrite } from './files.mjs';

const lodgingSource = 'https://intranet.caib.es/opendatacataleg/files/dataset/allotjaments_turistics_mallorca/allotjaments_turistics_mallorca.csv';
const columns = [
  'Nombre', 'Carta o menú', 'Google Maps', 'Estado de carta', 'Registro', 'Nombre comercial', 'Tipo', 'Municipio', 'Localidad',
  'Dirección', 'Calle', 'Número', 'Código postal', 'Estado en el GOIB', 'Web',
  'Google Maps de restauración', 'Búsqueda en Maps', 'Restaurante', 'Bufé', 'Bufé desayuno', 'Bufé comida', 'Bufé cena',
  'Nombres de restaurantes', 'Registros de restauración vinculados', 'Tipos vinculados', 'Fuentes de verificación',
];

const yes = value => value === true ? 'Sí' : null;
const join = list => list?.join(' | ') || null;

function catalogRow(registro, item, hotel, linked, index) {
  const published = new Map();
  for (const id of [registro, ...linked]) {
    const local = index[id];
    if (!local?.pdf_carta) continue;
    const saved = published.get(local.data_id);
    if (saved && (saved.estado === 'completo' || local.estado_carta !== 'completo')) continue;
    published.set(local.data_id, {
      registro: id, nombre: local.nombre, pdf: local.pdf_carta, url_maps: local.enlace_maps, estado: local.estado_carta,
    });
  }
  const carta_o_menu = published.size ? [...published.values()] : null;
  const targets = item.registros_restauracion ?? [registro];
  const maps = carta_o_menu?.map(menu => menu.url_maps) ??
    [...new Set([...targets, registro, ...linked].map(id => index[id].enlace_maps).filter(Boolean))];
  const states = targets.map(id => {
    const local = index[id];
    if (local.estado_carta === 'completo' && !local.pdf_carta) return 'pendiente';
    return local.estado_carta ?? (local.estado === 'verificado' ? 'pendiente' : local.estado);
  });
  let estado_carta = states.find(state => state !== 'sin_seccion_carta') ?? 'sin_seccion_carta';
  if (carta_o_menu) {
    estado_carta = states.every(state => ['completo', 'sin_seccion_carta'].includes(state)) ? 'disponible' : 'parcial';
  }
  return {
    nombre: item.nombre,
    carta_o_menu,
    url_maps: maps[0] ?? item.enlace_maps,
    urls_maps: maps,
    estado_carta,
    registro,
    nombre_comercial: hotel?.nombre_comercial ?? null,
    tipo: item.tipo,
    municipio: item.municipio,
    localidad: item.localidad,
    direccion: item.direccion,
    calle: item.calle,
    numero: item.numero,
    codigo_postal: item.codigo_postal,
    estado_registro: item.estado_caib,
    web: item.web,
    url_busqueda_maps: item.enlace_busqueda,
    restaurante_detectado: hotel?.restaurante_detectado ?? (item.tipo === 'Restaurant' ? true : null),
    buffet_detectado: hotel?.buffet_detectado ?? null,
    buffet_servicios_documentados: hotel?.buffet_servicios_documentados ?? { desayuno: null, comida: null, cena: null },
    restaurantes: hotel?.restaurantes ?? null,
    registros_restauracion: linked,
    fichas_restauracion: linked.map(id => ({
      registro: id, nombre: index[id].nombre, tipo: index[id].tipo, estado_registro: index[id].estado_caib,
      url_maps: index[id].enlace_maps, url_busqueda_maps: index[id].enlace_busqueda,
    })),
    fuentes: hotel?.fuentes ?? null,
  };
}

function csvCell(value) {
  let content = String(value ?? '');
  if (/^[\s\uFEFF]*[=+@-]/u.test(content)) content = `'${content}`;
  return `"${content.replaceAll('"', '""')}"`;
}

function toCsv(rows) {
  const values = rows.map(row => [
    row.nombre, join(row.carta_o_menu?.map(menu => menu.pdf)), join(row.urls_maps),
    row.estado_carta, row.registro, row.nombre_comercial, row.tipo,
    row.municipio, row.localidad, row.direccion, row.calle, row.numero, row.codigo_postal, row.estado_registro,
    row.web, join(row.fichas_restauracion.map(ficha => ficha.url_maps).filter(Boolean)), row.url_busqueda_maps,
    yes(row.restaurante_detectado), yes(row.buffet_detectado), yes(row.buffet_servicios_documentados.desayuno),
    yes(row.buffet_servicios_documentados.comida), yes(row.buffet_servicios_documentados.cena),
    join(row.restaurantes), join(row.registros_restauracion), join([...new Set(row.fichas_restauracion.map(ficha => ficha.tipo))]),
    join(row.fuentes?.map(source => source.url)),
  ]);
  return '\uFEFF' + [columns, ...values].map(row => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

export function groupLicenses(restaurants, lodging) {
  const comparisonKey = value => normalize(value).replace(/[^\p{L}\d]+/gu, ' ').trim();
  const hotelLinks = new Set([...(lodging?.hotels.values() ?? [])]
    .flatMap(hotel => hotel.registros_restauracion.map(link => link.registro)));
  const sameSite = Map.groupBy(restaurants, record => {
    const owner = record.propiedades_caib['Explotador/s'];
    if (hotelLinks.has(record.id_caib) || !owner || !record.numero || !record.calle || !record.municipio) return record.id_caib;
    return [record.nombre, record.direccion, record.municipio, owner, record.estado_caib].map(comparisonKey).join('|');
  });
  return new Map([...sameSite.values()].map(group => {
    const primary = group.find(record => record.tipo === 'Restaurant') ?? group[0];
    return [primary.id_caib, group.filter(record => record !== primary).map(record => record.id_caib)];
  }).filter(([id]) => !hotelLinks.has(id)));
}

export async function exportCatalog(index, lodging, groups, output, source) {
  const hotels = lodging?.hotels ?? new Map();
  const rows = [...groups].map(([id, linked]) => catalogRow(id, index[id], null, linked, index));
  for (const [id, hotel] of hotels) {
    const linked = hotel.registros_restauracion.map(link => link.registro).filter(registro => index[registro]);
    rows.push(catalogRow(id, index[id], hotel, linked, index));
  }
  const { compare } = new Intl.Collator('es', { sensitivity: 'base' });
  rows.sort((a, b) => compare(a.municipio, b.municipio) || compare(a.nombre, b.nombre) || compare(a.registro, b.registro));
  await Promise.all([
    atomicJSON(path.join(output, 'catalogo-mallorca.json'), {
      fuentes: lodging ? [source, lodgingSource] : [source],
      total: rows.length,
      establecimientos: rows,
    }),
    atomicWrite(path.join(output, 'catalogo-mallorca.csv'), toCsv(rows)),
  ]);
  return rows.length;
}
