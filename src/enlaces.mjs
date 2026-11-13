import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { atomicJSON, readJSON } from './files.mjs';
import { selectPlace, StopRun, isMapsURL } from './matching.mjs';

export function initialLink(record){
 const q=[record.nombre,record.direccion,record.municipio,'Mallorca España'].filter(Boolean).join(' ');
 return {version:2,id_caib:record.id_caib,carpeta:record.carpeta,nombre_caib:record.nombre,direccion_caib:record.direccion,municipio_caib:record.municipio,
  consulta:q,url_busqueda_google_maps:`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`,
  proveedor:'serpapi',place_id:null,data_id:null,url_ficha_google_maps:null,estado:'pendiente',candidatos:[],actualizado_el:null};
}
export async function resolveLinks({records,output,api,signal,retryFinal=false,log=console.log}){
 const restaurantDir=path.join(output,'restaurantes');await mkdir(restaurantDir,{recursive:true});
 const summary={proveedor:'serpapi',seleccionados:records.length,procesados:0,omitidos:0,estados:{},detenido:false,llamadas_serpapi:0};
 for(const record of records){
  if(signal?.aborted){summary.detenido=true;break;}
  const dir=path.join(restaurantDir,record.carpeta);await mkdir(dir,{recursive:true});
  const file=path.join(dir,'google-maps.json');const previous=await readJSON(file,null);
  if(previous&&(previous.id_caib!==record.id_caib||previous.version!==2))throw new Error(`Archivo de enlaces incompatible: ${record.id_caib}`);
  let item=previous??initialLink(record);
  const sameQuery=item.consulta===initialLink(record).consulta&&item.proveedor==='serpapi';
  if(!retryFinal&&sameQuery&&['verificado','requiere_revision','sin_resultados','datos_insuficientes'].includes(item.estado)){
   summary.omitidos++;summary.estados[item.estado]=(summary.estados[item.estado]??0)+1;continue;
  }
  if(!sameQuery)item=initialLink(record);
  await atomicJSON(path.join(dir,'caib.json'),record);
  try{
   if(!record.nombre.trim()||!record.direccion.trim())item.estado='datos_insuficientes';
   else{
    const decision=selectPlace(record,await api.search(record));
    item.estado=decision.estado;item.candidatos=decision.candidatos;
    item.place_id=decision.elegido?.place_id??null;item.data_id=decision.elegido?.data_id??null;
    item.url_origen=decision.elegido?.url_origen??null;item.url_ficha_google_maps=decision.elegido?.googleMapsUri??null;
   }
   delete item.error;
  }catch(error){
   item.estado=signal?.aborted?'interrumpido':error instanceof StopRun?'pendiente_reanudar':'error';
   item.error=signal?.aborted?'Interrumpido por el usuario':error.message;
   if(signal?.aborted||error instanceof StopRun)summary.detenido=true;
  }
  item.actualizado_el=new Date().toISOString();await atomicJSON(file,item);
  summary.procesados++;summary.estados[item.estado]=(summary.estados[item.estado]??0)+1;summary.llamadas_serpapi=api.calls??0;
  log(`${record.id_caib}: ${item.estado}`);await atomicJSON(path.join(output,'resumen-enlaces.json'),summary);
  if(summary.detenido)break;
 }
 summary.llamadas_serpapi=api.calls??0;summary.finalizado_el=new Date().toISOString();
 await atomicJSON(path.join(output,'resumen-enlaces.json'),summary);return summary;
}

export async function exportLinks(allRecords,output){
 const rows=[];
 for(const record of allRecords){
  const saved=await readJSON(path.join(output,'restaurantes',record.carpeta,'google-maps.json'),null);
  const same=saved?.version===2&&saved.proveedor==='serpapi'&&saved.id_caib===record.id_caib&&saved.consulta===initialLink(record).consulta;
  rows.push(same?saved:initialLink(record));
 }
 await atomicJSON(path.join(output,'enlaces-google-maps.json'),{fuente:'CAIB',generado_el:new Date().toISOString(),total:rows.length,registros:rows});
 const byId=Object.fromEntries(rows.map(r=>[r.id_caib,{
  nombre:r.nombre_caib,direccion:r.direccion_caib,municipio:r.municipio_caib,
  enlace_maps:r.estado==='verificado'&&(r.place_id||r.data_id)&&isMapsURL(r.url_ficha_google_maps)?r.url_ficha_google_maps:null,
  place_id:r.estado==='verificado'?r.place_id:null,
  data_id:r.estado==='verificado'?r.data_id:null,
  estado:r.estado,carpeta_relativa:`restaurantes/${r.carpeta}`,
  enlace_busqueda:r.url_busqueda_google_maps
 }]));
 await atomicJSON(path.join(output,'maps-por-id.json'),byId);
 const ready=rows.filter(r=>r.estado==='verificado'&&r.data_id&&isMapsURL(r.url_ficha_google_maps));
 await atomicJSON(path.join(output,'cola-bot-cartas.json'),{proveedor:'serpapi',generado_el:new Date().toISOString(),total:ready.length,restaurantes:ready.map(r=>({id_caib:r.id_caib,carpeta_relativa:`restaurantes/${r.carpeta}`,place_id:r.place_id,data_id:r.data_id,url:r.url_ficha_google_maps,estado_descarga:'pendiente'}))});
 return {total:rows.length,verificados:ready.length};
}
