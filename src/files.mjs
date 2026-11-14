import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnvFile } from 'node:process';

export function loadProjectEnv() {
  try {
    loadEnvFile(path.join(import.meta.dirname, '../.env'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function readJSON(file) {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function atomicWrite(file, contents) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export function atomicJSON(file, value) {
  return atomicWrite(file, JSON.stringify(value, null, 2) + '\n');
}

export async function fileExists(file) {
  try {
    return (await stat(file)).isFile();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function imageKey(url) {
  return sha256(url.replace(/=w\d+.*$/, '')).slice(0, 24);
}

const imageHosts = /(?:^|\.)(?:googleusercontent\.com|ggpht\.com)$/;
async function photoResponse(url, signal) {
  let current = URL.parse(url);
  for (let redirects = 0; redirects < 5; redirects++) {
    if (current?.protocol !== 'https:' || current.username || current.password || current.port ||
        !imageHosts.test(current.hostname)) {
      throw new Error('URL de imagen fuera de los servidores de fotos de Google.');
    }
    const response = await fetch(current, { redirect: 'manual', signal });
    if (response.ok && response.body && response.headers.get('content-type')?.startsWith('image/')) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
      throw new Error(response.ok ? 'La respuesta no es una imagen.' : `Descarga de imagen HTTP ${response.status}`);
    }
    current = URL.parse(location, current);
  }
  throw new Error('Demasiadas redirecciones en la imagen.');
}

export async function downloadPhoto(url, { signal } = {}) {
  const timeout = AbortSignal.timeout(60_000);
  const response = await photoResponse(url, signal ? AbortSignal.any([signal, timeout]) : timeout);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 25 * 1024 * 1024) throw new Error('Imagen superior al límite de 25 MiB.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const { default: sharp } = await import('sharp');
  const { format, compression } = await sharp(bytes).metadata();
  const extension = format === 'jpeg' ? 'jpg' : format === 'heif' && compression === 'av1' ? 'avif' : format;
  if (!['jpg', 'png', 'gif', 'webp', 'avif'].includes(extension)) throw new Error('Formato de foto incompatible.');
  return { bytes, extension, sha256: sha256(bytes) };
}
