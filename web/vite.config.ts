import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The server always speaks HTTPS, usually with a self-signed certificate.
const target = { target: process.env.API_URL || 'https://localhost:8080', secure: false, changeOrigin: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { '/api': target, '/scim': target, '/mcp': target } },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 },
});
