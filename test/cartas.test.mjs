import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import { collectMenuPhotos } from '../src/cartas.mjs';
import { atomicJSON, readJSON } from '../src/files.mjs';
import { SerpApi, StopRun } from '../src/serpapi.mjs';

const records = [{ id_caib: 'R/1', carpeta: 'R%2F1', nombre: 'Plaça Vuit', direccion: 'Plaça Major, 8' }];
const dataId = '0x123:0x456';
const mapsUrl = 'https://www.google.com/maps?cid=1110';
const photo = n => ({ image: `https://lh3.googleusercontent.com/p/example-${n}=w1000` });
const mockDownload = async () => ({
  bytes: await sharp({ create: { width: 20, height: 30, channels: 3, background: 'white' } }).png().toBuffer(),
  extension: 'png',
  sha256: 'mock',
});

async function setup(t) {
  const output = await mkdtemp(path.join(os.tmpdir(), 'caib-cartas-test-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const dir = path.join(output, 'restaurantes', 'R%2F1');
  const link = path.join(dir, 'google-maps.json');
  await atomicJSON(link, { estado: 'verificado', data_id: dataId, url_ficha_google_maps: mapsUrl });
  const load = () => readJSON(path.join(dir, 'manifest-cartas.json'));
  const run = async options => {
    const summary = { fotos_descargadas: 0 };
    const manifest = await collectMenuPhotos(records[0], dir, await readJSON(link), {
      maxPages: 100, download: mockDownload, log: () => {}, summary, ...options,
    });
    return { ...summary, manifest };
  };
  return { dir, link, load, run };
}

test('usa el filtro Menú en todas las páginas y reconstruye el PDF con las fotos guardadas', async t => {
  const { dir, load, run } = await setup(t);
  const calls = [];
  const api = new SerpApi({
    apiKey: 'fake-key',
    delayMs: 0,
    fetchFn: async url => {
      assert.equal(url.searchParams.get('engine'), 'google_maps_photos');
      assert.equal(url.searchParams.get('category_id'), 'CgIYIQ');
      assert.equal(url.searchParams.get('data_id'), dataId);
      const token = url.searchParams.get('next_page_token');
      calls.push(token);
      return Response.json(token
        ? { photos: [photo(1), photo(2)] }
        : { photos: [photo(1)], serpapi_pagination: { next_page_token: 'second' } });
    },
  });

  const result = await run({ api });
  assert.deepEqual(calls, [null, 'second']);
  assert.equal(result.fotos_descargadas, 2);
  const manifest = await load();
  assert.equal(manifest.estado, 'completo');
  assert.equal(manifest.pdf, 'carta.pdf');

  const pdf = path.join(dir, manifest.pdf);
  const contents = await readFile(pdf, 'latin1');
  assert.match(contents, /^%PDF-/);
  assert.equal((contents.match(/\/Type \/Page\b/g) ?? []).length, 2);
  assert.ok(contents.includes(mapsUrl));

  await unlink(pdf);
  const rebuild = await run({ api: { menuPhotos: () => assert.fail('El PDF se regenera sin SerpApi') } });
  assert.equal(rebuild.manifest.estado, 'completo');
  assert.match(await readFile(pdf, 'latin1'), /^%PDF-/);

  await unlink(path.join(dir, manifest.fotos[0].archivo));
  const repair = await run({ api });
  assert.equal(repair.fotos_descargadas, 1);

  await writeFile(path.join(dir, manifest.fotos[0].archivo), 'foto dañada');
  await unlink(pdf);
  const damaged = await run({ api });
  assert.match(damaged.manifest.pdf_error, /Foto ilegible/);
  assert.equal((await load()).estado, 'parcial');
  assert.equal((await run({ api })).fotos_descargadas, 1);
  assert.equal((await load()).estado, 'completo');
});

test('una búsqueda de Menú vacía termina y una respuesta sin lista queda pendiente de reintento', async t => {
  const { load, run } = await setup(t);
  let body = { search_metadata: { status: 'Error' }, error: "Google Maps hasn't returned any results for this query." };
  const api = new SerpApi({ apiKey: 'test', delayMs: 0, fetchFn: async () => Response.json(body) });
  await run({ api, download: () => assert.fail('No hay fotos de menú') });
  assert.equal((await load()).estado, 'sin_seccion_carta');
  assert.equal((await load()).pdf, null);

  body = { search_metadata: { status: 'Success' } };
  await run({ api, retryFinal: true });
  assert.equal((await load()).estado, 'error');
});

test('reanuda la paginación tras el límite y conserva el cursor si se agota la cuota', async t => {
  const { load, run } = await setup(t);
  const api = { menuPhotos: async (_, token) => token
    ? { photos: [photo(2)] }
    : { photos: [photo(1)], nextToken: 'next' } };

  await run({ api, maxPages: 1 });
  assert.equal((await load()).estado, 'parcial');
  assert.equal((await load()).siguiente_pagina, 'next');
  const result = await run({ api: { menuPhotos: () => { throw new StopRun('Cuota'); } } });
  assert.equal(result.manifest.estado, 'pendiente_reanudar');
  assert.equal((await load()).estado, 'pendiente_reanudar');
  assert.equal((await load()).siguiente_pagina, 'next');

  const fail = await run({ api, download: () => { throw new Error('HTTP 503'); } });
  assert.equal(fail.fotos_descargadas, 0);
  assert.equal((await load()).motivo_parcial, 'fallo_descarga');
  const recovery = await run({ api, maxPages: 2 });
  assert.equal(recovery.fotos_descargadas, 1);
  assert.equal((await load()).estado, 'completo');
});

test('cambiar de ficha inicia su propio manifiesto y el PDF contiene solo las fotos del nuevo local', async t => {
  const { dir, link, load, run } = await setup(t);
  const api = { menuPhotos: async id => ({ photos: id === dataId ? [photo(1), photo(2)] : [photo(3)] }) };
  await run({ api });
  await atomicJSON(link, { estado: 'verificado', data_id: '0x123:0xabc', url_ficha_google_maps: mapsUrl });
  await run({ api });
  const manifest = await load();
  assert.equal(manifest.data_id, '0x123:0xabc');
  assert.deepEqual(manifest.fotos.map(item => item.url_origen), [photo(3).image]);
  const contents = await readFile(path.join(dir, manifest.pdf), 'latin1');
  assert.equal((contents.match(/\/Type \/Page\b/g) ?? []).length, 1);
});

test('un error de clave en una respuesta JSON detiene el lote sin exponer su contenido', async () => {
  const api = new SerpApi({
    apiKey: 'secret',
    delayMs: 0,
    fetchFn: async () => Response.json({ error: 'api_key=secret bad account' }),
  });
  await assert.rejects(
    api.menuPhotos(dataId),
    error => error instanceof StopRun && !error.message.includes('api_key=secret'),
  );
});
