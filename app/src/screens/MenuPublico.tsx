import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { APP_NAME } from '../config.ts'
import { flavorColor, MenuArt } from './MenuArt.tsx'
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
  const cats = menu.categories.filter((c) => menu.products.some((p) => p.category === c))
  return (
    <main className="menu-pub">
      <header>
        <div className="sign">{APP_NAME.split(' ').map((w) => <div key={w}>{w.toUpperCase()}</div>)}</div>
        <p className="menu-sub">Menú · desliza para ver cada producto</p>
      </header>
      {menu.products.length === 0 && <p className="menu-sub">El menú todavía no tiene productos disponibles. Pídelo a tu mesero.</p>}
      {cats.length > 1 && (
        <nav className="menu-chips" aria-label="Categorías">
          {cats.map((c) => <button key={c} onClick={() => document.getElementById(slug(c))?.scrollIntoView({ behavior: 'smooth' })}><CatIcon c={c} size={16} /> {c}</button>)}
        </nav>
      )}
      {cats.map((c) => <Carousel key={c} title={c} items={menu.products.filter((p) => p.category === c)} />)}
      <p className="menu-sub" style={{ marginTop: '2rem' }}>{menu.businessName} · precios con impuesto incluido</p>
    </main>
  )
}

const slug = (c: string) => `cat-${c.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

/** Una categoría: tarjetas que se deslizan con el dedo; en computador, con las flechas. */
function Carousel({ title, items }: { title: string; items: Menu['products'] }) {
  const track = useRef<HTMLDivElement>(null)
  const move = (dir: 1 | -1) => track.current?.scrollBy({ left: dir * track.current.clientWidth * 0.8, behavior: 'smooth' })
  return (
    <section id={slug(title)} className="menu-sec" aria-label={title}>
      <div className="menu-sec-head">
        <h2><CatIcon c={title} size={24} /> {title}</h2>
        <div className="carousel-nav">
          <button aria-label={`Anteriores de ${title}`} onClick={() => move(-1)}><ChevronLeft size={20} /></button>
          <button aria-label={`Siguientes de ${title}`} onClick={() => move(1)}><ChevronRight size={20} /></button>
        </div>
      </div>
      <div className="carousel" ref={track} role="list">
        {items.map((p) => (
          <article key={p.id} className="menu-card" role="listitem" style={{ '--c': flavorColor(p.name) } as React.CSSProperties}>
            <MenuArt name={p.name} />
            <h3>{p.name}</h3>
            <span className="price">{money(p.price)}</span>
          </article>
        ))}
      </div>
    </section>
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
