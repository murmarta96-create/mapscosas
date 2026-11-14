import path from 'node:path';
import { normalize as norm } from '../src/caib.mjs';
import { atomicJSON, readJSON } from '../src/files.mjs';
// Cada regla relaciona una mención explícita con una familia concreta del catálogo.
// Son hipótesis comerciales: formato, variedad, elaboración y precio deben validarse.
const rules=[
 ['patata',/\bpatata[s]?\b/,/^patata (agria \(especial freir\)|pelada y cortada espanola|pelada entera)/,'ingrediente','Validar variedad, calibre y corte.'],
 ['patató',/\bpatato\b/,/^patato\b|^patata pelada patato/,'ingrediente','Validar calibre y elaboración.'],
 ['boniato',/\bboniato\b/,/^patata sweet potato|^boniato dados/,'ingrediente','Validar dados frente a bastones, textura y uso de congelado.'],
 ['cebolla',/\bcebolla[s]?\b/,/^cebolla pelada entera$/,'ingrediente','Confirmar si necesita cebolla blanca o morada y su presentación.'],
 ['cebolla morada',/\bcebolla morada\b/,/^cebolla morada pelada entera$/,'ingrediente','Confirmar formato y corte.'],
 ['ajo',/\bajo\b|\bajillo\b/,/^ajo pelado$/,'ingrediente','Confirmar formato y consumo.'],
 ['zanahoria',/\bzanahoria[s]?\b/,/^zanahoria entera pelada$/,'ingrediente','Validar calibre y corte.'],
 ['lechuga',/\blechuga\b/,/^lechuga iceberg 9 mm$/,'ingrediente','La carta no acredita variedad iceberg; validar variedad y corte.'],
 ['col',/\bcol\b/,/^col blanca rallada$/,'ingrediente','Validar variedad y corte.'],
 ['tomate',/\btomate\b/,/^tomate dado$/,'ingrediente','La carta no acredita corte en dado; validar uso y variedad, especialmente ramellet.'],
 ['aguacate',/\baguacate\b|\bguacamole\b/,/^aguacate cubos/,'ingrediente','Alternativa congelada; confirmar si admite sustituir producto fresco o guacamole elaborado.'],
 ['champiñón',/\bchampinon(?:es)?\b/,/^champinon laminado 4/,'ingrediente','Alternativa congelada; confirmar aceptación y corte.'],
 ['setas',/\bsetas\b/,/^coctel de setas baby|^setas del bosque/,'ingrediente','Confirmar variedades: una mezcla no equivale a boletus o ceps.'],
 ['alcachofa',/\balcachofa[s]?\b/,/^alcachofa troceada 4/,'ingrediente','Confirmar troceado, variedad y uso de congelado.'],
 ['judía verde',/\bjudia[s]? verde[s]?\b/,/^judia verde plana/,'ingrediente','Confirmar formato y uso de congelado.'],
 ['frutos rojos',/\bfrutos rojos\b/,/^frutas del bosque/,'ingrediente','Confirmar uso de mezcla congelada; no equivale necesariamente a fruta fresca.'],
 ['melocotón',/\bmelocoton\b/,/^melocoton cubos/,'ingrediente','Confirmar uso de congelado en dados frente a pieza fresca a la brasa.'],
 ['fingers de pollo',/\bfingers de (?:pechuga de )?pollo\b/,/^fingers de pechuga pollo/,'alternativa_elaborada','Validar receta, tamaño y si lo elaboran en cocina.'],
 ['palitos de mozzarella',/\bpalitos de mozzarella\b/,/^palitos de mozzarella/,'alternativa_elaborada','Validar gramaje, empanado y ración.'],
 ['aros de cebolla',/\baros de cebolla\b/,/^aros de cebolla rebozada 6/,'alternativa_elaborada','Validar gramaje y ración.'],
 ['calamares rebozados',/\bcalamares rebozados\b|\bcalamar(?:es)? (?:a la )?romana\b/,/^calamar romana extra/,'alternativa_elaborada','Validar especie, calibre y rebozado.'],
 ['hamburguesa vegetal',/\bveggie burger\b|\b(?:burger|hamburguesa) veggie\b/,/^burguer 0% carne/,'alternativa_elaborada','Confirmar receta, composición y requisitos vegetarianos.'],
 ['chili con carne',/\bchili (?:con|de) carne\b/,/^chili con carne/,'alternativa_elaborada','Validar receta, picante y elaboración propia.'],
 ['bacon',/\bbacon\b/,/^bacon ahumado loncheado/,'ingrediente','Confirmar corte, curación y gramaje.'],
 ['demi-glace',/\bdemi[- ]?glace\b/,/^base salsa demiglace/,'base_cocina','Confirmar elaboración propia, dosificación y especificaciones.'],
 ['caldo de pescado',/\bfumet de pescado\b|\bcaldo de pescado\b/,/^base caldo de pescado/,'base_cocina','Confirmar elaboración propia y dosificación.'],
 ['pomodoro',/\bsalsa pomodoro\b/,/^salsa pomodoro/,'base_cocina','Validar receta y elaboración propia.']
];
const catalogFile = 'catalogo-uco-2026.json';
const terms = 'Moneda, IVA y unidad de facturación sin especificar en el catálogo.';

export async function analyzeCatalog(rows, dir) {
  const original = await readJSON(path.join(dir, catalogFile));
  if (!Array.isArray(original) || !original.length) throw new Error(`No se pudo leer ${catalogFile}.`);
  const identifiers = new Set();
  const products = original.map(item => {
    if (typeof item.reference !== 'string' || !item.reference.trim() || identifiers.has(item.reference) ||
        typeof item.productName !== 'string' || !item.productName.trim()) {
      throw new Error(`Referencia UCO duplicada o incompleta: ${item.reference}`);
    }
    identifiers.add(item.reference);
    return {
      referencia: item.reference, nombre: item.productName, formato: item.format ?? null,
      precio_catalogo: item.price ?? null, moneda: null, unidad_facturacion: null, iva_incluido: null,
      origen: 'precios_uco_2026_definitivo.json',
    };
  });
  const opportunities = [];
  for (const row of rows) {
    const proposals = [];
    for (const [term, pattern, selector, type, validation] of rules) {
      const source = row.productos.filter(dish =>
        pattern.test(norm([dish.nombre, ...(dish.ingredientes_explicitos ?? []), dish.descripcion ?? ''].join(' '))),
      );
      if (!source.length) continue;
      const options = products.filter(product =>
        selector.test(norm(product.nombre)) && !/pale|fin existencias/i.test(product.nombre),
      ).slice(0, 3);
      const evidence = source.map(dish => ({
        plato_id: dish.id, plato: dish.nombre, carta_id: dish.carta_id, fuente_id: dish.fuente_id,
      }));
      for (const product of options) {
        proposals.push({
          producto_uco: product, termino_detectado: term, tipo_encaje: type,
          estado: 'candidato_por_validar', evidencias: evidence,
          validaciones_pendientes: [validation, 'Confirmar proveedor, consumo y condiciones comerciales.'],
          no_demuestra_compra_actual: true,
        });
      }
    }
    row.prospeccion_uco = {
      estado: proposals.length ? 'candidatos_detectados' : row.productos.length ? 'sin_coincidencias_en_reglas' : 'pendiente_carta',
      productos_recomendados: proposals, puntuacion: null,
      metodo: 'Reglas sobre nombres, descripciones e ingredientes publicados en la carta.',
      requiere_validacion_comercial: true,
    };
    if (proposals.length) opportunities.push({
      establecimiento_id: row.id, nombre: row.nombre, municipio: row.ubicacion.municipio, direccion: row.ubicacion.direccion,
      prioridad_geografica: row.prioridad_geografica, contacto: row.contacto,
      numero_productos_uco_candidatos: proposals.length, estado_apertura_maps: row.google_maps.estado_negocio_observado ?? null,
      propuestas: proposals, fuentes: row.fuentes,
    });
  }
  opportunities.sort((a, b) => a.prioridad_geografica - b.prioridad_geografica ||
    b.numero_productos_uco_candidatos - a.numero_productos_uco_candidatos);
  return {
    catalog: { estado: 'aportado_por_usuario', archivo: catalogFile, total: products.length, condiciones: terms, productos: products },
    opportunities,
  };
}

export async function matchCatalog(rows, dir) {
  const { catalog, opportunities } = await analyzeCatalog(rows, dir);
  await atomicJSON(path.join(dir, 'oportunidades-uco.json'), {
    fecha: '2026-11-10',
    alcance: 'Hipótesis comerciales basadas en las cartas recopiladas.',
    condiciones_precios: catalog.condiciones,
    total_establecimientos: opportunities.length,
    establecimientos: opportunities,
  });
  return catalog;
}
