import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The server always speaks HTTPS, usually with a self-signed certificate.
const target = { target: process.env.API_URL || 'https://localhost:8080', secure: false, changeOrigin: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { '/api': target, '/scim': target, '/mcp': target } },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        // React, the router and the query cache change far less often than the application. In a file of their own they
        // stay in the browser's cache from one version to the next. The icons are apart from them, because that file
        // changes whenever a page uses a new icon. Libraries that only one page needs (Markdown, PowerPoint, QR codes)
        // are not listed: they stay with that page.
        codeSplitting: {
          groups: [
            { name: 'vendor', test: /node_modules[\\/](react|react-dom|react-router|scheduler|@tanstack)[\\/]/ },
            { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/ },
          ],
        },
      },
    },
  },
});
