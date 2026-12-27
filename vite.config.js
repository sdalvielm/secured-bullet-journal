import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { compression } from 'vite-plugin-compression2';
import { VitePWA } from 'vite-plugin-pwa';
import { mockApiPlugin } from './dev/mock-api.js';
import pkg from './package.json' with { type: 'json' };

// Must match public/.htaccess. Applied in `vite preview` so e2e tests catch CSP violations.
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const securityHeaders = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    svelte(),
    mockApiPlugin({ dataDir: fileURLToPath(new URL('./dev-data', import.meta.url)) }),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false, // registered from src/main.js (no inline script → strict CSP)
      manifest: {
        name: 'Secure Todo',
        short_name: 'Todo',
        description: 'End-to-end encrypted todo list & calendar that works offline.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#0f172a',
        theme_color: '#4f46e5',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        globIgnores: ['**/*.br', '**/*.gz', 'api/**', 'data/**'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/\/api\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [], // API is never cached by the service worker
      },
    }),
    compression({
      algorithms: ['brotliCompress', 'gzip'],
      include: /\.(html|css|js|mjs|svg|webmanifest|json)$/,
      threshold: 512,
    }),
  ],
  build: {
    target: 'es2022',
    cssMinify: true,
    sourcemap: false,
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
  },
  preview: { headers: securityHeaders, port: 4173 },
  server: { port: 5173 },
  test: {
    include: ['tests/unit/**/*.test.js', 'tests/api/**/*.test.js'],
    environment: 'node',
    testTimeout: 30_000,
  },
});
