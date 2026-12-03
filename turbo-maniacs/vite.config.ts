/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// Relative base: deployable to any static host / GitHub Pages sub-path.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: false,
    // rapier3d-compat inlines its WASM (~4.3 MB, 1.7 MB gzipped)
    chunkSizeWarningLimit: 4500,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three/')) return 'three';
          if (id.includes('node_modules/@dimforge/')) return 'rapier';
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
