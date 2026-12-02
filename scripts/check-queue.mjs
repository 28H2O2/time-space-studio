import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPublication } from './publication.mjs';
import { validateImageFiles } from './validate-image-files.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const { queue } = readPublication(root);
await validateImageFiles(queue.issues.flatMap(issue => issue.artworks), join(root, 'content/queue-media'));
console.log(`Queue OK: ${queue.issues.length} approved issues, ${queue.issues.reduce((n, issue) => n + issue.artworks.length, 0)} new artworks waiting.`);
