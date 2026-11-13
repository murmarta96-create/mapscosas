import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,unlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {atomicJSON} from '../src/files.mjs';
import {collectMenuPhotos} from '../src/cartas.mjs';
import {SerpApi,StopRun} from '../src/serpapi.mjs';
const records=[{id_caib:'R/1',carpeta:'R%2F1'}];
const photo=n=>({image:`https://lh3.googleusercontent.com/p/example-${n}=w1000`});
const mockDownload=async()=>({bytes:Buffer.from([137,80,78,71,13,10,26,10]),extension:'png',sha256:'mock'});
async function setup(t){const output=await mkdtemp(path.join(os.tmpdir(),'caib-cartas-test-'));t.after(()=>rm(output,{recursive:true,force:true}));await atomicJSON(path.join(output,'restaurantes/R%2F1/google-maps.json'),{estado:'verificado',data_id:'0x123:0x456'});return output;}
const load=async output=>JSON.parse(await readFile(path.join(output,'restaurantes/R%2F1/manifest-cartas.json'),'utf8'));
test('descarga solo Carta y recorre cursores; reanuda y repara fotos borradas',async t=>{
 const output=await setup(t);const calls=[];const api={photos:async(_,cat,token)=>{
  calls.push({cat,token});if(!cat)return {categories:[{title:'Menú',id:'menu-real'}],photos:[photo('GENERAL')]};
  assert.equal(cat,'menu-real');return token?{photos:[photo(2)]}:{photos:[photo(1)],serpapi_pagination:{next_page_token:'second'}};
 }};
 const result=await collectMenuPhotos({records,output,api,download:async url=>{assert.ok(!url.includes('GENERAL'));return mockDownload();},log:()=>{}});
 assert.equal(result.fotos_descargadas,2);assert.equal((await load(output)).estado,'completo');assert.equal(calls[2].token,'second');
 await collectMenuPhotos({records,output,api:{photos:()=>{throw Error('No repetir API');}},download:mockDownload,log:()=>{}});
 const m=await load(output);await unlink(path.join(output,'restaurantes/R%2F1',m.fotos[0].archivo));
 const repair=await collectMenuPhotos({records,output,api,download:mockDownload,log:()=>{}});assert.equal(repair.fotos_descargadas,1);
});
test('sin categoría no descarga generales; categoría ausente en respuesta es un error reintentable',async t=>{
 const output=await setup(t);
 await collectMenuPhotos({records,output,api:{photos:async()=>({categories:[{title:'All',id:'all'}],photos:[photo(1)]})},download:()=>{throw Error('No debe descargar');},log:()=>{}});
 assert.equal((await load(output)).estado,'sin_seccion_carta');
 await collectMenuPhotos({records,output,retryFinal:true,api:{photos:async()=>({photos:[]})},log:()=>{}});assert.equal((await load(output)).estado,'error');
});
test('tope de páginas y descarga fallida quedan parciales; cuota detiene el lote',async t=>{
 const output=await setup(t);const api={photos:async(_,cat)=>cat?{photos:[photo(1)],serpapi_pagination:{next_page_token:'next'}}:{categories:[{title:'Carta',id:'menu'}]}};
 await collectMenuPhotos({records,output,api,maxPages:1,download:async()=>{throw Error('HTTP 503');},log:()=>{}});assert.equal((await load(output)).estado,'parcial');
 const result=await collectMenuPhotos({records,output,api:{photos:async()=>{throw new StopRun('Cuota');}},log:()=>{}});assert.equal(result.detenido,true);assert.equal((await load(output)).estado,'pendiente_reanudar');
});
test('SerpApi transmite categoría y cursor; los errores nunca exponen la clave',async()=>{
 let request;const api=new SerpApi({apiKey:'secret',delayMs:0,fetchFn:async u=>{request=new URL(u);return Response.json({photos:[]});}});
 await api.photos('0x123:0x456','actual-menu','cursor');assert.equal(request.searchParams.get('category_id'),'actual-menu');assert.equal(request.searchParams.get('next_page_token'),'cursor');
 const bad=new SerpApi({apiKey:'secret',delayMs:0,fetchFn:async()=>Response.json({error:'api_key=secret bad account'})});
 await assert.rejects(bad.photos('x'),e=>e instanceof StopRun&&!e.message.includes('api_key=secret'));
});
