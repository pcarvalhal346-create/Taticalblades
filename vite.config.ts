/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// Base relativa: o build funciona em qualquer alojamento estático (GitHub Pages incluído).
export default defineConfig(({ mode }) => ({
  base: './',
  build: {
    target: 'es2022',
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output:
        mode === 'single'
          ? { codeSplitting: false }
          : { manualChunks: (id: string) => (id.includes('node_modules/three/') ? 'three' : undefined) },
    },
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
}));
