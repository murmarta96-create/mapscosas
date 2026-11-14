import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { normalize } from './caib.mjs';
import { atomicJSON, atomicWrite, fileExists, loadProjectEnv, readJSON, sha256 } from './files.mjs';
import { segmentMenu } from './segmentar-cartas.mjs';

const defaultOutput = path.resolve(import.meta.dirname, '../cartas');

async function languageModel(code, cache) {
  const file = path.join(cache, `${code}.traineddata.gz`);
  if (await fileExists(file)) return;
  const url = `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!response?.ok) {
    throw new Error(`No se pudo obtener el modelo OCR ${code}. Comprueba la conexión o el código de idioma.`);
  }
  await atomicWrite(file, Buffer.from(await response.arrayBuffer()));
}

async function readMenuPhotos(directory, manifest, worker, sharp, languages, segmentation) {
  const photos = manifest.fotos.filter(photo => photo.estado === 'descargada');
  const file = path.join(directory, 'lectura-carta.json');
  const previous = await readJSON(file);
  const pages = [];
  for (const [index, photo] of photos.entries()) {
    const bytes = await readFile(path.join(directory, path.basename(photo.archivo)));
    const hash = sha256(bytes);
    const saved = previous?.data_id === manifest.data_id && previous.idiomas === languages
      ? previous.paginas.find(page => page.sha256 === hash && page.url_origen === photo.url_origen)
      : null;
    let content = saved;
    if (!content) {
      const image = await sharp(bytes).rotate().flatten({ background: '#fff' }).png().toBuffer();
      const { data } = await worker.recognize(image);
      const text = data.text.trim();
      content = {
        foto: photo.archivo, url_origen: photo.url_origen, sha256: hash,
        texto: text || null, confianza_ocr: Number.isFinite(data.confidence) ? data.confidence : null,
        bloques: text ? text.split(/\n\s*\n/u) : [],
      };
    }
    const page = { ...content, pagina: index + 1 };
    if (segmentation && (page.modelo_segmentacion !== segmentation.model || !Array.isArray(page.secciones))) {
      try {
        page.secciones = await segmentMenu(page.texto, segmentation);
        page.modelo_segmentacion = segmentation.model;
        delete page.error_segmentacion;
      } catch (error) {
        page.error_segmentacion = error.message;
        console.error(`${manifest.id_caib}, foto ${page.pagina}: ${error.message}`);
        process.exitCode = 1;
      }
    }
    pages.push(page);
  }
  if (!pages.length) return null;
  const result = {
    id_caib: manifest.id_caib,
    data_id: manifest.data_id,
    proveedor_fotos: manifest.proveedor,
    estado_carta: manifest.estado,
    estado_verificacion: 'pendiente_revision',
    idiomas: languages,
    paginas: pages,
  };
  await atomicJSON(file, result);
  return file;
}

async function main() {
  const { values } = parseArgs({
    options: {
      output: { type: 'string' }, id: { type: 'string' },
      idiomas: { type: 'string', default: 'spa+cat+eng' },
      segmentar: { type: 'boolean' },
    },
  });
  if (!/^[a-z]{3}(?:\+[a-z]{3})*$/.test(values.idiomas)) {
    throw new Error('Usa códigos OCR de tres letras unidos con +, por ejemplo spa+cat+eng.');
  }
  let segmentation;
  if (values.segmentar) {
    loadProjectEnv();
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) throw new Error('Configura OPENAI_API_KEY en .env para usar --segmentar.');
    segmentation = { apiKey, model: process.env.OPENAI_MODEL?.trim() || 'gpt-5-mini' };
  }
  const output = path.resolve(values.output ?? defaultOutput);
  const catalog = await readJSON(path.join(output, 'maps-por-id.json'));
  if (!catalog) throw new Error('Ejecuta npm run cartas para generar el índice y descargar fotos.');
  const requestedId = Object.keys(catalog).find(id => normalize(id) === normalize(values.id));
  const targets = new Set([requestedId, ...(catalog[requestedId]?.registros_restauracion ?? [])]);
  const selected = Object.entries(catalog).filter(([id, record]) =>
    record.pdf_carta && (!values.id || targets.has(id)),
  );
  if (!selected.length) throw new Error('No hay cartas descargadas para esta selección.');
  const cache = path.join(output, '.ocr-modelos');
  const languages = [...new Set(values.idiomas.split('+'))];
  const [{ default: { createWorker, OEM, PSM } }, { default: sharp }] = await Promise.all([
    import('tesseract.js'), import('sharp'),
    Promise.all(languages.map(code => languageModel(code, cache))),
  ]);
  const worker = await createWorker(languages, OEM.LSTM_ONLY, { langPath: cache, cacheMethod: 'none' });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    for (const [id, record] of selected) {
      const directory = path.join(output, record.carpeta_relativa);
      const manifest = await readJSON(path.join(directory, 'manifest-cartas.json'));
      if (manifest?.id_caib !== id || manifest.data_id !== record.data_id) {
        console.error(`${id}: no coincide el manifiesto con el índice.`);
        process.exitCode = 1;
        continue;
      }
      try {
        const file = await readMenuPhotos(directory, manifest, worker, sharp, values.idiomas, segmentation);
        if (file) console.log(file);
      } catch (error) {
        console.error(`${id}: ${error.message}`);
        process.exitCode = 1;
      }
    }
  } finally {
    await worker.terminate();
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message ?? String(error));
  process.exitCode = 1;
}
