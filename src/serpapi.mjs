import { setTimeout as sleep } from 'node:timers/promises';
import { mapsQuery } from './caib.mjs';

export const MENU_CATEGORY = 'CgIYIQ';
export class StopRun extends Error {}

export function normalizePlace(raw) {
  const place_id = typeof raw.place_id === 'string' && raw.place_id ? raw.place_id : null;
  const data_id = typeof raw.data_id === 'string' && raw.data_id ? raw.data_id : null;
  const hexCid = data_id?.match(/^0x[\da-f]+:(0x[\da-f]+)$/i)?.[1];
  const cid = /^\d+$/.test(raw.data_cid ?? '') ? String(raw.data_cid) : hexCid && BigInt(hexCid).toString();
  const query = new URLSearchParams({ api: '1', query: raw.title || place_id, query_place_id: place_id });
  const url = place_id ? `https://www.google.com/maps/search/?${query}` : cid ? `https://www.google.com/maps?cid=${cid}` : null;
  const website = URL.parse(raw.website ?? '');
  return {
    id: place_id || data_id || cid,
    place_id,
    data_id,
    displayName: { text: raw.title ?? '' },
    formattedAddress: raw.address ?? '',
    location: raw.gps_coordinates ?? null,
    googleMapsUri: url,
    url_origen: place_id ? 'place_id' : cid ? 'cid' : null,
    website: website && ['https:', 'http:'].includes(website.protocol) && !website.username && !website.password
      ? website.href : null,
  };
}

export class SerpApi {
  calls = 0;

  constructor({ apiKey, maxRequests = 100, delayMs = 1000, signal, fetchFn = fetch }) {
    if (!apiKey?.trim()) throw new Error('Falta SERPAPI_API_KEY. Configura la clave de SerpApi en .env.');
    Object.assign(this, { apiKey, maxRequests, delayMs, signal, fetchFn });
  }

  async request(params) {
    const url = new URL('https://serpapi.com/search.json');
    for (const [key, value] of Object.entries({ ...params, api_key: this.apiKey })) {
      if (value != null) url.searchParams.set(key, value);
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      this.signal?.throwIfAborted();
      if (this.calls >= this.maxRequests) throw new StopRun('Límite de peticiones SerpApi alcanzado.');
      await sleep(this.delayMs + (attempt ? 1000 * 2 ** (attempt - 1) : 0), undefined, { signal: this.signal });
      const timeout = AbortSignal.timeout(60_000);
      const signal = this.signal ? AbortSignal.any([timeout, this.signal]) : timeout;
      this.calls++;

      const response = await this.fetchFn(url, { signal, redirect: 'error' }).catch(() => null);
      this.signal?.throwIfAborted();
      if (!response || response.status >= 500) {
        await response?.body?.cancel();
        if (attempt < 2) continue;
        throw new Error(response ? `SerpApi HTTP ${response.status}` : 'No se pudo conectar con SerpApi.');
      }
      if ([401, 402, 403, 429].includes(response.status)) {
        await response.body?.cancel();
        throw new StopRun(`SerpApi HTTP ${response.status}. Revisa la clave, el saldo o la cuota.`);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`SerpApi HTTP ${response.status}`);
      }

      const data = await response.json().catch(() => null);
      if (!data) throw new Error('Respuesta JSON de SerpApi inválida.');
      if (/hasn.t returned any results|no (?:results|photos) (?:found|available)/i.test(data.error ?? '')) return null;
      if (/api.?key|account|quota|rate limit|out of searches/i.test(data.error ?? '')) {
        throw new StopRun('SerpApi rechazó la consulta. Revisa la clave, el saldo o la cuota.');
      }
      if (data.error || (data.search_metadata?.status && data.search_metadata.status !== 'Success')) {
        throw new Error('SerpApi no pudo completar la consulta.');
      }
      return data;
    }
  }

  async search(record, alias) {
    const coords = record.coordenadas;
    const data = await this.request({
      engine: 'google_maps',
      type: 'search',
      q: mapsQuery(alias ? { ...record, nombre: alias } : record),
      hl: 'es',
      google_domain: 'google.es',
      ll: coords ? `@${coords.latitude},${coords.longitude},15z` : undefined,
    });
    if (!data) return [];
    const { local_results: local, place_results: place } = data;
    if (!Array.isArray(local) && !place) throw new Error('Respuesta de SerpApi sin resultados de búsqueda reconocibles.');
    return [...(Array.isArray(local) ? local : []), place].filter(Boolean).map(normalizePlace);
  }

  async photoDataId(placeId) {
    const data = await this.request({ engine: 'google_maps', place_id: placeId, hl: 'es', google_domain: 'google.es' });
    const place = data?.place_results;
    return place?.place_id === placeId ? normalizePlace(place).data_id : null;
  }

  async menuPhotos(dataId, token) {
    const data = await this.request({
      engine: 'google_maps_photos',
      data_id: dataId,
      category_id: MENU_CATEGORY,
      next_page_token: token,
      hl: 'es',
    });
    if (data && !Array.isArray(data.photos)) throw new Error('Respuesta de SerpApi sin lista de fotos.');
    return { photos: data?.photos ?? [], nextToken: data?.serpapi_pagination?.next_page_token };
  }
}
