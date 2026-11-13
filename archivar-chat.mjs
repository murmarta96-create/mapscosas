import {readFile,writeFile,mkdir,readdir,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
// Exportación local explícita del material de este chat. No hace peticiones de red.
const repo=path.dirname(fileURLToPath(import.meta.url));
const source=process.argv[2]?path.resolve(process.argv[2]):path.dirname(repo);
const scriptNames=['cruzar-catalogo-uco.mjs','enriquecer-directorios.mjs','preparar-enriquecimiento.mjs','recopilar-cartas.mjs','recopilar-qrcarta.mjs','restaurantes-mallorca.mjs'];
const secretField=/^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|token|client[_-]?secret|secret|password|passwd|authorization|cookie|set-cookie|csrf[_-]?token|nonce|_wpnonce)$/i;
let redactions=0;const exported=[];
function cleanText(text){
 return text
  .replace(/AIza[0-9A-Za-z_-]{35}|github_pat_[A-Za-z0-9_]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/g,()=>{redactions++;return '[REDACTED]';})
  .replace(/([?&](?:api_key|apikey|access_token|refresh_token|id_token|token|key|nonce|_wpnonce)=)[^&\s"'<>]+/gi,(_,key)=>{redactions++;return key+'REDACTED';});
}
function cleanJSON(value){
 if(typeof value==='string')return cleanText(value);
 if(Array.isArray(value))return value.map(cleanJSON);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,v])=>{if(secretField.test(key)&&v){redactions++;return [key,'[REDACTED]'];}return [key,cleanJSON(v)];}));
 return value;
}
function cleanHTML(html){
 // Conservar datos JSON-LD; retirar scripts ejecutables y valores de sesión de los snapshots.
 const result=html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi,(_,attrs,body)=>{
  if(!/type\s*=\s*["']application\/ld\+json["']/i.test(attrs))return '<!-- script omitted in repository archive -->';
  try{return '<script type="application/ld+json">'+JSON.stringify(cleanJSON(JSON.parse(body)))+'</script>';}catch{return '<!-- invalid structured script omitted -->';}
 }).replace(/\s(?:nonce|data-nonce|data-token|data-api-key)\s*=\s*(?:"[^"]*"|'[^']*')/gi,'')
 .replace(/<input\b(?=[^>]*(?:name|id)=["'][^"']*(?:token|nonce|password|secret|api_key)[^"']*["'])[^>]*>/gi,'<!-- credential field omitted -->');
 return cleanText(result);
}
async function copyFile(from,to){
 const relative=path.relative(repo,to).replaceAll('\\','/');
 if(relative.startsWith('../')||path.isAbsolute(relative))throw Error('Destino fuera del repositorio');
 const bytes=await readFile(from);let output=bytes;
 if(/\.(json|geojson)$/i.test(from))output=Buffer.from(JSON.stringify(cleanJSON(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')))), 'utf8');
 else if(/\.jsonl$/i.test(from))output=Buffer.from(bytes.toString('utf8').trim().split('\n').map(line=>JSON.stringify(cleanJSON(JSON.parse(line)))).join('\n')+'\n');
 else if(/\.html$/i.test(from))output=Buffer.from(cleanHTML(bytes.toString('utf8')));
 else if(/\.(txt|mjs)$/i.test(from))output=Buffer.from(cleanText(bytes.toString('utf8')));
 await mkdir(path.dirname(to),{recursive:true});await writeFile(to,output);exported.push({archivo:relative,bytes:output.length});
}
async function copyDirectory(from,to){
 for(const entry of await readdir(from,{withFileTypes:true})){
  if(entry.isSymbolicLink())throw Error('No se exportan enlaces simbólicos');
  if(entry.name==='.git'||entry.name==='.env'||entry.name.startsWith('.env.')||entry.name.endsWith('.log')||entry.name.endsWith('.lock'))continue;
  const a=path.join(from,entry.name),b=path.join(to,entry.name);if(entry.isDirectory())await copyDirectory(a,b);else await copyFile(a,b);
 }
}
if(path.resolve(source)===path.resolve(repo))throw Error('La fuente debe ser la carpeta de trabajo que contiene el material anterior, no este repositorio.');
for(const filename of scriptNames)await copyFile(path.join(source,'scripts',filename),path.join(repo,'scripts',filename));
await copyDirectory(path.join(source,'data/restaurantes-mallorca'),path.join(repo,'data/restaurantes-mallorca'));
await mkdir(path.join(repo,'docs'),{recursive:true});
await writeFile(path.join(repo,'docs/archivo-chat-inventario.json'),JSON.stringify({generado_el:new Date().toISOString(),alcance:'Material previo del chat; sin configuración ni credenciales; no se han realizado nuevas extracciones.',snapshots_html:'Scripts ejecutables y campos de sesión retirados; JSON-LD y HTML de consulta conservados.',redacciones:redactions,archivos:exported},null,2)+'\n');
console.log(JSON.stringify({archivos:exported.length,redacciones:redactions,megabytes:Math.round(exported.reduce((n,f)=>n+f.bytes,0)/1048576)}));
