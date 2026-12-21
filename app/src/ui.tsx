import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { Banknote, Camera, ClipboardPaste, CreditCard, Delete, FileText, Moon, Smartphone, Sun, X } from 'lucide-react'
import { catIcon } from './config.ts'
import { can, clearPrint, dismissFailed, getState, proofUrl, saveProof, toast, useStore, useUi, type Ticket } from './store.ts'
import { money } from './logic.ts'

/** sticky: no se cierra tocando afuera ni con Escape (ej. un PIN que solo se muestra una vez). */
export function Modal({ title, onClose, children, sticky }: { title: string; onClose: () => void; children: ReactNode; sticky?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => !sticky && e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose, sticky])
  return (
    <div className="backdrop" onClick={sticky ? undefined : onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row spread"><h2>{title}</h2><button className="ghost sm" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></div>
        {children}
      </div>
    </div>
  )
}

/** Teclado numérico táctil para PIN o montos. */
export function Keypad({ value, onChange, max = 6, onDone }: { value: string; onChange: (v: string) => void; max?: number; onDone?: (v: string) => void }) {
  const press = (k: string) => {
    if (k === '⌫') return onChange(value.slice(0, -1))
    if (k === 'OK') return value.length >= 4 && onDone?.(value)
    if (value.length >= max) return
    const v = value + k
    onChange(v)
    if (v.length === max) onDone?.(v)
  }
  // un PIN copiado (ej. el que se acaba de generar) entra entero; lo que no sea dígito se ignora
  const fill = (text: string) => {
    const v = text.replace(/\D/g, '').slice(0, max)
    if (!v) return toast('Lo copiado no es un PIN', 'error')
    onChange(v)
    if (v.length === max) onDone?.(v)
  }
  const pasteButton = async () => {
    try { fill(await navigator.clipboard.readText()) } catch { toast('El navegador no dejó leer lo copiado', 'error') }
  }
  useEffect(() => {
    const p = (e: ClipboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return
      fill(e.clipboardData?.getData('text') ?? '')
    }
    addEventListener('paste', p)
    return () => removeEventListener('paste', p)
  })
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      // lo que se escribe en un campo (ej. el motivo de una anulación) no es parte del PIN
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') press('⌫')
      else if (e.key === 'Enter') press('OK')
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  })
  return (
    <div className="stack">
      <div className="dots" aria-label={`${value.length} dígitos`}>{Array.from({ length: max }, (_, i) => <span key={i} className={i < value.length ? 'on' : ''} />)}</div>
      <div className="keypad">
        {/* un PIN de 6 entra solo al marcar el último dígito; los de 4 que ya existen, con OK (o Enter) */}
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => <button key={k} onClick={() => press(k)}>{k}</button>)}
        <button onClick={() => press('OK')} disabled={value.length < 4 || value.length === max}>OK</button>
        <button onClick={() => press('0')}>0</button>
        <button className="erase" onClick={() => press('⌫')} aria-label="Borrar" disabled={!value}><Delete size={28} strokeWidth={1.75} aria-hidden /></button>
      </div>
      {!!navigator.clipboard?.readText && <button className="ghost sm" style={{ justifySelf: 'center' }} onClick={pasteButton}><ClipboardPaste size={16} aria-hidden /> Pegar PIN</button>}
    </div>
  )
}

/** Pide PIN de alguien con permiso de anulación y un motivo. Si el usuario actual ya puede, solo pide motivo. La API revisa el PIN. */
/** action y children: para autorizar algo distinto de anular (ej. corregir precios) con sus propios campos. */
export function AuthPrompt({ title, action = 'Anular', children, onClose, onOk }: { title: string; action?: string; children?: ReactNode; onClose: () => void; onOk: (reason: string, authPin?: string) => Promise<unknown> }) {
  const { user } = useUi()
  const [reason, setReason] = useState('')
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')
  const self = can(user?.role, 'anular')
  const submit = async (p = pin) => {
    if (!reason.trim()) { setPin(''); setErr('Escribe el motivo antes del PIN'); toast('Escribe el motivo de la anulación', 'error'); return }
    try { await onOk(reason.trim(), self ? undefined : p); onClose() }
    catch (e) { setPin(''); setErr((e as Error).message) }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        {children}
        <label className="stack">Motivo<input autoFocus={!children} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej. error de digitación" /></label>
        {self ? <button className={children ? 'primary' : 'danger'} onClick={() => submit()}>{action}</button> : <>
          <p className="muted">Requiere autorización de un administrador.</p>
          <Keypad value={pin} onChange={setPin} onDone={submit} />
        </>}
        {err && <p className="bad-text" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}

/** Qué se anuló en una cuenta (productos, la cuenta o su factura), por qué, quién lo pidió y quién lo autorizó. */
export function VoidReasons({ accountId }: { accountId: string }) {
  const { voids, users } = useStore()
  const name = (id: string) => users.find((u) => u.id === id)?.name ?? '–'
  return voids.filter((v) => v.accountId === accountId).map((v) => (
    <div key={v.id} className="void-note" role="note" aria-label="Anulación">
      <strong>Anulación</strong>
      <span>{v.detail}</span>
      <b>{v.reason}</b>
      <span>Pidió: {name(v.requestedBy)}</span>
      <span>Autorizó: {name(v.by)}</span>
      <span>{new Date(v.at).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}</span>
    </div>
  ))
}

/** Comprobante de una venta por transferencia (foto o PDF): lo muestra, o deja subirlo si no se adjuntó al cobrar. */
export function Proof({ accountId }: { accountId: string }) {
  const [file, setFile] = useState<{ url: string; pdf: boolean } | null>()
  const [loading, setLoading] = useState(true)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let alive = true
    proofUrl(accountId).then((f) => { if (alive) { setFile(f); setLoading(false) } else if (f) URL.revokeObjectURL(f.url) })
    return () => { alive = false }
  }, [accountId])
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url) }, [file])
  const attach = async (f?: File) => {
    const data = f && await readProof(f)
    if (!data) return
    saveProof(accountId, data)
    setFile({ url: URL.createObjectURL(f), pdf: isPdf(data) })
  }
  if (loading) return <p className="muted">Buscando comprobante…</p>
  if (file?.pdf) return <a className="pdf-link" href={file.url} target="_blank" rel="noreferrer"><FileText size={18} aria-hidden /> Abrir comprobante (PDF)</a>
  if (file) return <img src={file.url} alt="Comprobante de la transferencia" style={{ width: '100%', borderRadius: 'var(--radius-sm)' }} />
  if (file === undefined) return <p className="muted">No se pudo consultar el comprobante. Revisa la conexión y vuelve a abrir.</p>
  return (
    <div className="stack">
      <span className="muted">Esta venta no tiene comprobante. Puedes subir una foto o un PDF.</span>
      {/* sin capture: el celular deja elegir entre la cámara, la galería y los archivos */}
      <input ref={input} type="file" accept="image/*,application/pdf" hidden aria-label="Subir comprobante" onChange={(e) => attach(e.target.files?.[0])} />
      <button className="primary" onClick={() => input.current?.click()}><Camera size={18} aria-hidden /> Subir comprobante</button>
    </div>
  )
}

export function TicketView({ t }: { t: Ticket }) {
  return (
    <div className="ticket">
      <h4>{t.title}</h4>
      {t.subtitle && <div className="c">{t.subtitle}</div>}
      <hr />
      {t.lines.map((l, i) => (
        <div key={i}>
          <div className="r" style={{ fontWeight: l.bold ? 700 : 400 }}><span>{l.left}</span>{l.right && <span>{l.right}</span>}</div>
          {l.note && <div>  » {l.note}</div>}
        </div>
      ))}
      {t.footer && <><hr />{t.footer.map((f, i) => <div key={i} className="c">{f}</div>)}</>}
    </div>
  )
}

/** Cola de impresión. shortcut: usa window.print() del navegador; la impresión directa ESC/POS va por el backend (ver docs/INTEGRACIONES.md). */
export function PrintHost() {
  const { print } = useUi()
  useEffect(() => {
    // window.print() bloquea hasta cerrar el diálogo; después no hace falta dejar la vista previa abierta
    if (print.length && getState().settings.autoPrint) setTimeout(() => { window.print(); clearPrint() }, 50)
  }, [print])
  if (!print.length) return null
  return <>
    {createPortal(print.map((t, i) => <div key={i} style={{ breakAfter: 'page' }}><TicketView t={t} /></div>), document.getElementById('print-root')!)}
    <Modal title={print.length > 1 ? `Impresión (${print.length} tickets)` : 'Impresión'} onClose={clearPrint}>
      <div className="stack">
        {print.map((t, i) => <TicketView key={i} t={t} />)}
        <div className="row"><button className="primary grow" onClick={() => window.print()}>Imprimir</button><button onClick={clearPrint}>Cerrar</button></div>
      </div>
    </Modal>
  </>
}

/** Estado de la conexión y de la cola de cambios: el personal tiene que saber si lo que hace ya llegó al servidor. */
export function SyncBanner() {
  const { online, pending, waitingFor, failed, user, token } = useUi()
  return <>
    {!online && <div className="alert" role="status"><strong>Sin conexión.</strong> Sigue trabajando: {pending ? `${pending} cambio(s) guardados en este dispositivo` : 'lo que hagas se guarda en este dispositivo'} y se envían solos al volver la red. No borres los datos del navegador.</div>}
    {online && user && !token && !waitingFor && <div className="alert" role="status"><strong>Volvió la conexión.</strong> Sal y vuelve a entrar con tu PIN para sincronizar.</div>}
    {online && waitingFor && <div className="alert" role="status"><strong>{pending} cambio(s) sin enviar.</strong> {waitingFor} debe entrar con su PIN para enviarlos.</div>}
    {failed.length > 0 && (
      <div className="alert stack" role="alert">
        <strong>{failed.length} cambio(s) hechos sin conexión no se pudieron guardar. Revísalos con el admin:</strong>
        {failed.map((f, i) => <span key={i}>{f.what}: {f.message}</span>)}
        <button className="sm" style={{ justifySelf: 'start' }} onClick={dismissFailed}>Entendido</button>
      </div>
    )}
  </>
}

export function Toast() {
  const { toast } = useUi()
  return toast ? <div className={`toast ${toast.kind}`} role="status">{toast.msg}</div> : null
}

/** Barras horizontales de una sola serie, con valor siempre visible. */
export function Bars({ data, format = money }: { data: [string, number][]; format?: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d[1]))
  if (!data.length) return <p className="muted">Sin datos en el rango.</p>
  return (
    <div className="bars">
      {data.map(([k, v]) => (
        <div className="bar" key={k} title={`${k}: ${format(v)}`}>
          <span>{k}</span>
          <div className="track"><div className="fill" style={{ width: `${(v / max) * 100}%` }} /></div>
          <span className="val">{format(v)}</span>
        </div>
      ))}
    </div>
  )
}

/** El número con que la venta aparece en Facturación, junto a la mesa en las listas de cuentas. */
export const InvoiceNumber = ({ number }: { number?: string }) => (number ? <small className="inv-no">{number}</small> : null)

/** Deslizar con el dedo cambia de pestaña: 1 = la siguiente, -1 = la anterior. Más vertical que horizontal es scroll. */
export function useSwipe(onSwipe: (dir: 1 | -1) => void) {
  const from = useRef<{ x: number; y: number } | undefined>()
  return {
    onTouchStart: (e: TouchEvent) => {
      // lo marcado con .pan se desplaza de lado por dentro (ej. una tabla ancha): ahí el gesto es suyo
      const pan = (e.target as Element).closest('.pan')
      from.current = pan && pan.scrollWidth > pan.clientWidth ? undefined : { x: e.touches[0].clientX, y: e.touches[0].clientY }
    },
    onTouchEnd: (e: TouchEvent) => {
      if (!from.current) return
      const dx = e.changedTouches[0].clientX - from.current.x, dy = e.changedTouches[0].clientY - from.current.y
      if (Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return
      e.preventDefault() // el dedo se levanta sobre una fila: que no cuente como toque
      onSwipe(dx < 0 ? 1 : -1)
    },
  }
}

/** Los tipos de pago se distinguen por forma y color: billete verde = efectivo, celular azul = transferencia, tarjeta = lo demás. */
const payLook = (method: string) => method === 'Efectivo' ? [Banknote, 'var(--ok)'] as const
  : /transfer|nequi|daviplata/i.test(method) ? [Smartphone, 'var(--pending)'] as const : [CreditCard, 'var(--accent-text)'] as const
export const payColor = (method: string) => payLook(method)[1]
export function PayIcon({ method, size = 22 }: { method: string; size?: number }) {
  const [I, color] = payLook(method)
  // relleno suave del mismo color: se reconoce por la mancha de color, no solo por el borde
  return <I size={size} color={color} fill={color} fillOpacity={0.28} strokeWidth={2.2} role="img" aria-label={method}><title>{method}</title></I>
}

export function CatIcon({ c, size = 18 }: { c: string; size?: number }) {
  const I = catIcon(c)
  return <I size={size} aria-hidden />
}

const THEME_KEY = 'mc-theme'
const isDark = () => {
  const t = document.documentElement.dataset.theme
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
}

/** Día / noche. La elección queda en este navegador; sin elección se sigue el tema del sistema (ver index.html). */
export function ThemeToggle({ className = 'ghost' }: { className?: string }) {
  const [dark, setDark] = useState(isDark)
  const toggle = () => {
    const next = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try { localStorage.setItem(THEME_KEY, next) } catch { /* sin almacenamiento: dura hasta recargar */ }
    setDark(!dark)
  }
  const label = dark ? 'Cambiar a modo día' : 'Cambiar a modo noche'
  return <button className={`theme ${className}`} onClick={toggle} aria-label={label} title={label}>{dark ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}</button>
}

export const Money =({ v }: { v: number }) => <>{money(v)}</>

/** Foto de la cámara reducida a 1280 px en JPEG (~200 KB): cabe en la cola sin conexión. Devuelve el base64 sin prefijo. */
async function shrinkPhoto(file: File): Promise<string> {
  const img = await createImageBitmap(file)
  const k = Math.min(1, 1280 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.7).split(',')[1]
}

// Un PDF no se puede reducir como una foto, y sin red la cola se guarda en el navegador, que solo da unos 5 MB para todo.
const MAX_PDF = 1_000_000
export const isPdf = (base64: string) => base64.startsWith('JVBERi') // "%PDF-" en base64

/** Lee el comprobante elegido (foto o PDF) en base64. Si no sirve, avisa y devuelve undefined. */
export async function readProof(file: File): Promise<string | undefined> {
  if (file.type !== 'application/pdf') return shrinkPhoto(file).catch(() => (toast('No se pudo leer la foto', 'error'), undefined))
  if (file.size > MAX_PDF) return toast('El PDF pesa más de 1 MB: sube una foto o captura del comprobante', 'error'), undefined
  const data = await new Promise<string>((ok) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).split(',')[1] ?? '')
    r.onerror = () => ok('')
    r.readAsDataURL(file)
  })
  return isPdf(data) ? data : (toast('No se pudo leer el PDF', 'error'), undefined)
}

const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)))

/** Columnas: una por periodo o tramo. compare marca el valor de referencia (ej. el periodo anterior) con una raya. */
export function Columns({ data, compare, highlight, label, format = money }: { data: [string, number][]; compare?: number[]; highlight?: number; label: string; format?: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d[1]), ...(compare ?? []))
  const every = Math.ceil(data.length / 12) // en el celular no caben 31 etiquetas
  return (
    <div className="cols" role="img" aria-label={`${label}: ${data.filter((d) => d[1]).map(([k, v]) => `${k} ${format(v)}`).join(', ') || 'sin datos'}`}>
      {data.map(([k, v], i) => (
        <div key={k + i} className={`col ${i === highlight ? 'hi' : ''}`} title={`${k}: ${format(v)}${compare ? ` · antes ${format(compare[i] ?? 0)}` : ''}`}>
          <span className="col-val">{v && data.length <= 12 ? compact(v) : ''}</span>
          <div className="col-area">
            <div className="col-bar" style={{ height: `${(v / max) * 100}%` }} />
            {compare?.[i] ? <div className="col-prev" style={{ bottom: `${(compare[i] / max) * 100}%` }} /> : null}
          </div>
          <span className="col-label">{i % every ? '' : k}</span>
        </div>
      ))}
    </div>
  )
}

/** Línea de tendencia con el área debajo; el último punto es el periodo elegido. */
export function Trend({ data, label, format = money }: { data: [string, number][]; label: string; format?: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d[1]))
  const x = (i: number) => (i / Math.max(1, data.length - 1)) * 100
  const y = (v: number) => 96 - (v / max) * 88
  const pts = data.map(([, v], i) => `${x(i)},${y(v)}`).join(' ')
  const last = data.at(-1)?.[1] ?? 0, prev = data.at(-2)?.[1] ?? 0
  const avg = Math.round(data.reduce((a, d) => a + d[1], 0) / Math.max(1, data.length))
  return (
    <div className="trend">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${label}: ${data.map(([k, v]) => `${k} ${format(v)}`).join(', ')}`}>
        <line x1="0" x2="100" y1={y(avg)} y2={y(avg)} className="trend-avg" vectorEffect="non-scaling-stroke" />
        <polygon points={`0,100 ${pts} 100,100`} className="trend-area" />
        <polyline points={pts} className="trend-line" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="trend-labels">{data.map(([k], i) => <span key={k + i}>{i % Math.ceil(data.length / 6) && i !== data.length - 1 ? '' : k}</span>)}</div>
      <p className="legend">Último: <b>{format(last)}</b> {prev ? <span className={`delta ${last >= prev ? 'up' : 'down'}`}>{last >= prev ? '▲' : '▼'} {Math.abs(Math.round(((last - prev) / prev) * 100))}%</span> : null} · promedio {format(avg)} <span className="key avg" /></p>
    </div>
  )
}
