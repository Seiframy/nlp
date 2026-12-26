import { defineConfig } from 'vite';

const proxy = {
  '/api': 'http://127.0.0.1:8000',
};

export default defineConfig({
  // Gallery pictures are small enough to travel inside the script.
  build: { assetsInlineLimit: 24576 },
  server: { proxy },
  preview: { proxy },
});
