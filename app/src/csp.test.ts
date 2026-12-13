import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

test('la CSP de nginx permite el script del tema de index.html (si cambia, hay que actualizar el hash)', () => {
  const inline = readFileSync('index.html', 'utf8').match(/<script>([\s\S]*?)<\/script>/)![1]
  const hash = createHash('sha256').update(inline).digest('base64')
  assert.ok(readFileSync('../nginx.conf', 'utf8').includes(`'sha256-${hash}'`), `falta 'sha256-${hash}' en nginx.conf`)
})
