import { generateLibraryDerivatives, publishDerivatives, serveDerivative } from './image-derivatives.mjs';

export function imageDerivativePlugin() {
  let command = 'build';
  let root = '';
  let outDir = '';
  let count = 0;
  return {
    name: 'image-derivatives',
    configResolved(config) {
      command = config.command;
      root = config.root;
      outDir = config.build.outDir;
    },
    async buildStart() {
      if (command !== 'build') return;
      count = await generateLibraryDerivatives(root);
    },
    closeBundle() {
      if (command !== 'build' || !count) return;
      publishDerivatives(root, outDir, count);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => serveDerivative(root, req, res, next));
    },
  };
}
