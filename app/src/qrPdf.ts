// PDF de una página (A4) con el QR del menú para imprimir y poner en las mesas. Se arma a mano: es un documento
// fijo y simple, y así el QR queda en vectores (nítido a cualquier tamaño) sin sumar una librería de PDF.
export interface QrModules { size: number; isDark: (row: number, col: number) => boolean }

const W = 595, H = 842 // A4 en puntos
// Helvetica con WinAnsi: cubre tildes y ñ. Lo que no esté en latin-1 se cambia por '?'.
const latin1 = (t: string) => [...t].map((c) => (c.charCodeAt(0) < 256 ? c : '?')).join('')
const esc = (t: string) => latin1(t).replace(/[\\()]/g, (c) => '\\' + c)
// centrado aproximado: Helvetica mide en promedio ~0,52 del tamaño por carácter
const centered = (t: string, size: number, y: number) =>
  `BT /F1 ${size} Tf ${Math.max(36, (W - latin1(t).length * size * 0.52) / 2).toFixed(1)} ${y} Td (${esc(t)}) Tj ET`

export function qrPdf(qr: QrModules, title: string, url: string): Uint8Array {
  const side = 380, cell = side / qr.size, x0 = (W - side) / 2, y0 = 250
  const cells: string[] = []
  for (let r = 0; r < qr.size; r++) for (let c = 0; c < qr.size; c++)
    if (qr.isDark(r, c)) cells.push(`${(x0 + c * cell).toFixed(2)} ${(y0 + (qr.size - 1 - r) * cell).toFixed(2)} ${cell.toFixed(2)} ${cell.toFixed(2)} re`)
  const content = [centered(title, 28, 720), centered('Escanea para ver el menú', 16, 680), '0 g', ...cells, 'f', centered(url, 9, 210)].join('\n')

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${latin1(content).length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((obj, i) => { const at = out.length; out += `${i + 1} 0 obj\n${obj}\nendobj\n`; return at })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  // un carácter = un byte (todo es latin-1), así las posiciones del xref coinciden con los bytes del archivo
  return Uint8Array.from(latin1(out), (c) => c.charCodeAt(0))
}
