import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { recordsFromGeoJSON,folderId } from '../src/caib.mjs';
import { SerpApi,normalizePlace,StopRun } from '../src/serpapi.mjs';
import { selectPlace } from '../src/matching.mjs';
import { resolveLinks,exportLinks,initialLink } from '../src/enlaces.mjs';
const geo=(ids=['R/1'])=>({type:'FeatureCollection',features:ids.map(Signatura=>({properties:{Signatura,'Denominació comercial':'Marina','Direcció':'Carrer Marina, 15. 07420 Sa Pobla, Mallorca',Municipi:'SA POBLA',Grup:'Restaurant'}}))});
const rawPlace={place_id:'ChIJ-test',data_id:'0x123:0x456',title:'Restaurant Marina',address:'Carrer Marina, 15, 07420 Sa Pobla'};
const place=normalizePlace(rawPlace);
const read=async file=>JSON.parse(await readFile(file,'utf8'));
const temporary=async t=>{const dir=await mkdtemp(path.join(os.tmpdir(),'caib-places-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;};
test('la fuente conserva IDs y la búsqueda generada no se considera una ficha verificada',()=>{
 const r=recordsFromGeoJSON(geo())[0],plan=initialLink(r);assert.equal(plan.id_caib,'R/1');assert.equal(plan.url_ficha_google_maps,null);assert.equal(plan.estado,'pendiente');
 assert.ok(plan.url_busqueda_google_maps.includes('query='));assert.equal(folderId('R/1'),'R%2F1');
 assert.throws(()=>recordsFromGeoJSON(geo(['R/1','R/1'])),/duplicada/);assert.throws(()=>recordsFromGeoJSON(geo([''])),/Signatura/);
});
test('elige por nombre y dirección y deja las coincidencias ambiguas para revisión',()=>{
 const r=recordsFromGeoJSON(geo())[0];assert.equal(selectPlace(r,[place]).estado,'verificado');
 assert.equal(selectPlace(r,[{...place,formattedAddress:'Carrer Marina, 90, 07420 Sa Pobla'}]).estado,'requiere_revision');
 assert.equal(selectPlace(r,[place,{...place,id:'ChIJ-other'}]).estado,'requiere_revision');
 assert.equal(selectPlace(r,[{...place,googleMapsUri:'https://google.com.evil.test/maps'}]).estado,'requiere_revision');
 assert.equal(selectPlace(r,[{...place,googleMapsUri:null}]).estado,'requiere_revision');
 assert.equal(selectPlace(r,[]).estado,'sin_resultados');
});
test('consulta SerpApi y adapta identidades a enlaces específicos de Maps',async()=>{
 let request;const api=new SerpApi({apiKey:'test-secret',delayMs:0,maxRequests:1,fetchFn:async(url,options)=>{request={url:new URL(url),options};return Response.json({local_results:[rawPlace]});}});
 const r=recordsFromGeoJSON(geo())[0];assert.deepEqual(await api.search(r),[place]);
 assert.equal(request.url.origin,'https://serpapi.com');assert.equal(request.url.searchParams.get('engine'),'google_maps');assert.equal(request.url.searchParams.get('api_key'),'test-secret');
 assert.ok(request.url.searchParams.get('q').includes(r.nombre));assert.equal(new URL(place.googleMapsUri).searchParams.get('query_place_id'),'ChIJ-test');
 assert.equal(normalizePlace({...rawPlace,place_id:undefined}).googleMapsUri,'https://www.google.com/maps?cid=1110');
 await assert.rejects(api.search(r),StopRun);
});
test('recorre varios registros, guarda por ID, exporta cola de fichas reales y reanuda',async t=>{
 const output=await temporary(t);const records=recordsFromGeoJSON(geo(['R/1','B/2','R/3']));let count=0;
 const api={search:async()=>++count===2?[]:[place]};
 const summary=await resolveLinks({records,output,api,log:()=>{}});assert.equal(summary.procesados,3);
 const saved=await read(path.join(output,'restaurantes','R%2F1','google-maps.json'));assert.equal(saved.url_ficha_google_maps,place.googleMapsUri);assert.equal(saved.place_id,place.id);
 assert.equal(saved.nombre_google,undefined); // Los nombres y direcciones persistidos proceden del CAIB.
 const exported=await exportLinks(records,output);assert.equal(exported.total,3);assert.equal(exported.verificados,2);
 const indexed=await read(path.join(output,'maps-por-id.json'));
 assert.deepEqual(Object.keys(indexed),['R/1','B/2','R/3']);
 assert.equal(indexed['R/1'].enlace_maps,place.googleMapsUri);
 assert.equal(indexed['R/1'].carpeta_relativa,'restaurantes/R%2F1');
 assert.equal(indexed['R/1'].data_id,'0x123:0x456');
 assert.equal(indexed['B/2'].enlace_maps,null);
 assert.ok(indexed['B/2'].enlace_busqueda.includes('/maps/search/'));
 const queue=await read(path.join(output,'cola-bot-cartas.json'));assert.equal(queue.restaurantes.length,2);assert.equal(queue.restaurantes[0].carpeta_relativa,'restaurantes/R%2F1');
 await resolveLinks({records,output,api:{search:()=>{throw Error('No repetir registros ya resueltos');}},log:()=>{}});assert.equal(count,3);
});
test('un presupuesto agotado detiene el lote y una dirección nueva invalida la ficha antigua',async t=>{
 const output=await temporary(t),records=recordsFromGeoJSON(geo(['R/1','R/2']));let count=0;
 const summary=await resolveLinks({records,output,api:{search:async()=>{count++;throw new StopRun('Tope alcanzado');}},log:()=>{}});assert.equal(count,1);assert.equal(summary.detenido,true);
 assert.equal((await read(path.join(output,'restaurantes','R%2F1','google-maps.json'))).estado,'pendiente_reanudar');
 await resolveLinks({records:records.slice(0,1),output,api:{search:async()=>[place]},log:()=>{}});
 const changed={...records[0],direccion:'Otra dirección, 99, 07420 Sa Pobla'};await exportLinks([changed],output);
 assert.equal((await read(path.join(output,'cola-bot-cartas.json'))).total,0);
 assert.equal((await read(path.join(output,'maps-por-id.json')))['R/1'].enlace_maps,null);
});
test('errores de clave/cuota detienen el lote; una respuesta vacía significa sin resultados',async()=>{
 const r=recordsFromGeoJSON(geo())[0];for(const status of [401,402,403,429]){
  const api=new SerpApi({apiKey:'test-secret',delayMs:0,fetchFn:async()=>new Response('',{status})});
  await assert.rejects(api.search(r),e=>e instanceof StopRun&&!e.message.includes('test-secret'));
 }
 const empty=new SerpApi({apiKey:'test',delayMs:0,fetchFn:async()=>Response.json({local_results:[]})});assert.deepEqual(await empty.search(r),[]);
});
