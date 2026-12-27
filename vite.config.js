import { defineConfig } from 'vite';

const proxy = {
  '/api': 'http://127.0.0.1:8000',
};

export default defineConfig({
  server: {
    proxy,
    watch: {
      ignored: [
        '**/.venv/**',
        '**/tmp/**',
        '**/output/**',
        '**/rust/target/**',
        '**/graphify-out/**',
      ],
    },
  },
  preview: { proxy },
});
