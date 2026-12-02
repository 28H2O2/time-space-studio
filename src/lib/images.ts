const derivativeBase = (imageKey: string) => imageKey.replace(/\.(jpg|png)$/i, '');

// Lists and the home page use thumbs. The zoom viewer uses a display-sized JPEG.
// Original scans remain at /media/{imageKey} for the archive and the publication
// check; the page does not decode them.
export const thumbPath = (imageKey: string) => `/media/thumbs/${encodeURIComponent(derivativeBase(imageKey))}.jpg`;
export const displayPath = (imageKey: string) => `/media/display/${encodeURIComponent(derivativeBase(imageKey))}.jpg`;
