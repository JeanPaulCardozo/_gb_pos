import { defineConfig } from '@playwright/test'

// E2E_SLOT=1, 2… usa otros puertos: varios grupos de pruebas corren a la vez, cada uno con su TEST_DATABASE_URL.
const slot = Number(process.env.E2E_SLOT ?? 0)
const web = `http://localhost:${5173 + slot}`
const outDir = `node_modules/.e2e/dist-${slot}` // nunca dist: es lo que sirve nginx en el bar

// Recorridos reales contra la API (e2e/api.sh levanta una base de pruebas limpia) y el build de producción,
// con su service worker, para probar también el trabajo sin conexión.
export default defineConfig({
  testDir: 'e2e',
  outputDir: `test-results/slot-${slot}`,
  timeout: 100_000, // enter() puede esperar a que se libere el límite de ingresos de la API (20 por minuto)
  workers: 1, // las pruebas comparten la base: una a la vez
  use: { baseURL: web, channel: 'chrome', trace: 'retain-on-failure' }, // Chrome del sistema, sin descargar navegadores
  webServer: [
    { command: './e2e/api.sh', url: `http://localhost:${8001 + slot}/`, timeout: 60_000 },
    { command: `npx vite build --outDir ${outDir} && npx vite preview --outDir ${outDir} --port ${5173 + slot} --strictPort`, url: web, timeout: 60_000 },
  ],
})
