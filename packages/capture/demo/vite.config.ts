import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  // The worker imports the wasm loader by URL; pre-bundling would break that.
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
});
