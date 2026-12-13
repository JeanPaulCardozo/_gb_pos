import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { money } from '../logic.ts'
import { qrPdf } from '../qrPdf.ts'
import { useStore } from '../store.ts'
import { CatIcon } from '../ui.tsx'

const API = import.meta.env.VITE_API_URL ?? '/api'
// La dirección pública del menú (Funnel). El POS se abre por otra que solo ven las tablets de Tailscale, así que el QR
// no puede salir de location: se fija al compilar en app/.env.production.local (no va al repositorio).
const PUBLIC_MENU = import.meta.env.VITE_MENU_URL as string | undefined
/** Dirección que abre el QR de las mesas: esta misma app en #menu. */
export const menuUrl = () => PUBLIC_MENU ?? `${location.origin}${location.pathname}#menu`

interface Menu { businessName: string; categories: string[]; products: { id: string; name: string; category: string; price: number }[] }

/** Lo que ve el cliente al escanear el QR de la mesa: el menú con precios, sin entrar. Lo agotado no aparece. */
export default function MenuPublico() {
  const [menu, setMenu] = useState<Menu>()
  const [error, setError] = useState(false)
  useEffect(() => { fetch(`${API}/menu`).then((r) => r.json()).then(setMenu).catch(() => setError(true)) }, [])
  if (error) return <div className="door"><p>No se pudo cargar el menú. Pídelo a tu mesero.</p></div>
  if (!menu) return <div className="door"><p className="muted">Cargando menú…</p></div>
  return (
    <main className="page stack" style={{ maxWidth: 640, margin: '0 auto' }}>
      <h1>{menu.businessName}</h1>
      {menu.products.length === 0 && <p className="muted">El menú todavía no tiene productos disponibles. Pídelo a tu mesero.</p>}
      {menu.categories.map((c) => {
        const items = menu.products.filter((p) => p.category === c)
        return items.length > 0 && (
          <section key={c} className="card stack" aria-label={c}>
            <h2 className="row"><CatIcon c={c} size={22} /> {c}</h2>
            {items.map((p) => <div key={p.id} className="row spread"><span>{p.name}</span><b>{money(p.price)}</b></div>)}
          </section>
        )
      })}
    </main>
  )
}

/** Para Ajustes: el QR que se imprime y se pone en las mesas, en PDF. */
export function MenuQr() {
  const { settings } = useStore()
  const url = menuUrl()
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  const download = () => {
    const pdf = qrPdf({ size: qr.getModuleCount(), isDark: (r, c) => qr.isDark(r, c) }, settings.businessName, url)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([pdf.buffer as ArrayBuffer], { type: 'application/pdf' }))
    a.download = 'qr-menu.pdf'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000) // revocarla al instante cancela la descarga en algunos navegadores
  }
  return (
    <div className="card stack">
      <h3>QR del menú</h3>
      <p className="muted">Para las mesas: el cliente lo escanea y ve el menú con precios. No sirve para entrar a la app.</p>
      <div style={{ width: 200, background: '#fff', padding: 8 }} dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true }) }} />
      <a href={url} target="_blank" rel="noreferrer">{url}</a>
      {!PUBLIC_MENU && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
        ? <p className="neon">Estás entrando por {location.host}: los clientes no pueden abrir esa dirección. Descarga el QR entrando por la dirección pública.</p>
        : <button className="primary" style={{ justifySelf: 'start' }} onClick={download}>Descargar QR en PDF</button>}
    </div>
  )
}
