import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Stamps dist/sw.js with a unique build ID on every production build.
 */
function injectSwBuildVersion() {
  return {
    name: 'inject-sw-build-version',
    closeBundle() {
      const swDistPath = path.resolve(process.cwd(), 'dist', 'sw.js');
      if (fs.existsSync(swDistPath)) {
        const version = `v${Date.now().toString(36)}`;
        const content = fs.readFileSync(swDistPath, 'utf8').replaceAll('__VB_BUILD_VERSION__', version);
        fs.writeFileSync(swDistPath, content, 'utf8');
      }
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    injectSwBuildVersion()
  ],
  resolve: {
    dedupe: ['react', 'react-dom', 'react-is']
  },
  // Prevent Vite from trying to bundle React Native modules
  optimizeDeps: { exclude: ['react-native'] },
  base: './'
});
