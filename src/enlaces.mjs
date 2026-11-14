import path from 'node:path';
import { mapsQuery } from './caib.mjs';
import { atomicJSON, fileExists, readJSON } from './files.mjs';
import { isMapsURL, selectPlace } from './matching.mjs';
import { MENU_PDF } from './pdf-service.mjs';
import { MENU_CATEGORY, normalizePlace, StopRun } from './serpapi.mjs';

const finalStates = ['verificado', 'requiere_revision', 'sin_resultados', 'datos_insuficientes'];

export function initialLink(record) {
  const preferred = record.nombres_comerciales?.[0];
  const consulta = mapsQuery(preferred ? { ...record, nombre: preferred } : record);
  return {
    version: 2,
    id_caib: record.id_caib,
    carpeta: record.carpeta,
    nombre_caib: record.nombre,
    direccion_caib: record.direccion,
    municipio_caib: record.municipio,
    consulta,
    url_busqueda_google_maps: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(consulta)}`,
    proveedor: 'serpapi',
    place_id: null,
    data_id: null,
    url_ficha_google_maps: null,
    estado: 'pendiente',
    candidatos: [],
    actualizado_el: null,
  };
}

function currentLink(saved, initial) {
  return saved?.version === initial.version && saved.proveedor === initial.proveedor &&
    saved.id_caib === initial.id_caib && saved.consulta === initial.consulta;
}

export async function archivedMaps(records, directory) {
  const source = await readJSON(path.join(directory, 'enriquecimiento.json'));
  const entries = source?.establecimientos ?? {};
  const links = new Map();
  for (const record of records) {
    const saved = entries[`caib:${record.id_caib}`];
    const maps = saved?.google_maps;
    if (maps?.estado !== 'verificado' || !isMapsURL(maps.url_ficha)) continue;
    const dataId = maps.url_ficha.match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1];
    const place = normalizePlace({
      title: maps.nombre, address: maps.direccion, data_id: dataId, website: saved.contacto?.web,
    });
    if (selectPlace(record, [place]).estado !== 'verificado') continue;
    links.set(record.id_caib, {
      ...initialLink(record),
      estado: 'verificado',
      data_id: dataId,
      url_ficha_google_maps: maps.url_ficha,
      url_origen: 'revision_de_maps_archivada',
      web: place.website,
      actualizado_el: maps.verificado_el ?? null,
    });
  }
  return links;
}

export async function resolveLink(record, dir, { api, signal, retryFinal, archive, requireDataId }) {
  const file = path.join(dir, 'google-maps.json');
  const previous = await readJSON(file);
  const link = initialLink(record);
  const hasPhotoId = !requireDataId || previous?.data_id || previous?.motivo_carta === 'ficha_sin_data_id';
  if (!retryFinal && currentLink(previous, link) && finalStates.includes(previous.estado) &&
      (previous.estado !== 'verificado' || hasPhotoId)) {
    return { link: previous, skipped: true };
  }
  const archived = archive?.get(record.id_caib);
  if (!previous && !retryFinal && archived && (!requireDataId || archived.data_id)) {
    await atomicJSON(path.join(dir, 'caib.json'), record);
    await atomicJSON(file, archived);
    return { link: archived, skipped: true };
  }

  await atomicJSON(path.join(dir, 'caib.json'), record);
  try {
    if (!record.nombre || (!record.direccion && !record.coordenadas)) {
      link.estado = 'datos_insuficientes';
    } else {
      const { elegido, estado, candidatos } = selectPlace(record, await api.search(record, record.nombres_comerciales?.[0]));
      Object.assign(link, {
        estado, candidatos,
        place_id: elegido?.place_id ?? null,
        data_id: elegido?.data_id ?? null,
        url_ficha_google_maps: elegido?.googleMapsUri ?? null,
        url_origen: elegido?.url_origen ?? null,
        web: elegido?.website ?? null,
        coordenadas_maps: elegido?.location ?? null,
      });
    }
    if (requireDataId && link.estado === 'verificado' && !link.data_id) {
      link.data_id = link.place_id ? await api.photoDataId(link.place_id) : null;
      if (!link.data_id) link.motivo_carta = 'ficha_sin_data_id';
    }
  } catch (error) {
    link.estado = signal?.aborted ? 'interrumpido' : error instanceof StopRun ? 'pendiente_reanudar' : 'error';
    link.error = error.message;
  }

  link.actualizado_el = new Date().toISOString();
  await atomicJSON(file, link);
  return { link, skipped: false };
}

export async function exportLinks(records, output, archive) {
  const rows = [];
  const byId = Object.create(null);
  const queue = [];
  for (const record of records) {
    const dir = path.join(output, 'restaurantes', record.carpeta);
    const initial = initialLink(record);
    const saved = await readJSON(path.join(dir, 'google-maps.json'));
    const link = currentLink(saved, initial) ? saved : (archive?.get(record.id_caib) ?? initial);
    const enlace_maps = link.estado === 'verificado' && isMapsURL(link.url_ficha_google_maps)
      ? link.url_ficha_google_maps : null;
    const manifest = enlace_maps && link.data_id ? await readJSON(path.join(dir, 'manifest-cartas.json')) : null;
    const menu = manifest?.id_caib === record.id_caib && manifest.data_id === link.data_id &&
      manifest.proveedor === 'serpapi' && manifest.categoria?.id === MENU_CATEGORY ? manifest : null;
    const carpeta_relativa = `restaurantes/${record.carpeta}`;
    const fields = {
      calle: record.calle,
      numero: record.numero,
      codigo_postal: record.codigo_postal,
      localidad: record.localidad,
      coordenadas: record.coordenadas ?? (enlace_maps ? link.coordenadas_maps ?? null : null),
      tipo: record.tipo,
      estado_caib: record.estado_caib,
      web: (enlace_maps ? link.web : null) ?? record.propiedades_caib?.web_documentada ?? null,
      estado_carta: menu?.estado ?? link.motivo_carta ?? null,
      pdf_carta: menu?.pdf === MENU_PDF && await fileExists(path.join(dir, MENU_PDF))
        ? `${carpeta_relativa}/${MENU_PDF}` : null,
      ...(record.nombres_comerciales?.length ? { nombres_comerciales: record.nombres_comerciales } : {}),
      ...(record.propiedades_caib?.registros_restauracion?.length
        ? { registros_restauracion: record.propiedades_caib.registros_restauracion } : {}),
    };
    rows.push({ ...link, ...fields });
    byId[record.id_caib] = {
      nombre: record.nombre,
      direccion: record.direccion,
      municipio: record.municipio,
      ...fields,
      enlace_maps,
      place_id: enlace_maps ? link.place_id : null,
      data_id: enlace_maps ? link.data_id : null,
      estado: link.estado,
      carpeta_relativa,
      enlace_busqueda: link.url_busqueda_google_maps,
    };
    if (enlace_maps && link.data_id) {
      queue.push({
        id_caib: record.id_caib, carpeta_relativa, place_id: link.place_id, data_id: link.data_id,
        url: enlace_maps, estado_descarga: menu?.estado ?? 'pendiente',
      });
    }
  }

  const generado_el = new Date().toISOString();
  await Promise.all([
    atomicJSON(path.join(output, 'maps-por-id.json'), byId),
    atomicJSON(path.join(output, 'enlaces-google-maps.json'), { fuente: 'CAIB', generado_el, total: rows.length, registros: rows }),
    atomicJSON(path.join(output, 'cola-bot-cartas.json'), { proveedor: 'serpapi', generado_el, total: queue.length, restaurantes: queue }),
  ]);
  return { total: rows.length, verificados: queue.length, indexed: byId };
}
