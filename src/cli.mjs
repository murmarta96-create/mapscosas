import { mkdir, writeFile, rename, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CAIB_URL, recordsFromGeoJSON, normalize } from './caib.mjs';
import { readJSON, atomicJSON } from './files.mjs';
import { SerpApi } from './serpapi.mjs';
import { collectMenuPhotos } from './cartas.mjs';
import { initialLink, resolveLinks, exportLinks } from './enlaces.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {values}=parseArgs({options:{run:{type:'boolean'},help:{type:'boolean'},input:{type:'string'},output:{type:'string'},'actualizar-caib':{type:'boolean'},municipio:{type:'string'},'solo-restaurantes':{type:'boolean'},id:{type:'string'},limite:{type:'string'},'max-api-requests':{type:'string',default:'100'},'delay-ms':{type:'string',default:'1000'},'reintentar-finales':{type:'boolean'},'descargar-cartas':{type:'boolean'},'max-pages':{type:'string',default:'100'}}});
if(values.help){console.log(`CAIB → Google Maps → fotos de Carta, mediante SerpApi.
node bot.mjs                                      Prepara JSON locales; no consulta la API ni descarga fotos.
node bot.mjs --actualizar-caib                     Actualiza solo el registro público del CAIB.
node --env-file=.env bot.mjs --run                 Busca fichas con SerpApi; no consulta cartas.
node --env-file=.env bot.mjs --run --descargar-cartas  Activa explícitamente la descarga de Carta.
Opciones: --input ruta --output ruta --id "R/123" --municipio "PALMA"
--solo-restaurantes --limite 5 --max-api-requests 100 --delay-ms 1000 --max-pages 100 --reintentar-finales
Ctrl+C conserva el avance. Reanuda con el mismo comando. Nada se descarga sin opciones explícitas.`);process.exit(0);}
const integer=(key,min)=>{const n=Number(values[key]);if(!Number.isSafeInteger(n)||n<min)throw new Error(`--${key} debe ser un entero >= ${min}`);return n;};
const maxRequests=integer('max-api-requests',1),delayMs=integer('delay-ms',0),limit=values.limite?integer('limite',1):null;
const maxPages=integer('max-pages',1);
if(values['descargar-cartas']&&!values.run)throw new Error('--descargar-cartas requiere --run.');
const input=values.input?path.resolve(values.input):path.join(root,'entrada','caib.geojson');
const output=values.output?path.resolve(values.output):path.join(root,'cartas');
if(values.run&&!process.env.SERPAPI_API_KEY)throw new Error('Falta SERPAPI_API_KEY. Configura la clave de SerpApi en .env.');
if(values['actualizar-caib']){
 if(values.input)throw new Error('Omite --input al utilizar --actualizar-caib.');
 const response=await fetch(CAIB_URL,{signal:AbortSignal.timeout(90000)});if(!response.ok)throw new Error(`CAIB HTTP ${response.status}`);
 const text=await response.text();recordsFromGeoJSON(JSON.parse(text.replace(/^\uFEFF/,'')));
 await mkdir(path.dirname(input),{recursive:true});await writeFile(input+'.tmp',text,'utf8');await rename(input+'.tmp',input);
 await atomicJSON(path.join(root,'entrada','fuente.json'),{url:CAIB_URL,descargado_el:new Date().toISOString()});
}
let source;try{source=await readJSON(input);}catch(e){if(e.code==='ENOENT')throw new Error('Descarga primero CAIB con --actualizar-caib o utiliza --input.');throw e;}
const all=recordsFromGeoJSON(source);let selected=all;
if(values.municipio)selected=selected.filter(r=>normalize(r.municipio)===normalize(values.municipio));
if(values.id)selected=selected.filter(r=>r.id_caib===values.id);
if(values['solo-restaurantes'])selected=selected.filter(r=>r.tipo==='Restaurant');if(limit)selected=selected.slice(0,limit);
if(!selected.length)throw new Error('Ningún registro coincide con los filtros.');
await mkdir(output,{recursive:true});const lockPath=path.join(output,'.enlaces.lock');let lock;
try{lock=await open(lockPath,'wx');}catch(e){if(e.code==='EEXIST')throw new Error('Existe .enlaces.lock: comprueba que no haya otra ejecución antes de retirarlo.');throw e;}
try{
 await lock.writeFile(JSON.stringify({pid:process.pid,inicio:new Date().toISOString()}));
 await atomicJSON(path.join(output,'plan-enlaces.json'),{total_fuente:all.length,seleccionados:selected.length,registros:selected.map(initialLink)});
 if(values.run){
  const controller=new AbortController();const stop=()=>controller.abort();process.once('SIGINT',stop);process.once('SIGTERM',stop);
  try{
   const api=new SerpApi({apiKey:process.env.SERPAPI_API_KEY,maxRequests,delayMs,signal:controller.signal});
   const summary=await resolveLinks({records:selected,output,api,signal:controller.signal,retryFinal:!!values['reintentar-finales']});
   if(values['descargar-cartas']&&!summary.detenido){
    const photos=await collectMenuPhotos({records:selected,output,api,signal:controller.signal,maxPages,retryFinal:!!values['reintentar-finales']});
    console.log(JSON.stringify(photos,null,2));if(photos.detenido)process.exitCode=2;
   }
   if(summary.detenido)process.exitCode=2;console.log(JSON.stringify(summary,null,2));
  }finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
 }else console.log(`Plan preparado: ${selected.length} de ${all.length} registros. Sin llamadas a SerpApi y sin descargar cartas.`);
 const exported=await exportLinks(all,output);console.log(`JSON completo: ${exported.total} registros; cola del bot: ${exported.verificados} fichas verificadas.`);
}finally{await lock.close();await unlink(lockPath);}
