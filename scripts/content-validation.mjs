import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const isTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
export const isDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && isTimestamp(value) && new Date(value).toISOString().slice(0, 10) === value;
export const text = value => typeof value === 'string' && value.trim().length > 0;
export const url = value => { try { return new URL(value).protocol === 'https:'; } catch { return false; } };
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Source files stay in git as the archive. Pages never decode them: lists use a
// thumbnail and the zoom viewer uses a display image, both generated at build time.
// The caps sit just above the largest scan already in the library (about 14500px / 140MP).
export const imageLimits = {
  sourceMaxBytes: 20_000_000,
  sourceMaxEdge: 16_000,
  sourceMaxPixels: 150_000_000,
  thumbMaxEdge: 1280,
  displayMaxEdge: 2400,
  thumbMaxBytes: 400_000,
  displayMaxBytes: 1_600_000,
};

export function displayedDimensions(metadata) {
  assert(Number.isInteger(metadata?.width) && metadata.width > 0 && Number.isInteger(metadata?.height) && metadata.height > 0, 'Unreadable image dimensions');
  const swap = metadata.orientation >= 5 && metadata.orientation <= 8;
  return swap ? { width: metadata.height, height: metadata.width } : { width: metadata.width, height: metadata.height };
}

export function validateSourceImage(artwork, metadata) {
  const { width, height } = displayedDimensions(metadata);
  assert(width === artwork.width && height === artwork.height, `Recorded dimensions do not match the file: ${artwork.imageKey} (${width}×${height})`);
  assert(Math.max(width, height) <= imageLimits.sourceMaxEdge, `Image edge exceeds ${imageLimits.sourceMaxEdge}px: ${artwork.imageKey}`);
  assert(width * height <= imageLimits.sourceMaxPixels, `Image exceeds ${imageLimits.sourceMaxPixels} pixels: ${artwork.imageKey}`);
}

export function validateDerivative(kind, metadata, byteLength) {
  assert(kind === 'thumb' || kind === 'display', `Unknown derivative: ${kind}`);
  const { width, height } = displayedDimensions(metadata);
  const edge = imageLimits[kind === 'thumb' ? 'thumbMaxEdge' : 'displayMaxEdge'];
  const maxBytes = imageLimits[kind === 'thumb' ? 'thumbMaxBytes' : 'displayMaxBytes'];
  assert(Math.max(width, height) <= edge, `${kind} is larger than ${edge}px on the long edge`);
  assert(width * height <= edge * edge, `${kind} has too many pixels`);
  assert(byteLength > 100 && byteLength <= maxBytes, `${kind} is ${byteLength} bytes; limit is ${maxBytes}`);
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function validateLocations(locations, id) {
  if (locations === undefined) return;
  assert(object(locations), `Invalid locations: ${id}`);
  const places = [];
  if (locations.collection !== undefined) {
    assert(object(locations.collection), `Invalid collection location: ${id}`);
    assert(locations.collection.isImpression === undefined || typeof locations.collection.isImpression === 'boolean', `Invalid impression flag: ${id}`);
    places.push(locations.collection);
  }
  if (locations.depicted !== undefined) {
    assert(Array.isArray(locations.depicted) && locations.depicted.length > 0, `Invalid depicted locations: ${id}`);
    assert(new Set(locations.depicted.map(p => p?.id)).size === locations.depicted.length, `Duplicate depicted location: ${id}`);
    places.push(...locations.depicted);
  }
  assert(places.length > 0, `Empty locations: ${id}`);
  for (const place of places) {
    assert(object(place) && typeof place.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(place.id) && text(place.name), `Invalid location name or id: ${id}`);
    for (const key of ['region', 'note', 'mapQuery']) assert(place[key] === undefined || text(place[key]), `Empty location ${key}: ${id}`);
    assert(url(place.sourceUrl), `Invalid location source: ${id}`);
    assert(isDay(place.checkedAt), `Invalid location check date: ${id}`);
    assert(['source', 'catalogue-record'].includes(place.verification), `Invalid location verification: ${id}`);
  }
}

// Keep published legacy records readable, but require an auditable explanation
// when a future selection deliberately has no location at all.
export function validateLocationOmission(artwork) {
  const omission = artwork.locationOmission;
  if (omission === undefined) return;
  assert(artwork.locations === undefined, `Location omission conflicts with locations: ${artwork.id}`);
  assert(object(omission) && isDay(omission.checkedAt) && text(omission.reason), `Invalid location omission: ${artwork.id}`);
  assert(Array.isArray(omission.sourceUrls) && omission.sourceUrls.length > 0 && omission.sourceUrls.every(url), `Invalid location omission sources: ${artwork.id}`);
}

function validateLocationTranslations(locations, overlay, id) {
  if (overlay === undefined) return;
  assert(object(overlay) && locations, `Invalid English locations: ${id}`);
  assert(Object.keys(overlay).every(k => ['collection', 'depicted'].includes(k)), `Unknown English location field: ${id}`);
  const checkText = entry => {
    assert(object(entry) && Object.keys(entry).every(k => ['name', 'region', 'note'].includes(k)), `English locations may only translate text: ${id}`);
    for (const value of Object.values(entry)) assert(text(value), `Empty English location text: ${id}`);
  };
  if (overlay.collection !== undefined) {
    assert(locations.collection, `English collection without base location: ${id}`);
    checkText(overlay.collection);
  }
  if (overlay.depicted !== undefined) {
    assert(object(overlay.depicted), `Invalid English depicted locations: ${id}`);
    for (const [placeId, entry] of Object.entries(overlay.depicted)) {
      assert(locations.depicted?.some(p => p.id === placeId), `Unknown English depicted location: ${id}/${placeId}`);
      checkText(entry);
    }
  }
}

export function validateArtworks(artworks, readImage) {
  assert(Array.isArray(artworks) && artworks.length > 0);
  const ids = new Set(), images = new Set(), hashes = new Set();
  for (const a of artworks) {
    assert(/^[a-z0-9][a-z0-9-]+$/.test(a.id) && !a.id.startsWith('personal-'), `Invalid id: ${a.id}`);
    assert(!ids.has(a.id), `Duplicate artwork: ${a.id}`); ids.add(a.id);
    assert(['time-space', 'graphic', 'art'].includes(a.category), `Invalid category: ${a.id}`);
    for (const key of ['title', 'titleOriginal', 'creator', 'year', 'observation', 'evidence']) assert(text(a[key]), `Missing ${key}: ${a.id}`);
    assert(url(a.sourceUrl), `Invalid source: ${a.id}`);
    validateLocations(a.locations, a.id);
    validateLocationOmission(a);
    for (const key of ['methods', 'topics']) assert(Array.isArray(a[key]) && a[key].length && a[key].every(text), `Missing ${key}: ${a.id}`);
    for (const key of ['structure', 'borrow', 'application']) assert(text(a.analysis?.[key]), `Missing analysis: ${a.id}`);
    for (const key of ['label', 'credit', 'usage']) assert(text(a.rights?.[key]), `Missing rights: ${a.id}`);
    assert(url(a.rights.url), `Invalid rights URL: ${a.id}`);
    assert(isTimestamp(a.addedAt) && isTimestamp(a.writing?.generatedAt), `Invalid date: ${a.id}`);
    assert(/^[a-f0-9]{64}$/.test(a.writing.inputHash), `Missing input hash: ${a.id}`);
    if (a.writing.author) {
      assert(text(a.writing.author), `Invalid writing author: ${a.id}`);
      assert(Array.isArray(a.writing.referenceSources) && a.writing.referenceSources.length && a.writing.referenceSources.every(url));
    } else assert(['gemini-4-argon', 'factory/gemini-4-argon'].includes(a.writing.model));
    assert(Number.isInteger(a.width) && a.width > 0 && Number.isInteger(a.height) && a.height > 0);
    assert(/^[a-z0-9][a-z0-9-]+\.(jpg|png)$/.test(a.imageKey) && !a.imageKey.startsWith('personal-'));
    assert(!images.has(a.imageKey), `Duplicate image name: ${a.imageKey}`); images.add(a.imageKey);
    const bytes = readImage(a);
    assert(bytes.length > 100 && bytes.length < imageLimits.sourceMaxBytes, `Invalid image size: ${a.imageKey}`);
    assert(a.imageKey.endsWith('.png') ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' : bytes[0] === 255 && bytes[1] === 216, `Invalid image bytes: ${a.imageKey}`);
    const hash = sha256(bytes);
    assert(!hashes.has(hash), `Duplicate image: ${a.imageKey}`); hashes.add(hash);
  }
  return { ids, images };
}

const textList = value => Array.isArray(value) && value.length > 0 && value.every(text);
const textFields = (entry, keys, label) => { for (const key of keys) assert(entry[key] === undefined || text(entry[key]), `Empty English ${key}: ${label}`); };

// English entries are a sidecar keyed by artwork id. A work without one falls back
// to its Chinese text, so a missing entry is reported rather than rejected: the
// daily publisher adds works that are translated afterwards.
export function validateTranslations(artworks, overlay, references, referenceOverlay) {
  assert(overlay?.version === 1 && overlay.artworks && typeof overlay.artworks === 'object', 'Invalid English library');
  const ids = new Set(artworks.map(a => a.id));
  for (const [id, entry] of Object.entries(overlay.artworks)) {
    assert(ids.has(id), `English entry for unknown artwork: ${id}`);
    textFields(entry, ['title', 'creator', 'year', 'evidence'], id);
    for (const key of ['methods', 'topics']) assert(entry[key] === undefined || textList(entry[key]), `Empty English ${key}: ${id}`);
    textFields(entry.analysis ?? {}, ['structure', 'borrow', 'application'], id);
    textFields(entry.rights ?? {}, ['label', 'credit', 'usage'], id);
    validateLocationTranslations(artworks.find(a => a.id === id).locations, entry.locations, id);
    // Method filters work on the translated terms, so partial arrays would mix languages.
    for (const key of ['methods', 'topics']) assert(entry[key] === undefined || entry[key].length === artworks.find(a => a.id === id)[key].length, `English ${key} must match the original count: ${id}`);
  }
  const referenceIds = new Set(references.map(r => r.id));
  for (const id of Object.keys(referenceOverlay)) assert(referenceIds.has(id), `English entry for unknown reference: ${id}`);
  for (const r of references) {
    const entry = referenceOverlay[r.id];
    assert(entry, `Missing English reference: ${r.id}`);
    for (const key of ['title', 'summary', 'borrow', 'question', 'relation', 'medium']) assert(text(entry[key]), `Missing English ${key}: ${r.id}`);
    assert(textList(entry.methods) && entry.methods.length === r.methods.length, `English methods must match the original count: ${r.id}`);
  }
  return { untranslated: artworks.map(a => a.id).filter(id => !overlay.artworks[id]) };
}

export function validateLibrary(data, readImage) {
  const { ids, images } = validateArtworks(data.artworks, readImage);
  assert(Array.isArray(data.batches) && data.batches.length);
  const batches = new Set(), queueIds = new Set();
  for (const b of data.batches) {
    assert(text(b.id) && !batches.has(b.id), `Duplicate issue: ${b.id}`); batches.add(b.id);
    assert(isDay(b.date) && isTimestamp(b.createdAt) && b.status === 'published');
    assert(Number.isInteger(b.count) && b.count >= b.featuredIds.length && b.count <= ids.size);
    assert(b.featuredIds.length === 3 && new Set(b.featuredIds).size === 3 && b.featuredIds.every(id => ids.has(id)), `Invalid issue: ${b.id}`);
    if (b.queueId !== undefined) {
      assert(/^queue-[a-z0-9-]+$/.test(b.queueId) && !queueIds.has(b.queueId), `Repeated queue item: ${b.queueId}`);
      queueIds.add(b.queueId);
    }
  }
  assert(isTimestamp(data.latestSuccess) && data.latestSuccess === data.batches[0].createdAt, 'latestSuccess must match the latest issue');
  for (let i = 1; i < data.batches.length; i++) assert(Date.parse(data.batches[i - 1].createdAt) >= Date.parse(data.batches[i].createdAt), 'Issues must be newest first');
  return { ids, images, batches };
}
