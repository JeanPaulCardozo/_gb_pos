import { defineConfig } from '@playwright/test'

// Recorridos reales contra la API (e2e/api.sh levanta una base de pruebas limpia) y el build de producción,
// con su service worker, para probar también el trabajo sin conexión.
export default defineConfig({
  testDir: 'e2e',
  timeout: 100_000, // enter() puede esperar a que se libere el límite de ingresos de la API (20 por minuto)
  workers: 1, // las pruebas comparten la base: una a la vez
  use: { baseURL: 'http://localhost:5173', channel: 'chrome', trace: 'retain-on-failure' }, // Chrome del sistema, sin descargar navegadores
  webServer: [
    { command: './e2e/api.sh', url: 'http://localhost:8001/', timeout: 60_000 },
    { command: 'npm run build && npx vite preview --port 5173 --strictPort', url: 'http://localhost:5173', timeout: 60_000 },
  ],
})
