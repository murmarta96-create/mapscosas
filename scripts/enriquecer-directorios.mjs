import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const norm=x=>String(x??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replace(/&amp;/g,'&');
const name=x=>norm(x).replace(/\b(bar|restaurant|restaurante|cafeteria|cafe|pizzeria|rest|by zafiro)\b/g,'').replace(/[^a-z0-9]/g,'');
const zip=x=>String(x??'').match(/\b07\d{3}\b/)?.[0];
const words=x=>norm(x).replace(/\b(carrer|calle|carretera|placa|paseo|avinguda|avenida|palma|mallorca|illes|balears|espana|spain|pobla|local|planta|baixos|bajos|de|del|la|el|sa|es|s|n)\b/g,'').match(/[a-z]{3,}|\d+/g)??[];
const date='2026-11-10';
const near=['alcudia','muro','pollenca','buger','campanet','llubi','inca','santa margalida','selva'];
const priority=r=>norm(r.ubicacion.municipio)==='sa pobla'||norm(r.ubicacion.localidad)==='sa pobla'?1:near.includes(norm(r.ubicacion.municipio))?2:3;
export async function enrich(rows,dir){
 const get=async n=>JSON.parse((await readFile(path.join(dir,n),'utf8')).replace(/^\uFEFF/,''));
 const mm=await get('menumallorca-directorio-enriquecido.json');
 const fetched=await get('cartas-recopiladas-web.json');
 const pages=new Map(fetched.paginas.map(p=>[p.url,p]));
 const official=[...rows];
 const officialNames=new Map();
 for(const r of official){const key=name(r.nombre);const group=officialNames.get(key)??[];group.push(r);officialNames.set(key,group);}
 const source=(id,tipo,url)=>({id,tipo,url,consultado_el:date});
 const empty=(id,nombre,municipio,direccion,lat=null,lng=null)=>({id,nombre,tipo:null,subgrupo:null,categoria:null,registro:{signatura:null,matricula:null,estado:null,fecha_inicio_original:null},ubicacion:{municipio,localidad:municipio,direccion,codigo_postal:zip(direccion)??null,isla:'Mallorca',pais:'ES',latitud:lat,longitud:lng},aforo_maximo:null,contacto:{telefono:null,web:null,email:null,redes_sociales:[]},google_maps:{estado:'pendiente',url_busqueda:`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(nombre+' '+direccion+' Mallorca')}`,url_ficha:null},cartas:[],productos:[],senales_no_verificadas:[],prospeccion_uco:{estado:'pendiente_carta',productos_recomendados:[],puntuacion:null,motivos:[],requiere_validacion_comercial:true},fuentes:[],datos_originales:null,conciliacion:{estado:'pendiente_con_registro_oficial',posible_duplicado:true}});
 const matches=(candidate,r)=>{
   if(name(candidate.nombre)!==name(r.nombre)||!name(r.nombre))return false;
   const a=zip(candidate.direccion),b=r.ubicacion.codigo_postal;
   if(!a||!b||a!==b)return false;
   const aw=words(candidate.direccion),bw=words(r.ubicacion.direccion);
   const street=aw.filter(x=>!/^\d+$/.test(x)&&bw.includes(x));
   const numbers=aw.filter(x=>/^\d{1,4}$/.test(x)&&bw.includes(x));
   return street.length>0&&numbers.length>0;
 };
 let matched=0;
 const mmTargets=new Map();
 for(const m of mm.establecimientos){
   const page=pages.get(m.url);
   const schema=page?.datos_estructurados.find(s=>[s['@type']].flat().includes('Restaurant'));
   const address=schema?.address?.streetAddress??m.direccion;
   const candidates=(officialNames.get(name(m.nombre))??[]).filter(r=>matches({nombre:m.nombre,direccion:address},r));
   let r;
   if(candidates.length===1){r=candidates[0];matched++;r.conciliacion={estado:'conciliado_automaticamente',metodo:'nombre_normalizado_codigo_postal_calle_y_numero',requiere_revision:true};}
   else{r=empty('menumallorca:'+m.url.split('/').filter(Boolean).at(-1),m.nombre,m.zs.at(-1),address,m.lat,m.lng);rows.push(r);}
   mmTargets.set(m.url,r);
   const sourceId='menumallorca';
   r.fuentes.push(source(sourceId,'directorio_menumallorca',m.url));
   r.directorios??={};
   r.directorios.menumallorca={url:m.url,nombre:m.nombre,cocina:m.cocina||null,zonas:m.zs,valoracion_google_republicada:m.rating?Number(m.rating):null,numero_opiniones_republicado:m.rev,precio_menu_texto:m.menu||null,fecha_consulta:date,estado_ficha:page?'consultada':'corpus_consultado',enlaces_carta_sin_validar:m.cartas_enlazadas,fuente_id:sourceId};
   r.contacto.telefono??=schema?.telephone??m.telefono;
   if(schema?.openingHours)r.horario_directorio={texto:schema.openingHours,fuente_id:sourceId,consultado_el:date};
   if(page){
    const html=await readFile(path.join(dir,'paginas',page.cache_sha256),'utf8');
    const links=[...html.matchAll(/href=["'](https?:\/\/[^"']+)["']/g)].map(x=>x[1]);
    const web=links.find(x=>!/(menumallorca|mymenu|google|gmpg|cookiedatabase|schema|fonts|wordpress|facebook|instagram|tiktok|w3\.org)/i.test(x)&&!x.includes('wp-admin'));
    r.contacto.web??=web??null;
   }
 }
 const qr=await get('qrcarta-cartas.json');
 for(const q of qr.establecimientos){
   // Food establishments may use BarOrPub rather than Restaurant in JSON-LD.
   const id=q.url.match(/\/(\d+)\//)?.[1];
   const html=await readFile(path.join(dir,'qrcarta',id+'.html'),'utf8');
   let business=q.datos_estructurados;
   if(!business){for(const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{const s=JSON.parse(m[1]);business=(s['@graph']??[s]).find(x=>x['@id']?.endsWith('#restaurant'))??business;}catch{}}}
   const address=typeof business?.address==='string'?business.address:[business?.address?.streetAddress,business?.address?.postalCode,business?.address?.addressLocality].filter(Boolean).join(', ');
   q.nombre=business?.name??q.nombre??q.url.split('/').filter(Boolean).at(-2);
   q.direccion=business?.address??q.direccion;q.telefono=business?.telephone??q.telefono;
   const candidates=rows.filter(r=>matches({nombre:q.nombre,direccion:address},r));
   const r=candidates.length===1?candidates[0]:empty('qrcarta:'+id,q.nombre,'PALMA',address);
   if(candidates.length!==1)rows.push(r);
   r.fuentes.push(source('qrcarta','carta_qrcarta',q.url));
   r.contacto.telefono??=q.telefono;r.directorios??={};r.directorios.qrcarta={url:q.url,nombre:q.nombre,fuente_id:'qrcarta'};
   r.cartas.push({id:'qrcarta-menu',tipo:'carta',idioma:'es',fuente_id:'qrcarta',url:q.url,consultado_el:date,metodo:'JSON-LD MenuItem',fecha_publicacion:null});
   r.productos.push(...q.productos.map((p,i)=>({...p,id:`qr-${id}-${i+1}`,ingredientes_explicitos:[],fuente_id:'qrcarta',carta_id:'qrcarta-menu',consultado_el:date})));
 }
 await writeFile(path.join(dir,'qrcarta-cartas.json'),JSON.stringify(qr,null,2)+'\n');
 const lp=await get('la-poblana-extraido.json');
 const r=mmTargets.get('https://menumallorca.com/restaurante/la-poblana/');
 if(r){r.fuentes.push(source('poblana_oficial','carta_web_oficial',lp.url));r.contacto.telefono=lp.telefono;r.contacto.web=lp.url;r.cartas.push({id:'poblana-web',tipo:'carta',fuente_id:'poblana_oficial',url:lp.url,consultado_el:date,idioma_original:'en',idioma_nombres_normalizados:'es',precios_publicados:false,limitaciones:['El PDF enlazado devuelve 404.']});r.productos.push(...lp.productos.map(p=>({...p,fuente_id:'poblana_oficial',carta_id:'poblana-web'})));}
 for(const r of rows){r.prioridad_geografica=priority(r);r.prioridad_tipo=r.tipo==='Restaurant'?1:r.tipo?2:3;}
 rows.sort((a,b)=>a.prioridad_geografica-b.prioridad_geografica||a.prioridad_tipo-b.prioridad_tipo||a.nombre?.localeCompare(b.nombre??'')||0);
 return {directorio_menumallorca:mm.total,registros_menumallorca_conciliados:matched,registros_adicionales_sin_conciliar:rows.length-official.length,paginas_adicionales_consultadas:fetched.paginas.length,qrcarta_fichas:qr.establecimientos.length,qrcarta_productos:qr.establecimientos.reduce((n,r)=>n+r.productos.length,0)};
}
