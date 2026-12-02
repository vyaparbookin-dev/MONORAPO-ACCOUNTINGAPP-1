import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Stamps dist/sw.js with a unique build ID on every production build so
 * browser Service Workers immediately purge stale caches on refresh.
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

export default defineConfig({
  plugins: [react(), injectSwBuildVersion()],
  resolve: {
    dedupe: ['react', 'react-dom', 'react-is']
  },
  server: {
    port: 5173,
    host: '0.0.0.0'
  },
  optimizeDeps: {
    exclude: ['react-native']
  }
});
