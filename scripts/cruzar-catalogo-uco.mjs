import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const norm=x=>String(x??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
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
export async function matchCatalog(rows,dir){
 const original=JSON.parse((await readFile(path.join(dir,'catalogo-uco-2026.json'),'utf8')).replace(/^\uFEFF/,''));
 const catalog=original.map(p=>({referencia:p.reference,nombre:p.productName,formato:p.format,precio_catalogo:p.price,moneda:null,unidad_facturacion:null,iva_incluido:null,origen:'precios_uco_2026_definitivo.json'}));
 const opportunities=[];
 for(const r of rows){
  const recommendations=[];
  for(const [term,pattern,selector,type,validation] of rules){
   const evidence=r.productos.filter(p=>pattern.test(norm([p.nombre,...(p.ingredientes_explicitos??[]),p.descripcion??''].join(' '))));
   if(!evidence.length)continue;
   const options=catalog.filter(p=>selector.test(norm(p.nombre))&&!/pale|fin existencias/i.test(p.nombre)).slice(0,3);
   for(const product of options){
    const refs=evidence.map(p=>({plato_id:p.id,plato:p.nombre,carta_id:p.carta_id,fuente_id:p.fuente_id}));
    recommendations.push({producto_uco:product,termino_detectado:term,tipo_encaje:type,estado:'candidato_por_validar',evidencias:refs,validaciones_pendientes:[validation,'Confirmar proveedor actual, interés, consumo, disponibilidad y condiciones comerciales UCO.'],no_demuestra_compra_actual:true});
   }
  }
  r.prospeccion_uco={estado:recommendations.length?'candidatos_detectados':r.productos.length?'sin_coincidencias_en_reglas':'pendiente_carta',productos_recomendados:recommendations,puntuacion:null,metodo:'reglas explícitas sobre nombres, descripciones e ingredientes publicados; revisión comercial requerida',requiere_validacion_comercial:true};
  if(recommendations.length)opportunities.push({establecimiento_id:r.id,nombre:r.nombre,municipio:r.ubicacion.municipio,direccion:r.ubicacion.direccion,prioridad_geografica:r.prioridad_geografica,contacto:r.contacto,numero_productos_uco_candidatos:recommendations.length,estado_apertura_maps:r.google_maps.estado_negocio_observado??null,propuestas:recommendations,fuentes:r.fuentes});
 }
 opportunities.sort((a,b)=>a.prioridad_geografica-b.prioridad_geografica||b.numero_productos_uco_candidatos-a.numero_productos_uco_candidatos);
 await writeFile(path.join(dir,'oportunidades-uco.json'),JSON.stringify({fecha:'2026-11-10',alcance:'Candidatos derivados exclusivamente de las cartas recopiladas; no incluye demanda ni compras reales.',condiciones_precios:'El catálogo no declara moneda, IVA ni unidad de facturación. Se conserva el precio original sin convertirlo a €/kg ni calcular margen o ahorro.',total_establecimientos:opportunities.length,establecimientos:opportunities},null,2)+'\n');
 return {estado:'aportado_por_usuario',archivo:'catalogo-uco-2026.json',total:catalog.length,condiciones:'Moneda, IVA y unidad de facturación no declarados en la fuente.',productos:catalog};
}
