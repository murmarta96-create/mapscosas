import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addressParts,recordsFromGeoJSON,folderId } from '../src/caib.mjs';
import { SerpApi,normalizePlace,StopRun } from '../src/serpapi.mjs';
import { selectPlace } from '../src/matching.mjs';
import { resolveLink,exportLinks,initialLink } from '../src/enlaces.mjs';
const geo=(ids=['R/1'])=>({type:'FeatureCollection',features:ids.map(Signatura=>({properties:{Signatura,'Denominació comercial':'Marina','Direcció':'Carrer Marina, 15. 07420 Sa Pobla, Mallorca',Municipi:'SA POBLA',Grup:'Restaurant'}}))});
const rawPlace={place_id:'ChIJ-test',data_id:'0x123:0x456',title:'Restaurant Marina',address:'Carrer Marina, 15, 07420 Sa Pobla',website:'https://example.org/',gps_coordinates:{latitude:39.77,longitude:3.02}};
const place=normalizePlace(rawPlace);
const read=async file=>JSON.parse(await readFile(file,'utf8'));
const temporary=async t=>{const dir=await mkdtemp(path.join(os.tmpdir(),'caib-places-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;};
test('la fuente conserva IDs y la búsqueda generada no se considera una ficha verificada',()=>{
 const r=recordsFromGeoJSON(geo())[0],plan=initialLink(r);assert.equal(plan.id_caib,'R/1');assert.equal(plan.url_ficha_google_maps,null);assert.equal(plan.estado,'pendiente');
 assert.ok(plan.url_busqueda_google_maps.includes('query='));assert.equal(folderId('R/1'),'R%2F1');
 assert.deepEqual(addressParts('Passeig del Mar, 16 - 18 local 6. 07181 Palmanova'), { calle:'Passeig del Mar', numero:'16-18', codigo_postal:'07181' });
 assert.deepEqual(addressParts('Polígon 2 Parcel·la 104. 07420 Sa Pobla'), { calle:'Polígon 2 Parcel·la 104', numero:null, codigo_postal:'07420' });
 assert.equal(addressParts('Carrer Marina, S/N. 07420 Sa Pobla').numero, null);
 assert.throws(()=>recordsFromGeoJSON(geo(['R/1','R/1'])),/duplicada/);assert.throws(()=>recordsFromGeoJSON(geo([''])),/Signatura/);
});
test('elige por nombre y dirección y deja las coincidencias ambiguas para revisión',()=>{
 const r=recordsFromGeoJSON(geo())[0];assert.equal(selectPlace(r,[place]).estado,'verificado');
 assert.equal(selectPlace(r,[{...place,formattedAddress:'Carrer Marina, 90, 07420 Sa Pobla'}]).estado,'requiere_revision');
 const atLocation = { ...r, coordenadas: place.location };
 assert.equal(selectPlace(atLocation,[{...place,formattedAddress:'Carrer Marina, 90 local 15, 07420 Sa Pobla'}]).estado, 'requiere_revision');
 assert.equal(selectPlace(r,[{...place,formattedAddress:'C/ Marina 15, Sa Pobla'}]).estado,'verificado');
 assert.equal(selectPlace(r,[place,{...place,id:'ChIJ-other',data_id:'0x123:0xabcd'}]).estado,'requiere_revision');
 assert.equal(selectPlace(r,[place,normalizePlace({...rawPlace,place_id:undefined})]).estado,'verificado');
 const rural = {...r, nombre:'Son Sabater', direccion:'Polígon 2 Parcel·la 104. 07420 Sa Pobla, Mallorca'};
 const ruralPlace = normalizePlace({...rawPlace, title:'Restaurante Son Sabater by Zafiro', address:'Polígono 2, parcela 104, 07420 Sa Pobla'});
 assert.equal(selectPlace(rural,[ruralPlace]).estado,'verificado');
 assert.equal(selectPlace(rural,[{...ruralPlace,formattedAddress:'Polígono 2, parcela 105, 07420 Sa Pobla'}]).estado,'requiere_revision');
 const shortTitle = normalizePlace({...rawPlace, title:'Restaurante Pizzería Plaça Vuit', address:'Plaça Major, 8, 07420 Sa Pobla'});
 assert.equal(selectPlace({...r, nombre:'Restaurant Plaça Vuit', direccion:'Major, 8. 07420 Sa Pobla'},[shortTitle]).estado,'verificado');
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
test('busca el identificador de fotos de la ficha exacta cuando falta', async t => {
 const output = await temporary(t);
 const record = recordsFromGeoJSON(geo())[0];
 const dir = path.join(output, 'restaurantes', record.carpeta);
 const api = new SerpApi({ apiKey: 'test', delayMs: 0, fetchFn: async url => {
  if (url.searchParams.has('q')) return Response.json({ local_results: [{ ...rawPlace, data_id: undefined }] });
  assert.equal(url.searchParams.get('place_id'), rawPlace.place_id);
  return Response.json({ place_results: rawPlace });
 } });
 const { link } = await resolveLink(record, dir, { api, requireDataId: true });
 assert.equal(link.data_id, rawPlace.data_id);
 assert.equal(link.url_ficha_google_maps, place.googleMapsUri);
 assert.equal(api.calls, 2);
});
test('recorre varios registros, guarda por ID, exporta cola de fichas reales y reanuda',async t=>{
 const output=await temporary(t);const records=recordsFromGeoJSON(geo(['R/1','B/2','R/3']));let count=0;
 const api={search:async()=>++count===2?[]:[place]};
 for(const record of records) await resolveLink(record,path.join(output,'restaurantes',record.carpeta),{api});
 assert.equal(count,3);
 const saved=await read(path.join(output,'restaurantes','R%2F1','google-maps.json'));assert.equal(saved.url_ficha_google_maps,place.googleMapsUri);assert.equal(saved.place_id,place.id);
 assert.equal(saved.nombre_google,undefined); // Los nombres y direcciones persistidos proceden del CAIB.
 const exported=await exportLinks(records,output);assert.equal(exported.total,3);assert.equal(exported.verificados,2);
 const indexed=await read(path.join(output,'maps-por-id.json'));
 assert.deepEqual(Object.keys(indexed),['R/1','B/2','R/3']);
 assert.equal(indexed['R/1'].enlace_maps,place.googleMapsUri);
 assert.equal(indexed['R/1'].carpeta_relativa,'restaurantes/R%2F1');
 assert.equal(indexed['R/1'].data_id,'0x123:0x456');
 assert.equal(indexed['R/1'].web,'https://example.org/');
 assert.deepEqual(indexed['R/1'].coordenadas, place.location);
 assert.equal(indexed['B/2'].enlace_maps,null);
 assert.ok(indexed['B/2'].enlace_busqueda.includes('/maps/search/'));
 const queue=await read(path.join(output,'cola-bot-cartas.json'));assert.equal(queue.restaurantes.length,2);assert.equal(queue.restaurantes[0].carpeta_relativa,'restaurantes/R%2F1');
 for (const record of records) {
  const result = await resolveLink(record, path.join(output,'restaurantes',record.carpeta), {
   api: { search: () => { throw Error('No repetir registros ya resueltos'); } },
  });
  assert.equal(result.skipped, true);
 }
});
test('un presupuesto agotado deja la ficha pendiente y una dirección nueva invalida el enlace anterior',async t=>{
 const output=await temporary(t),records=recordsFromGeoJSON(geo(['R/1','R/2']));
 const dir = path.join(output, 'restaurantes', records[0].carpeta);
 await resolveLink(records[0],dir,{api:{search:async()=>{throw new StopRun('Tope alcanzado');}}});
 assert.equal((await read(path.join(output,'restaurantes','R%2F1','google-maps.json'))).estado,'pendiente_reanudar');
 await resolveLink(records[0],dir,{api:{search:async()=>[place]}});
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
