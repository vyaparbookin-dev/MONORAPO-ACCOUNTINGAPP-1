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
      const distDir = path.resolve(process.cwd(), 'dist');
      const swDistPath = path.join(distDir, 'sw.js');
      if (fs.existsSync(swDistPath)) {
        const version = `v${Date.now().toString(36)}`;
        const assetsDir = path.join(distDir, 'assets');
        let assetUrls = [];
        if (fs.existsSync(assetsDir)) {
          assetUrls = fs
            .readdirSync(assetsDir)
            .filter((f) => /\.(js|css|woff2?|png|svg)$/i.test(f))
            .map((f) => `/assets/${f}`);
        }
        const content = fs
          .readFileSync(swDistPath, 'utf8')
          .replaceAll('__VB_BUILD_VERSION__', version)
          .replace('/*__VB_PRECACHE_LIST__*/[]', JSON.stringify(assetUrls));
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
