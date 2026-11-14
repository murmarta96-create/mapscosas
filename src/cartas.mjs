import path from 'node:path';
import { atomicJSON, atomicWrite, fileExists, imageKey, readJSON, sha256 } from './files.mjs';
import { isMapsURL } from './matching.mjs';
import { MENU_PDF, writeMenuPdf } from './pdf-service.mjs';
import { MENU_CATEGORY, StopRun } from './serpapi.mjs';

const finalStates = ['completo', 'sin_seccion_carta'];

async function downloadPages(dir, file, manifest, photos, { api, maxPages, download, signal, summary }) {
  const seen = new Set([manifest.siguiente_pagina]);
  for (let page = 0; page < maxPages; page++) {
    signal?.throwIfAborted();
    const { photos: results, nextToken } = await api.menuPhotos(manifest.data_id, manifest.siguiente_pagina);
    for (const photo of results) {
      signal?.throwIfAborted();
      if (typeof photo?.image !== 'string' || !photo.image) {
        manifest.motivo_parcial = 'foto_sin_url';
        continue;
      }
      const id = imageKey(photo.image);
      if (photos.get(id)?.estado === 'descargada') continue;

      const entry = { id, url_origen: photo.image };
      if (photo.user?.name) entry.autor = { nombre: photo.user.name, url: photo.user.link ?? null };
      try {
        const { bytes, extension, sha256: digest } = await download(photo.image, { signal });
        entry.archivo = `carta-${id}.${extension}`;
        await atomicWrite(path.join(dir, entry.archivo), bytes);
        Object.assign(entry, { estado: 'descargada', sha256: digest });
        summary.fotos_descargadas++;
      } catch (error) {
        signal?.throwIfAborted();
        Object.assign(entry, { estado: 'error', error: error.message });
      }
      photos.set(id, entry);
    }

    if (nextToken && seen.has(nextToken)) throw new Error('SerpApi repitió el cursor de fotos.');
    manifest.siguiente_pagina = nextToken;
    manifest.paginas++;
    manifest.fotos = [...photos.values()];
    await atomicJSON(file, manifest);
    if (!nextToken) return;
    seen.add(nextToken);
  }
}

async function updatePdf(dir, manifest, record, link, signal) {
  const images = manifest.estado === 'sin_seccion_carta' ? [] : manifest.fotos.filter(photo => photo.estado === 'descargada');
  const revision = sha256(JSON.stringify([
    record.nombre, record.direccion, link.url_ficha_google_maps, images.map(({ archivo, sha256 }) => [archivo, sha256]),
  ]));
  const exists = await fileExists(path.join(dir, MENU_PDF));
  if (manifest.pdf_revision === revision && exists === Boolean(images.length) && !manifest.pdf_error) return false;

  try {
    manifest.pdf = await writeMenuPdf(dir, images, record, link, signal);
    manifest.pdf_revision = revision;
    delete manifest.pdf_error;
    return true;
  } catch (error) {
    manifest.pdf = null;
    if (signal?.aborted) return true;
    manifest.pdf_error = error.message;
    const damaged = manifest.fotos.find(photo => photo.id === error.photoId);
    if (damaged) {
      Object.assign(damaged, { estado: 'error', error: error.message });
      manifest.estado = 'parcial';
      manifest.motivo_parcial = 'foto_ilegible';
      delete manifest.siguiente_pagina;
    }
    return true;
  }
}

export async function collectMenuPhotos(record, dir, link, options) {
  if (link.estado !== 'verificado' || !link.data_id || !isMapsURL(link.url_ficha_google_maps)) return;
  const { signal, retryFinal, log } = options;
  const file = path.join(dir, 'manifest-cartas.json');
  const saved = await readJSON(file);
  const sameMenu = saved?.id_caib === record.id_caib && saved.data_id === link.data_id &&
    saved.proveedor === 'serpapi' && saved.categoria?.id === MENU_CATEGORY;
  const manifest = sameMenu ? saved
    : { id_caib: record.id_caib, data_id: link.data_id, proveedor: 'serpapi', fotos: [] };

  const photos = new Map(manifest.fotos.map(photo => [photo.id, photo]));
  let missing = false;
  for (const photo of photos.values()) {
    if (photo.estado === 'descargada' && (!photo.archivo ||
        !await fileExists(path.join(dir, path.basename(photo.archivo))))) {
      photo.estado = 'pendiente';
      missing = true;
    }
  }

  let changed = retryFinal || missing || !finalStates.includes(manifest.estado);
  if (changed) {
    if (!manifest.siguiente_pagina || missing) {
      delete manifest.siguiente_pagina;
      manifest.paginas = 0;
      delete manifest.motivo_parcial;
    }
    manifest.categoria = { id: MENU_CATEGORY, title: 'Menú' };
    delete manifest.categorias;
    manifest.estado = 'parcial';
    try {
      await downloadPages(dir, file, manifest, photos, options);
      if (manifest.siguiente_pagina) manifest.motivo_parcial ??= 'limite_paginas';
      else {
        if (manifest.motivo_parcial === 'limite_paginas') delete manifest.motivo_parcial;
        if ([...photos.values()].some(photo => photo.estado !== 'descargada')) manifest.motivo_parcial ??= 'fallo_descarga';
        if (!manifest.motivo_parcial) manifest.estado = photos.size ? 'completo' : 'sin_seccion_carta';
      }
      delete manifest.error;
    } catch (error) {
      manifest.estado = signal?.aborted ? 'interrumpido' : error instanceof StopRun ? 'pendiente_reanudar' : 'error';
      manifest.error = error.message;
      if (manifest.estado === 'error') delete manifest.siguiente_pagina;
    }
    manifest.fotos = [...photos.values()];
  }

  if (!signal?.aborted && await updatePdf(dir, manifest, record, link, signal)) changed = true;
  if (changed) {
    manifest.actualizado_el = new Date().toISOString();
    await atomicJSON(file, manifest);
    log(`${record.id_caib}: carta ${manifest.estado}${manifest.pdf_error ? ' (error de PDF)' : ''}`);
  }
  return manifest;
}
