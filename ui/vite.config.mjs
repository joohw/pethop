import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: directory,
  base: './',
  plugins: [svelte()],
  build: {
    outDir: path.resolve(directory, '../ui-dist'),
    emptyOutDir: true
  },
  server: {
    host: '127.0.0.1',
    port: 31874,
    strictPort: true
  }
});
