import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/restaurantes-mallorca');
await mkdir(path.join(dir,'qrcarta'),{recursive:true});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function get(url){const r=await fetch(url,{signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error(`HTTP ${r.status}`);const s=await r.text();await pause(750);return s;}
const listing=await get('https://www.qrcarta.com/restaurant/palma-de-mallorca');
await writeFile(path.join(dir,'qrcarta/directorio.html'),listing);
const urls=[...new Set([...listing.matchAll(/href=["']([^"']*\/restaurant\/[^/"']+\/[^/"']+\/\d+\/[^"']*)["']/g)].map(m=>new URL(m[1],'https://www.qrcarta.com').href))];
const rows=[], errors=[];
for(const url of urls){try{
 const id=url.match(/\/(\d+)\//)?.[1];
 let html;try{html=await readFile(path.join(dir,`qrcarta/${id}.html`),'utf8');}catch{html=await get(url);}const schemas=[];
 for(const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{schemas.push(JSON.parse(m[1]));}catch{}}
 let restaurant=null;const products=[];
 const walk=(x,section=null)=>{if(!x||typeof x!=='object')return;if([x['@type']].flat().includes('Restaurant'))restaurant=x;if(x['@type']==='MenuSection')section=x.name;if(x['@type']==='MenuItem')products.push({nombre:x.name,descripcion:x.description??null,seccion:section,precio:x.offers?.price!=null?Number(String(x.offers.price).replace(',','.')):null,moneda:x.offers?.priceCurrency??null});Object.values(x).forEach(v=>Array.isArray(v)?v.forEach(t=>walk(t,section)):typeof v==='object'&&walk(v,section));};
 schemas.forEach(x=>walk(x));
 await writeFile(path.join(dir,`qrcarta/${id}.html`),html);
 rows.push({url,consultado_el:'2026-11-10',nombre:restaurant?.name??null,direccion:restaurant?.address??null,telefono:restaurant?.telephone??null,datos_estructurados:restaurant,productos:[...new Map(products.map(x=>[JSON.stringify(x),x])).values()]});
 console.log(`${restaurant?.name}: ${products.length} productos`);
}catch(e){errors.push({url,error:e.message});}}
await writeFile(path.join(dir,'qrcarta-cartas.json'),JSON.stringify({fuente:'https://www.qrcarta.com/restaurant/palma-de-mallorca',fecha_consulta:'2026-11-10',establecimientos:rows,errores:errors},null,2)+'\n');
console.log(JSON.stringify({fichas:rows.length,productos:rows.reduce((n,r)=>n+r.productos.length,0),errores:errors.length}));
