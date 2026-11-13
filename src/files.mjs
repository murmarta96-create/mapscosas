import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
export async function readJSON(file, fallback) {
  try { return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,'')); }
  catch (e) { if(e.code === 'ENOENT' && arguments.length>1) return fallback; throw e; }
}
export async function atomicJSON(file,value) {
  await mkdir(path.dirname(file),{recursive:true});
  await writeFile(file+'.tmp',JSON.stringify(value,null,2)+'\n','utf8');
  await rename(file+'.tmp',file);
}
export function imageKey(url) { return createHash('sha256').update(url.replace(/=w\d+.*$/,'')).digest('hex').slice(0,24); }
export function imageExtension(bytes) {
  if(bytes.subarray(0,3).equals(Buffer.from([255,216,255]))) return 'jpg';
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if(/^GIF8[79]a/.test(bytes.subarray(0,6).toString())) return 'gif';
  if(bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP') return 'webp';
  if(bytes.subarray(4,12).toString()==='ftypavif') return 'avif';
  throw new Error('La descarga no contiene una imagen compatible.');
}
export function validatePhotoURL(value) {
  const u=new URL(value);
  if(u.protocol!=='https:' || u.username || u.password || u.port || !['googleusercontent.com','ggpht.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h))) throw new Error('URL de imagen fuera de los servidores esperados de Google.');
  return u;
}
export async function downloadPhoto(url, {signal, fetchFn=fetch, maxBytes=25*1024*1024}={}) {
  let current=validatePhotoURL(url);
  for(let i=0;i<5;i++) {
    const response=await fetchFn(current,{redirect:'manual',signal:AbortSignal.any([AbortSignal.timeout(60000),...(signal?[signal]:[])])});
    if([301,302,303,307,308].includes(response.status)) {current=validatePhotoURL(new URL(response.headers.get('location'),current).href);continue;}
    if(!response.ok)throw new Error(`Descarga de imagen HTTP ${response.status}`);
    if(!response.headers.get('content-type')?.startsWith('image/'))throw new Error('La respuesta no es una imagen.');
    const chunks=[];let size=0;
    for await(const chunk of response.body){size+=chunk.length;if(size>maxBytes){await response.body.cancel?.().catch(()=>{});throw new Error('Imagen superior al límite de 25 MiB.');}chunks.push(chunk);}
    const bytes=Buffer.concat(chunks);return {bytes,extension:imageExtension(bytes),sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  throw new Error('Demasiadas redirecciones en la imagen.');
}
