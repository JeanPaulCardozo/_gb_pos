// Guarda una sección de la pantalla como imagen PNG, sin librerías: se copia su HTML con los estilos de la app dentro
// de un SVG (foreignObject) y el navegador lo dibuja en un canvas.
// shortcut: no incluye imágenes ni la fuente de la marca; si una sección que las use se va a exportar, hay que incrustarlas.

const MIN_WIDTH = 1000 // en el celular la imagen sale con el ancho de computador: las tablas quedan completas
const PAD = 24
const MAX_PIXELS = 16_000_000 // límite del canvas en iPhone; una sección muy larga sale con menos resolución

/** Lo marcado con la clase no-export (ej. el propio botón) no sale en la imagen. */
export async function exportPng(el: HTMLElement, fileName: string, caption: string) {
  const width = Math.max(el.offsetWidth, MIN_WIDTH)
  const copy = el.cloneNode(true) as HTMLElement
  copy.querySelectorAll('.no-export').forEach((x) => x.remove())
  const foot = document.createElement('p')
  foot.className = 'muted'
  foot.textContent = caption
  copy.append(foot)

  // se mide fuera de la pantalla con el ancho final
  copy.style.cssText = `position:absolute;left:-99999px;top:0;width:${width}px`
  document.body.append(copy)
  const height = copy.offsetHeight + 2 * PAD
  copy.remove()
  copy.style.cssText = `width:${width}px`

  const css = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules].map((r) => r.cssText) } catch { return [] } }).join('\n') // la hoja de Google Fonts no se deja leer
  const root = document.documentElement
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
  const w = width + 2 * PAD
  const svg = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${height}" data-theme="${dark ? 'dark' : 'light'}"><style/><foreignObject width="100%" height="100%"><body xmlns="http://www.w3.org/1999/xhtml" style="padding:${PAD}px"/></foreignObject></svg>`,
    'image/svg+xml',
  )
  svg.querySelector('style')!.textContent = css
  svg.querySelector('body')!.append(svg.importNode(copy, true))

  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`
  await img.decode()
  const k = Math.min(2, Math.sqrt(MAX_PIXELS / (w * height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(w * k); canvas.height = Math.floor(height * k)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  if (!blob) throw new Error('sin imagen')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
