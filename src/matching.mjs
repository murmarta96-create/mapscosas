import { addressParts, normalize } from './caib.mjs';

const businessWords = /\b(?:bar|restaurants?|restaurantes?|cafeteria|cafe|pizzeria)\b/g;
const streetWords = /\b(?:carrer|calle|carretera|ctra|placa|plaza|pl|avenida|avinguda|avda|av|paseo|passeig|pg|de|del|la|el|sa|es|d)\b|\bc(?=\/)/g;
const words = text => normalize(text).match(/[\p{L}\d]+/gu) ?? [];
const streetKey = text => words(normalize(text)
  .replace(streetWords, ' ')
  .replace(/\bpoligono\b/g, 'poligon')
  .replace(/\bparcel(?:·l|l)?a\b/g, 'parcela')).join(' ');

function proximity(a, b) {
  if (!a || !b || ![a.latitude, a.longitude, b.latitude, b.longitude].every(Number.isFinite)) return false;
  const radians = Math.PI / 180;
  const north = (b.latitude - a.latitude) * radians;
  const east = (b.longitude - a.longitude) * radians * Math.cos((a.latitude + b.latitude) * radians / 2);
  return Math.hypot(north, east) * 6_371_000 <= 150;
}

function compare(record, place) {
  const candidate = new Set(words(normalize(place.displayName.text).replace(businessWords, ' ')));
  const names = [record.nombre, ...(record.nombres_comerciales ?? [])].map(text =>
    new Set(words(normalize(text).replace(businessWords, ' '))));
  const compared = names.map(name => {
    const common = [...name].filter(word => candidate.has(word)).length;
    return {
      overlap: common / Math.max(1, name.size + candidate.size - common),
      containsName: common >= 2 && (common === name.size ||
        (candidate.size === common && name.size - common <= 2)),
    };
  });
  const overlap = Math.max(...compared.map(item => item.overlap));

  const source = addressParts(record.direccion);
  const target = addressParts(place.formattedAddress);
  const street = streetKey(source.calle);
  const targetStreet = streetKey(target.calle);
  const sameStreet = Boolean(street) && street === targetStreet;
  const bothNumbers = source.numero && target.numero;
  const sameNumber = Boolean(bothNumbers) && normalize(source.numero) === normalize(target.numero);
  const bothPostcodes = source.codigo_postal && target.codigo_postal;
  const samePostcode = Boolean(bothPostcodes) && source.codigo_postal === target.codigo_postal;
  const addressText = ` ${words(place.formattedAddress).join(' ')} `;
  const sameTown = [record.municipio, record.localidad].some(town => {
    const parts = words(town);
    return parts.length > 0 && addressText.includes(` ${parts.join(' ')} `);
  });

  const numberedLand = /\b(?:parcela|km) \d+\b/.test(street);
  const unnumbered = !source.numero && !target.numero;
  const addressMatch = sameStreet && (sameNumber || (unnumbered && samePostcode && (numberedLand || overlap === 1))) &&
    (bothPostcodes ? samePostcode : sameTown);
  const conflictingPortal = sameStreet && bothNumbers && !sameNumber;
  const conflictingParcel = numberedLand && /\b(?:parcela|km) \d+\b/.test(targetStreet) && !sameStreet;
  const conflict = (bothPostcodes && !samePostcode) || conflictingPortal || conflictingParcel;
  const location = addressMatch || (!conflict && proximity(record.coordenadas, place.location));
  const similarity = addressMatch && compared.some(item => item.containsName) ? Math.max(overlap, 0.85) : overlap;
  return { place, similarity, location, score: similarity * 0.75 + (location ? 0.25 : 0) };
}

export function isMapsURL(value) {
  const url = URL.parse(value);
  if (!url) return false;
  const googleMapsHost = ['maps.google.com', 'maps.google.es', 'maps.app.goo.gl'].includes(url.hostname);
  const googleHost = ['google.com', 'www.google.com', 'google.es', 'www.google.es'].includes(url.hostname);
  const mapsPath = url.pathname === '/maps' || url.pathname.startsWith('/maps/');
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    (googleMapsHost || (googleHost && mapsPath));
}

export function selectPlace(record, places) {
  const unique = [];
  for (const place of places) {
    if (!place.id) continue;
    const index = unique.findIndex(saved => saved.id === place.id || (place.data_id && saved.data_id === place.data_id));
    if (index < 0) unique.push(place);
    else if (place.place_id && place.data_id) unique[index] = place;
  }
  const ranked = unique.map(place => compare(record, place)).sort((a, b) => b.score - a.score);
  const [best, second] = ranked;
  const accepted = best?.location && best.similarity >= 0.7 &&
    (!second || best.score - second.score >= 0.1) && isMapsURL(best.place.googleMapsUri);

  return {
    elegido: accepted ? best.place : null,
    estado: accepted ? 'verificado' : best ? 'requiere_revision' : 'sin_resultados',
    candidatos: ranked.slice(0, 5).map(({ place, score, similarity, location }) => ({
      nombre: place.displayName.text,
      direccion: place.formattedAddress,
      place_id: place.place_id,
      data_id: place.data_id,
      url_ficha_google_maps: isMapsURL(place.googleMapsUri) ? place.googleMapsUri : null,
      puntuacion: score,
      nombre_similitud: similarity,
      ubicacion_coincide: location,
    })),
  };
}
