import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// En dev, MSW répond aux appels /api tant que le backend n'est pas prêt (VITE_MSW=off pour le couper,
// ou `npm run dev:api`). Sans MSW, le proxy envoie /api, /media et /ws au backend :
// http://backend:8000 dans Docker.
// L'hôte d'origine est gardé pour /api (pas de changeOrigin) : Django compare l'en-tête Origin à
// l'hôte de la requête pour le CSRF.
const backend = process.env.API_PROXY_TARGET ?? 'http://localhost:8000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    host: true,
    port: 3000,
    strictPort: true,
    proxy: {
      '/api': { target: backend },
      '/media': { target: backend },
      '/ws': { target: backend, ws: true },
    },
  },
});
