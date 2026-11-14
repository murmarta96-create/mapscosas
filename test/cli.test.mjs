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
 const local = { 'Denominació comercial': 'Cafè Ejemplo', Direcció: 'Carrer Test 1', Municipi: 'PALMA' };
 await writeFile(input,JSON.stringify({type:'FeatureCollection',features:['R/1','R/10'].map(Signatura=>({properties:{...local,Signatura}}))}));
 const result=spawnSync(process.execPath,['bot.mjs','--input',input,'--output',output],{cwd:root,encoding:'utf8',env:{...process.env,SERPAPI_API_KEY:''}});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Sin llamadas a SerpApi/);
 const ids=JSON.parse(await readFile(path.join(output,'maps-por-id.json'),'utf8'));assert.equal(ids['R/1'].enlace_maps,null);assert.equal(ids['R/1'].estado,'pendiente');
 assert.equal(ids['R/1'].calle, 'Carrer Test');
 assert.equal(ids['R/1'].numero, '1');
 const catalog = JSON.parse(await readFile(path.join(output, 'catalogo-mallorca.json'), 'utf8'));
 assert.equal(catalog.total, 2);
 assert.equal(catalog.establecimientos[0].carta_o_menu, null);
 const csv = await readFile(path.join(output, 'catalogo-mallorca.csv'), 'utf8');
 assert.ok(csv.startsWith('\uFEFF"Nombre";"Carta o menú";"Google Maps";'));
 assert.match(csv, /"Cafè Ejemplo";"";"";"pendiente";"R\/1"/u);
 const search = (...terms) => spawnSync(process.execPath, ['src/buscar.mjs', '--output', output, ...terms], { cwd: root, encoding: 'utf8' });
 const exact = search('r/1');
 assert.equal(exact.status, 0, exact.stderr);
 assert.deepEqual(JSON.parse(exact.stdout).map(item => item.id_caib), ['R/1']);
 const text = search('cafe', 'palma');
 assert.equal(text.status, 0, text.stderr);
 assert.equal(JSON.parse(text.stdout).length, 2);
 assert.ok(!(await readdir(output)).includes('restaurantes'));assert.ok(!(await readdir(output)).includes('resumen-cartas.json'));
});
test('descargar cartas exige --run y ejecutar exige clave SerpApi',()=>{
 const invalid=spawnSync(process.execPath,['bot.mjs','--descargar-cartas'],{cwd:root,encoding:'utf8'});assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/requiere --run/);
 const missing=spawnSync(process.execPath,['bot.mjs','--run'],{cwd:root,encoding:'utf8',env:{...process.env,SERPAPI_API_KEY:''}});assert.notEqual(missing.status,0);assert.match(missing.stderr,/Falta SERPAPI_API_KEY/);
});

test('agrupa licencias del mismo titular y portal sin fusionar titulares distintos', async t => {
 const dir = await mkdtemp(path.join(os.tmpdir(), 'caib-catalogo-'));
 t.after(() => rm(dir, { recursive: true, force: true }));
 const input = path.join(dir, 'source.json');
 const output = path.join(dir, 'output');
 const base = { 'Denominació comercial': 'Cafè Ejemplo', Direcció: 'Carrer Test, 1', Municipi: 'PALMA', Estat: 'Alta' };
 const features = [
  ['B/1', 'Bar', 'Titular A'], ['R/1', 'Restaurant', 'Titular A'], ['B/2', 'Bar', 'Titular B'],
 ].map(([Signatura, Grup, owner]) => ({ properties: { ...base, Signatura, Grup, 'Explotador/s': owner } }));
 await writeFile(input, JSON.stringify({ type: 'FeatureCollection', features }));
 const result = spawnSync(process.execPath, ['bot.mjs', '--input', input, '--output', output], { cwd: root, encoding: 'utf8' });
 assert.equal(result.status, 0, result.stderr);
 const catalog = JSON.parse(await readFile(path.join(output, 'catalogo-mallorca.json'), 'utf8'));
 const plan = JSON.parse(await readFile(path.join(output, 'plan-enlaces.json'), 'utf8'));
 assert.deepEqual(catalog.establecimientos.map(row => row.registro), ['B/2', 'R/1']);
 assert.deepEqual(catalog.establecimientos[1].registros_restauracion, ['B/1']);
 assert.equal(catalog.establecimientos[1].fichas_restauracion[0].tipo, 'Bar');
 assert.deepEqual(new Set(plan.registros.map(row => row.id_caib)), new Set(['R/1', 'B/2']));
});
