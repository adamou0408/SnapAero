import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  // 去背模型的 wasm 載入器以網址引用，不能被預先打包
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg}'],
        // 去背用的 wasm 有 11 MB：第一次用到才下載並快取
        runtimeCaching: [
          {
            urlPattern: /\.wasm$/,
            handler: 'CacheFirst',
            options: { cacheName: 'wasm', expiration: { maxEntries: 4 } },
          },
        ],
      },
      manifest: {
        name: 'SnapAero',
        short_name: 'SnapAero',
        description: '拍一張照片，看空氣怎麼流過',
        lang: 'zh-Hant',
        display: 'standalone',
        background_color: '#1c1230',
        theme_color: '#1c1230',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
    }),
  ],
});
