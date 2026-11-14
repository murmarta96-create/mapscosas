import path from 'node:path';
import { parseArgs } from 'node:util';
import { normalize } from './caib.mjs';
import { readJSON } from './files.mjs';

async function search() {
  const { values, positionals } = parseArgs({
    options: { output: { type: 'string' } },
    allowPositionals: true,
  });
  const terms = normalize(positionals.join(' ')).split(/[\s,]+/u).filter(Boolean);
  if (!terms.length) throw new Error('Uso: npm run buscar -- "nombre, dirección, municipio o ID CAIB" [--output ruta]');

  const defaultOutput = path.resolve(import.meta.dirname, '../cartas');
  const catalog = await readJSON(path.resolve(values.output ?? defaultOutput, 'maps-por-id.json'));
  if (!catalog) throw new Error('Genera el catálogo con npm run plan.');

  const idQuery = terms.length === 1 && /^[a-z]+\/\d+$/.test(terms[0]);
  const results = Object.entries(catalog)
    .filter(([id, local]) => {
      if (idQuery) return normalize(id) === terms[0];
      const text = normalize([id, local.nombre, ...(local.nombres_comerciales ?? []), local.direccion,
        local.localidad, local.municipio].join(' '));
      return terms.every(term => text.includes(term));
    })
    .map(([id_caib, local]) => ({
      id_caib, ...local,
      ...(local.registros_restauracion ? { fichas_restauracion: local.registros_restauracion.map(id => {
        const { nombre, direccion, enlace_maps, enlace_busqueda, pdf_carta } = catalog[id];
        return { id_caib: id, nombre, direccion, enlace_maps, enlace_busqueda, pdf_carta };
      }) } : {}),
    }));
  console.log(JSON.stringify(results, null, 2));
}

try {
  await search();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
