import { defineConfig } from 'vite';

// Only the demo page uses Vite; apps import the source directly.
export default defineConfig({ publicDir: 'dev/public' });
