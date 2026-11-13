import path from 'node:path';
import { stat,writeFile,rename } from 'node:fs/promises';
import { readJSON,atomicJSON,downloadPhoto,imageKey } from './files.mjs';
import { findMenuCategory } from './caib.mjs';
import { StopRun } from './serpapi.mjs';

// Solo se invoca desde CLI con --run --descargar-cartas. Importar este módulo no hace red.
export async function collectMenuPhotos({records,output,api,maxPages=100,signal,retryFinal=false,download=downloadPhoto,log=console.log}){
 const summary={procesados:0,fotos_descargadas:0,detenido:false,estados:{}};
 for(const record of records){
  if(signal?.aborted){summary.detenido=true;break;}
  const dir=path.join(output,'restaurantes',record.carpeta);
  const link=await readJSON(path.join(dir,'google-maps.json'),null);
  if(link?.estado!=='verificado'||!link.data_id)continue;
  const file=path.join(dir,'manifest-cartas.json');
  const m=await readJSON(file,{id_caib:record.id_caib,data_id:link.data_id,proveedor:'serpapi',fotos:[]});
  if(m.id_caib!==record.id_caib||m.data_id!==link.data_id)throw new Error(`La ficha cambió: revisar las fotos de ${record.id_caib} antes de continuar.`);
  let completeFiles=true;for(const p of m.fotos)if(p.estado==='descargada'){try{await stat(path.join(dir,path.basename(p.archivo)));}catch{completeFiles=false;}}
  if(!retryFinal&&completeFiles&&['completo','sin_seccion_carta'].includes(m.estado))continue;
  try{
   m.estado='procesando';await atomicJSON(file,m);
   const discovery=await api.photos(link.data_id);
   if(!Array.isArray(discovery.categories))throw new Error('SerpApi no devolvió categorías; se requiere revisión o reintento.');
   m.categorias=discovery.categories.map(c=>({id:c.id,title:c.title}));
   const category=findMenuCategory(discovery.categories);
   if(!category)m.estado='sin_seccion_carta';
   else{
    m.categoria=category;let token;let exhausted=false;let failures=0;const seen=new Set();m.paginas=0;
    for(let page=0;page<maxPages;page++){
     signal?.throwIfAborted();const result=await api.photos(link.data_id,category.id,token);
     if(!Array.isArray(result.photos))throw new Error('Respuesta sin photos; no se considera carta completa.');
     m.paginas++;
     // Las fotos generales de discovery no se descargan: solo las de category.id.
     for(const photo of result.photos){
      signal?.throwIfAborted();if(typeof photo.image!=='string'){failures++;continue;}
      const id=imageKey(photo.image);let p=m.fotos.find(p=>p.id===id);
      if(p?.estado==='descargada'){try{await stat(path.join(dir,path.basename(p.archivo)));continue;}catch{}}
      if(!p){p={id,url_origen:photo.image,autor:photo.user?{nombre:photo.user.name??null,url:photo.user.link??null}:null};m.fotos.push(p);}
      try{
       const image=await download(photo.image,{signal});const filename=`carta-${id}.${image.extension}`;
       await writeFile(path.join(dir,filename+'.part'),image.bytes);await rename(path.join(dir,filename+'.part'),path.join(dir,filename));
       Object.assign(p,{archivo:filename,estado:'descargada',sha256:image.sha256,fecha:new Date().toISOString()});delete p.error;summary.fotos_descargadas++;
      }catch(e){signal?.throwIfAborted();p.estado='error';p.error=e.message;failures++;}
      await atomicJSON(file,m);
     }
     const next=result.serpapi_pagination?.next_page_token;
     if(!next){exhausted=true;break;}
     if(seen.has(next))throw new Error('Cursor repetido: paginación detenida.');seen.add(next);token=next;
    }
    m.estado=exhausted&&!failures?'completo':'parcial';m.motivo_parcial=!exhausted?'limite_paginas':failures?'fallo_descarga':null;
   }
   delete m.error;
  }catch(e){m.estado=signal?.aborted?'interrumpido':e instanceof StopRun?'pendiente_reanudar':'error';m.error=signal?.aborted?'Interrumpido por el usuario':e.message;if(signal?.aborted||e instanceof StopRun)summary.detenido=true;}
  m.actualizado_el=new Date().toISOString();await atomicJSON(file,m);summary.procesados++;summary.estados[m.estado]=(summary.estados[m.estado]??0)+1;log(`${record.id_caib}: carta ${m.estado}`);
  if(summary.detenido)break;
 }
 summary.llamadas_serpapi=api.calls??0;await atomicJSON(path.join(output,'resumen-cartas.json'),summary);return summary;
}
