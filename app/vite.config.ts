import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base relativa: funciona en GitHub Pages (/<repo>/) y en cualquier carpeta del servidor.
// En `npm run dev`, /api va a la API local (uv run fastapi dev --port 8001 en maldita_conducta_api).
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { proxy: { '/api': { target: `http://localhost:${8001 + Number(process.env.E2E_SLOT ?? 0)}`, rewrite: (p) => p.replace(/^\/api/, '') } } },
})
