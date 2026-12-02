import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { displayedDimensions, imageLimits, validateDerivative, validateSourceImage } from '../scripts/content-validation.mjs';
import { derivativePublicPath, ensureDerivative, renderDerivative } from '../scripts/image-derivatives.mjs';
import { displayPath, thumbPath } from '../src/lib/images.ts';

const library = JSON.parse(readFileSync(new URL('../content/library.json', import.meta.url), 'utf8'));

test('page paths point at generated derivatives, not the archived scan', () => {
  assert.equal(thumbPath('art-van-gogh-bedroom.jpg'), '/media/thumbs/art-van-gogh-bedroom.jpg');
  assert.equal(displayPath('contemporary-openmoji-map.png'), '/media/display/contemporary-openmoji-map.jpg');
  assert.equal(thumbPath('art-van-gogh-bedroom.jpg'), derivativePublicPath('art-van-gogh-bedroom.jpg', 'thumb'));
  assert.equal(displayPath('art-van-gogh-bedroom.jpg'), derivativePublicPath('art-van-gogh-bedroom.jpg', 'display'));
  const studio = readFileSync(new URL('../src/studio.tsx', import.meta.url), 'utf8');
  const viewer = readFileSync(new URL('../src/image-viewer.tsx', import.meta.url), 'utf8');
  assert.match(studio, /thumbPath\(a\.imageKey\)/g);
  assert.equal(studio.match(/thumbPath\(a\.imageKey\)/g).length, 3);
  assert.doesNotMatch(studio, /\/media\/\$\{/);
  assert.match(viewer, /displayPath\(artwork\.imageKey\)/);
  assert.doesNotMatch(viewer, /src=\{`\/media\/\$\{/);
});

test('recorded dimensions must match the oriented file, within a hard pixel cap', () => {
  const artwork = { imageKey: 'sample.jpg', width: 200, height: 100 };
  assert.doesNotThrow(() => validateSourceImage(artwork, { width: 200, height: 100 }));
  assert.deepEqual(displayedDimensions({ width: 100, height: 200, orientation: 6 }), { width: 200, height: 100 });
  assert.doesNotThrow(() => validateSourceImage(artwork, { width: 100, height: 200, orientation: 6 }));
  assert.throws(() => validateSourceImage(artwork, { width: 100, height: 200 }), /do not match/);
  assert.throws(() => validateSourceImage({ ...artwork, width: 16_001, height: 10 }, { width: 16_001, height: 10 }), /edge exceeds/);
  assert.throws(() => validateSourceImage({ ...artwork, width: 15_000, height: 15_000 }, { width: 15_000, height: 15_000 }), /pixels/);
  assert.throws(() => validateDerivative('thumb', { width: imageLimits.thumbMaxEdge + 1, height: 10 }, 200), /long edge/);
  assert.throws(() => validateDerivative('display', { width: 10, height: 10 }, imageLimits.displayMaxBytes + 1), /limit is/);
});

test('the archived bedroom scan is legal as a source and far above a display size', async () => {
  const artwork = library.artworks.find(item => item.imageKey === 'art-van-gogh-bedroom.jpg');
  const metadata = await sharp('public/media/art-van-gogh-bedroom.jpg', { limitInputPixels: imageLimits.sourceMaxPixels }).metadata();
  assert.doesNotThrow(() => validateSourceImage(artwork, metadata));
  assert.ok(artwork.width * artwork.height > 100_000_000);
  assert.ok(artwork.width > imageLimits.displayMaxEdge && artwork.height > imageLimits.displayMaxEdge);
});

test('derivatives fit the long-edge and byte caps and do not enlarge a small image', async () => {
  const source = await sharp({ create: { width: 3200, height: 1800, channels: 3, background: '#814533' } }).jpeg().toBuffer();
  const thumb = await renderDerivative(source, 'thumb');
  const display = await renderDerivative(source, 'display');
  const thumbMeta = await sharp(thumb).metadata();
  const displayMeta = await sharp(display).metadata();
  assert.equal(Math.max(thumbMeta.width, thumbMeta.height), imageLimits.thumbMaxEdge);
  assert.equal(Math.max(displayMeta.width, displayMeta.height), imageLimits.displayMaxEdge);
  assert.ok(thumb.length < display.length);
  assert.equal(thumbMeta.format, 'jpeg');
  const small = await sharp({ create: { width: 40, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const flattened = await renderDerivative(small, 'thumb');
  const flatMeta = await sharp(flattened).metadata();
  assert.equal(flatMeta.width, 40);
  assert.equal(flatMeta.height, 20);
  assert.equal(flatMeta.hasAlpha, false);
});

test('a warm cache does not rewrite an unchanged derivative', async () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-derivatives-'));
  try {
    const source = join(root, 'sample.jpg');
    writeFileSync(source, await sharp({ create: { width: 1400, height: 700, channels: 3, background: '#336699' } }).jpeg().toBuffer());
    const dest = join(root, 'out.jpg');
    await ensureDerivative(source, dest, 'thumb');
    const first = statSync(dest).mtimeMs;
    await new Promise(resolve => setTimeout(resolve, 20));
    await ensureDerivative(source, dest, 'thumb');
    assert.equal(statSync(dest).mtimeMs, first);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
