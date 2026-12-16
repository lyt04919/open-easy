import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';
import fs from 'node:fs';

const pkg = JSON.parse(fs.readFileSync(resolve(__dirname, 'package.json'), 'utf8'));

export default defineConfig({
  plugins: [vue()],
  base: './',
  root: resolve(__dirname, './'),
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version || '1.0.0')
  },
  server: {
    port: 5173,
    strictPort: true
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
