import { join } from 'node:path';
import { imageLimits, validateSourceImage } from './content-validation.mjs';

export async function validateImageFiles(artworks, directory) {
  if (!artworks.length) return;
  const { default: sharp } = await import('sharp');
  for (const artwork of artworks) {
    let metadata;
    try {
      metadata = await sharp(join(directory, artwork.imageKey), { limitInputPixels: imageLimits.sourceMaxPixels, animated: false }).metadata();
    } catch (error) {
      throw new Error(`Unreadable image: ${artwork.imageKey} (${error.message})`);
    }
    validateSourceImage(artwork, metadata);
  }
}
