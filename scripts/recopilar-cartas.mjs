import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/restaurantes-mallorca');
const decode = s => s.replace(/&amp;/g, '&').replace(/&#0*39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const plain = s => decode(s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
const cache = path.join(dir, 'paginas');
await mkdir(cache, { recursive: true });
const errors = [];
const pause = ms => new Promise(r => setTimeout(r, ms));
async function get(url) {
  const key = createHash('sha256').update(url).digest('hex').slice(0, 20);
  const file = path.join(cache, key + '.html');
  try { return await readFile(file, 'utf8'); } catch {}
  const r = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'RestaurantMenuResearch/1.0 (public menu research; low rate)' } });
  if (!r.ok) throw Error(`HTTP ${r.status}`);
  const html = await r.text();
  if (/captcha-delivery|verify you are human|cf-chl-/i.test(html)) throw Error('Control de acceso: requiere consulta manual');
  await writeFile(file, html, 'utf8');
  await pause(650);
  return html;
}
const save = async (name, data) => writeFile(path.join(dir, name), JSON.stringify(data, null, 2) + '\n');
const map = JSON.parse(await readFile(path.join(dir, 'menumallorca-directorio.json'), 'utf8'));
const corpus = await readFile(path.join(dir, 'menumallorca-corpus.txt'), 'utf8');
const byUrl = new Map(map.establecimientos.map(r => [r.url, { ...r, direccion: null, telefono: null, cartas_enlazadas: [], fuente: 'https://menumallorca.com/llms-full.txt', consultado_el: '2026-11-10' }]));
let zone = null;
for (const line of corpus.split('\n')) {
  if (line.startsWith('## ')) zone = line.slice(3).replace(/ — \d+ restaurantes.*$/, '').trim();
  if (!line.startsWith('- **')) continue;
  const url = line.match(/https:\/\/menumallorca\.com\/restaurante\/\S+/)?.[0];
  if (!url) continue;
  const row = byUrl.get(url);
  if (!row) { errors.push({ url, error: 'Ficha del corpus no encontrada en mapa' }); continue; }
  row.zona_corpus = zone;
  const parts = line.split(' · ');
  row.telefono = parts.find(s => s.startsWith('tel. '))?.slice(5) ?? null;
  const urlPosition = parts.findIndex(s => s.startsWith('https://menumallorca.com/restaurante/'));
  const addressPosition = row.telefono ? urlPosition - 2 : urlPosition - 1;
  row.direccion = addressPosition >= 0 && !/reseñas|menú del día|\*\*/.test(parts[addressPosition]) ? parts[addressPosition] : null;
  row.cartas_enlazadas = [...line.matchAll(/carta: (https?:\/\/\S+)/g)].map(m => m[1]);
}
const near = ['Alcúdia', "Port d'Alcúdia", 'Muro', 'Pollença', 'Port de Pollença', 'Búger', 'Campanet', 'Llubí', 'Inca', 'Santa Margalida', 'Can Picafort', 'Selva'];
for (const r of byUrl.values()) r.prioridad = r.zs.includes('Sa Pobla') ? 1 : r.zs.some(z => near.includes(z)) ? 2 : 3;
await save('menumallorca-directorio-enriquecido.json', { fuente: map.fuente, corpus: 'https://menumallorca.com/llms-full.txt', fecha_consulta: '2026-11-10', total: byUrl.size, establecimientos: [...byUrl.values()].sort((a,b) => a.prioridad-b.prioridad || a.nombre.localeCompare(b.nombre)) });

function parse(html, url) {
  const schemas = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { schemas.push(JSON.parse(m[1])); } catch {}
  }
  const links = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(m => ({ url: new URL(decode(m[1]), url).href, texto: plain(m[2]) }));
  const relevant = links.filter(l => /^https?:/.test(l.url) && /carta|men[uú]|thefork|tripadvisor|qrcarta/i.test(l.texto + ' ' + l.url) && !/\/admin|register|contacto|\/zona\/|\/cocina\/|\/(en|de|ca)\//i.test(l.url));
  // Structured menu items only: no inference of products from navigation, reviews or descriptions.
  const products = [];
  const walk = x => {
    if (!x || typeof x !== 'object') return;
    if (x['@type'] === 'MenuItem' || (Array.isArray(x['@type']) && x['@type'].includes('MenuItem'))) products.push(x);
    Object.values(x).forEach(v => Array.isArray(v) ? v.forEach(walk) : typeof v === 'object' && walk(v));
  };
  schemas.forEach(walk);
  return { url, consultado_el: '2026-11-10', estado: 'consultado', titulo: plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ''), datos_estructurados: schemas, enlaces_cartas: [...new Map(relevant.map(l => [l.url,l])).values()], productos_estructurados: products, texto_consulta: plain(html).slice(0, 100000), cache_sha256: createHash('sha256').update(url).digest('hex').slice(0,20) + '.html' };
}
const local = [...byUrl.values()].filter(r => r.prioridad === 1);
const menuUrls = [...new Set([...byUrl.values()].flatMap(r => r.cartas_enlazadas))];
const queue = [...new Set([...local.map(r => r.url), ...menuUrls])];
const pages = [];
let cursor = 0;
async function worker() {
  while (cursor < queue.length) {
    const url = queue[cursor++];
    try { pages.push(parse(await get(url), url)); }
    catch (e) { errors.push({ url, error: String(e.message), consultado_el: '2026-11-10' }); }
    if (pages.length % 15 === 0) console.log(`Consultadas ${pages.length}/${queue.length}`);
  }
}
await Promise.all([worker(), worker()]);
await save('cartas-recopiladas-web.json', { fecha_consulta: '2026-11-10', alcance: 'Fichas de Sa Pobla y todos los enlaces de carta explícitos del corpus MenuMallorca de toda Mallorca. El texto sin estructurar requiere extracción posterior.', paginas: pages, errores: errors });
await save('cola-recopilacion.json', { fecha: '2026-11-10', prioridades: { 1: 'Sa Pobla', 2: near, 3: 'Resto de Mallorca' }, establecimientos: [...byUrl.values()].sort((a,b)=>a.prioridad-b.prioridad).map(r => ({ nombre:r.nombre, zona:r.zona, prioridad:r.prioridad, url:r.url, estado_ficha: pages.some(p=>p.url===r.url) ? 'consultada' : 'pendiente', cartas_enlazadas:r.cartas_enlazadas })) });
console.log(JSON.stringify({ directorio: byUrl.size, sa_pobla:local.length, cartas_enlazadas:menuUrls.length, paginas_consultadas:pages.length, errores:errors.length },null,2));
