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

const houseNumber = String.raw`\d{1,4}(?:[a-z]|\s+bis)?(?:\s*[-–]\s*\d{1,4}[a-z]?)?`;
const separatedPortal = new RegExp(String.raw`^(${houseNumber})(?=$|[.,\s])`, 'iu');
const trailingPortal = new RegExp(String.raw`^(.+?)\s+(${houseNumber}|s\s*\/?\s*n)$`, 'iu');

export function addressParts(address) {
  const postcode = address.match(/\b\d{5}\b/);
  const line = address.slice(0, postcode?.index).trim().replace(/[.,]+$/, '').trim();
  const [first, second = ''] = line.split(',', 2).map(part => part.trim());
  const inline = first.match(trailingPortal);
  const rural = /\b(?:km|pol[ií]gon[oa]?|parcel(?:·l|l)?a)\b/i.test(first) || /^km\b/i.test(second);
  const number = second.match(separatedPortal)?.[1] ?? inline?.[2];
  const street = rural ? line : (inline?.[1] ?? first);
  const numero = !rural && /^\d/.test(number ?? '') ? number.replace(/\s*[-–]\s*/g, '-') : null;
  return { calle: street && street !== '-' ? street : null, numero, codigo_postal: postcode?.[0] ?? null };
}

export function mapsQuery({ nombre, direccion, municipio }) {
  return [nombre, direccion, municipio, 'Mallorca España'].filter(Boolean).join(' ');
}

export function recordsFromGeoJSON(data) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) {
    throw new Error('Se esperaba un GeoJSON con establecimientos del CAIB.');
  }
  const seen = new Set();
  return data.features.map((feature, index) => {
    const p = feature?.properties ?? {};
    const id = p.Signatura;
    if (typeof id !== 'string' || !id.trim()) throw new Error(`Fila ${index + 1}: Signatura vacía; no se inventará una ID`);
    if (seen.has(id)) throw new Error(`Signatura duplicada en la fuente: ${id}`);
    seen.add(id);
    const coordinates = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
    const longitude = coordinates?.[0];
    const latitude = coordinates?.[1];
    const direccion = String(p['Direcció'] ?? '').trim();
    const location = Number.isFinite(latitude) && Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
    return {
      id_caib: id,
      carpeta: folderId(id),
      nombre: String(p['Denominació comercial'] ?? '').trim(),
      direccion,
      ...addressParts(direccion),
      municipio: String(p.Municipi ?? '').trim(),
      localidad: String(p.Localitat ?? '').trim(),
      tipo: String(p.Grup ?? '').trim(),
      estado_caib: String(p.Estat ?? '').trim(),
      coordenadas: location,
      propiedades_caib: p,
    };
  });
}
