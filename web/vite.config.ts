import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const target = process.env.API_URL || 'http://localhost:8080';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { '/api': target, '/scim': target, '/mcp': target } },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 },
});
