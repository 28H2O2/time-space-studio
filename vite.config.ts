import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { imageDerivativePlugin } from './scripts/image-derivative-plugin.mjs';
export default defineConfig({ plugins: [react(), imageDerivativePlugin()] });
