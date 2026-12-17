/**
 * Shared Vite config for the three frontends (Node-side only).
 *  - HTTPS dev server bound to 0.0.0.0 so phones on the same Wi-Fi can open https://<LAN-IP>:<port>
 *  - /api and /socket.io proxied to the API → one origin, no mixed content, no CORS in dev
 *  - optional PWA (service worker + manifest)
 */
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

export function makeConfig({ port, pwa }) {
  return defineConfig(async ({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '');
    const api = env.VITE_DEV_API_PROXY || 'http://localhost:4000';
    const plugins = [react(), basicSsl({ name: 'rsa-dev' })];
    if (pwa) {
      const { VitePWA } = await import('vite-plugin-pwa');
      plugins.push(
        VitePWA({
          registerType: 'autoUpdate',
          includeAssets: ['logo.png', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
          manifest: {
            name: pwa.name,
            short_name: pwa.short,
            description: pwa.description,
            theme_color: pwa.theme || '#1363DF',
            background_color: '#F3F5F9',
            display: 'standalone',
            orientation: 'portrait',
            start_url: '/',
            scope: '/',
            icons: [
              { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
              { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
              { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            ],
          },
          workbox: {
            // A new deploy takes over open apps right away (the apps reload on controllerchange).
            skipWaiting: true,
            clientsClaim: true,
            cleanupOutdatedCaches: true,
            navigateFallback: '/index.html',
            navigateFallbackDenylist: [/^\/api/, /^\/socket\.io/],
            globPatterns: ['**/*.{js,css,html,png,jpg,svg,woff2}'],
            maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
            runtimeCaching: [
              { urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/, handler: 'CacheFirst', options: { cacheName: 'fonts', expiration: { maxEntries: 20, maxAgeSeconds: 31536000 } } },
              { urlPattern: /^https:\/\/tile\.openstreetmap\.org\/.*/, handler: 'StaleWhileRevalidate', options: { cacheName: 'map-tiles', expiration: { maxEntries: 400, maxAgeSeconds: 604800 } } },
            ],
          },
          devOptions: { enabled: env.VITE_PWA_DEV === 'true' },
        }),
      );
    }
    return {
      plugins,
      server: {
        host: true,
        port,
        strictPort: true,
        allowedHosts: ['.trycloudflare.com', '.ngrok-free.app', '.ngrok.app', '.loca.lt'],
        proxy: {
          '/api': { target: api, changeOrigin: true },
          '/socket.io': { target: api, ws: true, changeOrigin: true },
        },
      },
      preview: { host: true, port, strictPort: true },
      build: { sourcemap: false, chunkSizeWarningLimit: 1200 },
    };
  });
}
