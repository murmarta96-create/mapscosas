import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';
const root=fileURLToPath(new URL('../',import.meta.url));
test('bot sin opciones de ejecución prepara IDs sin red ni clave',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'caib-cli-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const input=path.join(dir,'source.json'),output=path.join(dir,'output');
 await writeFile(input,JSON.stringify({type:'FeatureCollection',features:[{properties:{Signatura:'R/1','Denominació comercial':'Ejemplo',Direcció:'Carrer Test 1',Municipi:'PALMA'}}]}));
 const result=spawnSync(process.execPath,['bot.mjs','--input',input,'--output',output],{cwd:root,encoding:'utf8',env:{...process.env,SERPAPI_API_KEY:''}});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Sin llamadas a SerpApi/);
 const ids=JSON.parse(await readFile(path.join(output,'maps-por-id.json'),'utf8'));assert.equal(ids['R/1'].enlace_maps,null);assert.equal(ids['R/1'].estado,'pendiente');
 assert.ok(!(await readdir(output)).includes('restaurantes'));assert.ok(!(await readdir(output)).includes('resumen-cartas.json'));
});
test('descargar cartas exige --run y ejecutar exige clave SerpApi',()=>{
 const invalid=spawnSync(process.execPath,['bot.mjs','--descargar-cartas'],{cwd:root,encoding:'utf8'});assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/requiere --run/);
 const missing=spawnSync(process.execPath,['bot.mjs','--run'],{cwd:root,encoding:'utf8',env:{...process.env,SERPAPI_API_KEY:''}});assert.notEqual(missing.status,0);assert.match(missing.stderr,/Falta SERPAPI_API_KEY/);
});
