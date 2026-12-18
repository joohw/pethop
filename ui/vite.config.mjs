import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => ({
  root: directory,
  plugins: [react(), tailwindcss()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: path.resolve(directory, '../ui-dist'),
    // The initial watch build overlaps Electron loading the existing bundle.
    emptyOutDir: mode !== 'development',
    cssCodeSplit: false,
    lib: {
      entry: path.resolve(directory, 'src/hud-panels.ts'),
      name: 'PetHudPanels',
      formats: ['iife'],
      fileName: () => 'hud-panels.js'
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true
      }
    }
  }
}));
