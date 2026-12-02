import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync, cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { imageLimits, validateDerivative } from './content-validation.mjs';

process.env.VIPS_DISC_THRESHOLD ||= '100m';

// Bump when the encoder changes but the numeric limits stay the same, so a warm cache rebuilds.
export const derivativeProfile = 'v1';
const MAT = '#eeede7';

let sharpPromise;
function loadSharp() {
  sharpPromise ??= import('sharp').then(({ default: sharp }) => {
    sharp.concurrency(1);
    sharp.cache(false);
    return sharp;
  });
  return sharpPromise;
}

export function derivativeBase(imageKey) {
  assert(/^[a-z0-9][a-z0-9-]+\.(jpg|png)$/.test(imageKey), `Invalid image key: ${imageKey}`);
  return imageKey.replace(/\.(jpg|png)$/, '');
}

export function derivativePublicPath(imageKey, kind) {
  assert(kind === 'thumb' || kind === 'display');
  return `/media/${kind === 'thumb' ? 'thumbs' : 'display'}/${derivativeBase(imageKey)}.jpg`;
}

function sourceStamp(sourcePath) {
  const stat = statSync(sourcePath);
  return [derivativeProfile, stat.size, Math.round(stat.mtimeMs), JSON.stringify(imageLimits)].join(':');
}

export async function renderDerivative(input, kind) {
  const sharp = await loadSharp();
  const edge = imageLimits[kind === 'thumb' ? 'thumbMaxEdge' : 'displayMaxEdge'];
  const maxBytes = imageLimits[kind === 'thumb' ? 'thumbMaxBytes' : 'displayMaxBytes'];
  const qualities = kind === 'thumb' ? [75, 68, 60, 50] : [80, 74, 66, 58, 50];
  const pipeline = sharp(input, { limitInputPixels: imageLimits.sourceMaxPixels, sequentialRead: true, animated: false })
    .rotate()
    .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: MAT });
  let last = 0;
  for (const quality of qualities) {
    const bytes = await pipeline.clone().jpeg({ quality, mozjpeg: true, progressive: kind === 'display' }).toBuffer();
    last = bytes.length;
    if (bytes.length > maxBytes) continue;
    const metadata = await sharp(bytes).metadata();
    validateDerivative(kind, metadata, bytes.length);
    return bytes;
  }
  throw new Error(`${kind} derivative is ${last} bytes, above ${maxBytes}`);
}

let tail = Promise.resolve();
const pending = new Map();
function enqueue(task) {
  const run = tail.then(task, task);
  tail = run.then(() => undefined, () => undefined);
  return run;
}

async function writeDerivative(sourcePath, destPath, kind) {
  const stamp = sourceStamp(sourcePath);
  const stampPath = `${destPath}.stamp`;
  if (existsSync(destPath) && existsSync(stampPath) && readFileSync(stampPath, 'utf8') === stamp) return destPath;
  mkdirSync(dirname(destPath), { recursive: true });
  const bytes = await renderDerivative(sourcePath, kind);
  const tmp = `${destPath}.${process.pid}.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, destPath);
  writeFileSync(stampPath, stamp);
  return destPath;
}

export function ensureDerivative(sourcePath, destPath, kind) {
  const current = pending.get(destPath);
  if (current) return current;
  const job = enqueue(() => writeDerivative(sourcePath, destPath, kind));
  pending.set(destPath, job);
  job.finally(() => { if (pending.get(destPath) === job) pending.delete(destPath); });
  return job;
}

function cachePath(root, kind, imageKey) {
  return join(root, '.image-cache', kind === 'thumb' ? 'thumbs' : 'display', `${derivativeBase(imageKey)}.jpg`);
}

export async function generateLibraryDerivatives(root) {
  const library = JSON.parse(readFileSync(join(root, 'content/library.json'), 'utf8'));
  const bases = new Set();
  let thumbBytes = 0;
  let displayBytes = 0;
  const heavy = [];
  for (const [index, artwork] of library.artworks.entries()) {
    const base = derivativeBase(artwork.imageKey);
    assert(!bases.has(base), `Derivative name collision: ${artwork.imageKey}`);
    bases.add(base);
    const source = join(root, 'public/media', artwork.imageKey);
    const thumb = await ensureDerivative(source, cachePath(root, 'thumb', artwork.imageKey), 'thumb');
    const display = await ensureDerivative(source, cachePath(root, 'display', artwork.imageKey), 'display');
    const thumbSize = statSync(thumb).size;
    const displaySize = statSync(display).size;
    thumbBytes += thumbSize;
    displayBytes += displaySize;
    const sourceBytes = statSync(source).size;
    if (sourceBytes >= 10_000_000) heavy.push({ key: artwork.imageKey, sourceBytes, thumbSize, displaySize });
    if ((index + 1) % 30 === 0 || index + 1 === library.artworks.length) console.log(`Image derivatives ${index + 1}/${library.artworks.length}`);
  }
  console.log(`Image derivatives ready: thumbs ${(thumbBytes / 1024 / 1024).toFixed(1)} MB, display ${(displayBytes / 1024 / 1024).toFixed(1)} MB`);
  for (const item of heavy) console.log(`  ${item.key}: source ${(item.sourceBytes / 1024 / 1024).toFixed(2)} MB → thumb ${(item.thumbSize / 1024).toFixed(0)} KB, display ${(item.displaySize / 1024).toFixed(0)} KB`);
  return library.artworks.length;
}

export function publishDerivatives(root, outDir, expected) {
  let copied = 0;
  for (const folder of ['thumbs', 'display']) {
    const from = join(root, '.image-cache', folder);
    const to = join(outDir, 'media', folder);
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) {
      if (!name.endsWith('.jpg')) continue;
      cpSync(join(from, name), join(to, name));
      copied += 1;
    }
  }
  assert.equal(copied, expected * 2, 'Build is missing a thumbnail or display image');
}

export function serveDerivative(root, req, res, next) {
  let url = '';
  try { url = decodeURIComponent((req.url || '').split('?')[0]); } catch { return next(); }
  const match = url.match(/^\/media\/(thumbs|display)\/([a-z0-9][a-z0-9-]+)\.jpg$/);
  if (!match) return next();
  const kind = match[1] === 'thumbs' ? 'thumb' : 'display';
  const source = ['jpg', 'png'].map(ext => join(root, 'public/media', `${match[2]}.${ext}`)).find(path => existsSync(path));
  if (!source) return next();
  const dest = join(root, '.image-cache', match[1], `${match[2]}.jpg`);
  ensureDerivative(source, dest, kind).then(file => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-cache');
    createReadStream(file).pipe(res);
  }).catch(next);
}
