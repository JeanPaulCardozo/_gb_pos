import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { qrPdf } from './qrPdf.ts'

const checker = { size: 21, isDark: (r: number, c: number) => (r + c) % 2 === 0 }

test('el PDF del QR es válido: el xref apunta a cada objeto', () => {
  const pdf = qrPdf(checker, 'Maldita Conducta', 'https://ejemplo.ts.net:10000/#menu')
  const text = new TextDecoder('latin1').decode(pdf)
  assert.ok(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'))
  const xrefAt = Number(text.match(/startxref\n(\d+)/)![1])
  assert.equal(text.slice(xrefAt, xrefAt + 4), 'xref')
  const offsets = [...text.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
  offsets.forEach((o, i) => assert.equal(text.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`))
  assert.equal((text.match(/ re\n/g) ?? []).length, Math.ceil((21 * 21) / 2)) // un cuadro por módulo oscuro
  if (process.env.QR_PDF_OUT) writeFileSync(process.env.QR_PDF_OUT, pdf)
})

test('tildes en latin-1 y paréntesis escapados', () => {
  const text = new TextDecoder('latin1').decode(qrPdf(checker, 'Café (ñ)', 'x'))
  assert.ok(text.includes('(Caf\u00e9 \\(\u00f1\\)) Tj'))
})
