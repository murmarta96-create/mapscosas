export const CAIB_URL = 'https://intranet.caib.es/opendatacataleg/files/dataset/empreses_restauracio_mallorca/empreses_restauracio_mallorca.geojson';

export function normalize(text) {
  return String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

export function folderId(id) {
  if (typeof id !== 'string' || !id.trim()) throw new Error('El registro no tiene Signatura');
  // Reversible y seguro también para IDs con barras, puntos, dos puntos o nombres reservados.
  return encodeURIComponent(id).replace(/[.!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i, s => `%${s.charCodeAt(0).toString(16).toUpperCase()}${s.slice(1)}`);
}

export function recordsFromGeoJSON(data) {
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Se esperaba un GeoJSON FeatureCollection del CAIB');
  const seen = new Set();
  return data.features.map((feature, index) => {
    const p = feature.properties ?? {};
    const id = p.Signatura;
    if (typeof id !== 'string' || !id.trim()) throw new Error(`Fila ${index + 1}: Signatura vacía; no se inventará una ID`);
    if (seen.has(id)) throw new Error(`Signatura duplicada en la fuente: ${id}`);
    seen.add(id);
    const coordinates = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
    const lat = coordinates?.[1], lng = coordinates?.[0];
    return {
      id_caib: id, carpeta: folderId(id), nombre: String(p['Denominació comercial'] ?? ''),
      direccion: String(p['Direcció'] ?? ''), municipio: String(p.Municipi ?? ''),
      localidad: String(p.Localitat ?? ''), tipo: String(p.Grup ?? ''), estado_caib: String(p.Estat ?? ''),
      coordenadas: Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { latitude: lat, longitude: lng } : null,
      propiedades_caib: p,
    };
  });
}

const generic = new Set(['bar','restaurante','restaurant','cafeteria','cafe','pizzeria']);
const streetGeneric = new Set(['carrer','calle','carretera','placa','avenida','avinguda','paseo','passeig','de','del','la','el','sa','es','illes','balears','mallorca','spain','espana','palma']);
const tokens = text => normalize(text).match(/[a-z0-9]+/g) ?? [];
const nameTokens = text => tokens(text).filter(t => !generic.has(t));
const distance = (a,b) => {
  if (!a || !b || ![a.latitude,a.longitude,b.latitude,b.longitude].every(Number.isFinite)) return null;
  const rad = x => x*Math.PI/180;
  const v = Math.sin(rad(b.latitude-a.latitude)/2)**2 + Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(rad(b.longitude-a.longitude)/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(v),Math.sqrt(Math.max(0,1-v)));
};

export function rankCandidate(record, candidate) {
  const a = new Set(nameTokens(record.nombre)), b = new Set(nameTokens(candidate.title));
  const common = [...a].filter(x => b.has(x)).length;
  const similarity = common / Math.max(1, new Set([...a,...b]).size);
  const postcode = text => text.match(/\b07\d{3}\b/)?.[0];
  const address = String(candidate.address ?? '');
  const postcodeMatch = !!postcode(record.direccion) && postcode(record.direccion) === postcode(address);
  const at = tokens(record.direccion), bt = tokens(address);
  const street = at.some(t => !streetGeneric.has(t) && /^[a-z]{3,}$/.test(t) && !tokens(record.municipio).includes(t) && bt.includes(t));
  const houseNumber = at.some(t => /^\d{1,4}$/.test(t) && bt.includes(t));
  const metres = distance(record.coordenadas, candidate.gps_coordinates);
  const location = metres !== null && metres <= 150 || postcodeMatch && street && houseNumber;
  const score = similarity * 0.75 + (location ? 0.25 : 0);
  return { candidate, score, nombre_similitud: similarity, distancia_m: metres, ubicacion_coincide: location, codigo_postal_coincide: postcodeMatch };
}

export function chooseCandidate(record, candidates) {
  const unique = [...new Map(candidates.filter(p=>p?.data_id).map(p=>[p.data_id,p])).values()];
  const ranked = unique.map(c=>rankCandidate(record,c)).sort((a,b)=>b.score-a.score);
  const best = ranked[0];
  const accepted = best && best.nombre_similitud >= 0.7 && best.ubicacion_coincide && best.score >= 0.775 && (!ranked[1] || best.score-ranked[1].score >= 0.1);
  return { elegido: accepted ? best.candidate : null, candidatos: ranked.slice(0,5), motivo: !best ? 'sin_resultados' : accepted ? 'nombre_y_ubicacion' : 'requiere_revision' };
}

export function findMenuCategory(categories = []) {
  return categories.find(c => typeof c.id === 'string' && /^(menu|menus|carta|cartas|menu y precios|menu del restaurante)$/.test(normalize(c.title).trim())) ?? null;
}
