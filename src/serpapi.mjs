import { setTimeout as sleep } from 'node:timers/promises';
import { StopRun } from './matching.mjs';
export { StopRun } from './matching.mjs';
export function normalizePlace(p){
 let url=null,origin=null;
 if(typeof p.place_id==='string'&&p.place_id){
  const u=new URL('https://www.google.com/maps/search/');u.searchParams.set('api','1');u.searchParams.set('query',p.title||p.place_id);u.searchParams.set('query_place_id',p.place_id);url=u.href;origin='place_id';
 }else{
  let cid=typeof p.data_cid==='string'&&/^\d+$/.test(p.data_cid)?p.data_cid:null;
  if(!cid&&/^0x[\da-f]+:0x[\da-f]+$/i.test(p.data_id??''))cid=BigInt(p.data_id.split(':')[1]).toString();
  if(cid){url=`https://www.google.com/maps?cid=${cid}`;origin='cid';}
 }
 return {id:p.place_id||p.data_id||p.data_cid||null,place_id:p.place_id??null,data_id:p.data_id??null,data_cid:p.data_cid??null,
  displayName:{text:p.title??''},formattedAddress:p.address??'',location:p.gps_coordinates??null,googleMapsUri:url,url_origen:origin};
}
export class SerpApi {
 calls=0;
 constructor({apiKey,maxRequests=100,delayMs=1000,signal,fetchFn=fetch}){
  if(!apiKey)throw new Error('Falta SERPAPI_API_KEY. Configura la clave de SerpApi en .env.');
  Object.assign(this,{apiKey,maxRequests,delayMs,signal,fetchFn});
 }
 async request(params){
  for(let attempt=0;attempt<3;attempt++){
   this.signal?.throwIfAborted();if(this.calls>=this.maxRequests)throw new StopRun('Límite de peticiones SerpApi alcanzado; avance guardado.');
   this.calls++;await sleep(this.delayMs,undefined,{signal:this.signal});
   const url=new URL('https://serpapi.com/search.json');
   for(const [k,v]of Object.entries({...params,api_key:this.apiKey,output:'json'}))if(v!=null)url.searchParams.set(k,String(v));
   let r;
   try{r=await this.fetchFn(url,{signal:AbortSignal.any([AbortSignal.timeout(60000),...(this.signal?[this.signal]:[])])});}
   catch{this.signal?.throwIfAborted();if(attempt===2)throw new Error('Error de conexión con SerpApi tras tres intentos.');await sleep(1000*2**attempt,undefined,{signal:this.signal});continue;}
   if([401,402,403,429].includes(r.status))throw new StopRun(`SerpApi HTTP ${r.status}: revisar clave, saldo o cuota.`);
   if(r.status>=500&&attempt<2){await sleep(1000*2**attempt,undefined,{signal:this.signal});continue;}
   if(!r.ok)throw new Error(`SerpApi HTTP ${r.status}`);
   const data=await r.json();
   if(data.error){
    if(params.engine==='google_maps'&&/hasn.t returned any results|no results found/i.test(data.error))return {local_results:[]};
    throw new StopRun('SerpApi ha devuelto un error. Revisa el panel del proveedor; no se guardan parámetros secretos.');
   }
   if(data.search_metadata?.status&&data.search_metadata.status!=='Success')throw new Error('Respuesta de SerpApi todavía incompleta.');
   return data;
  }
 }
 async search(record){
  const data=await this.request({engine:'google_maps',type:'search',q:[record.nombre,record.direccion,record.municipio,'Mallorca España'].join(' '),hl:'es',gl:'es',...(record.coordenadas?{ll:`@${record.coordenadas.latitude},${record.coordenadas.longitude},15z`}:{})});
  if(!Array.isArray(data.local_results)&&!data.place_results)throw new Error('Respuesta de búsqueda sin local_results ni place_results.');
  return [...(data.local_results??[]),...(data.place_results?[data.place_results]:[])].map(normalizePlace);
 }
 photos(dataId,categoryId,token){
  if(!dataId)throw new Error('Falta data_id para consultar las fotos de este establecimiento.');
  return this.request({engine:'google_maps_photos',data_id:dataId,category_id:categoryId,next_page_token:token,hl:'es'});
 }
}
