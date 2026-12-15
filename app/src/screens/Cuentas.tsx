import { useRef, useState, type TouchEvent } from 'react'
import { Banknote, CreditCard, FileDown, Smartphone } from 'lucide-react'
import { accountTotals, money, paid } from '../logic.ts'
import { can, downloadClosedAccounts, useStore, useUi } from '../store.ts'
import { Modal } from '../ui.tsx'
import type { Account } from '../types.ts'
import type { Go } from '../App.tsx'
import { hhmm, minutes } from './Cuenta.tsx'

// Al volver de un detalle se sigue en la misma pestaña, día (sin día = hoy) y tipo de pago.
const last: { tab: 'abiertas' | 'cerradas'; day?: string; method: string } = { tab: 'abiertas', method: '' }

/** Se distinguen por forma y color: billete verde = efectivo, celular azul = transferencia, tarjeta = lo demás. */
function PayIcon({ method, label = false }: { method: string; label?: boolean }) {
  const I = method === 'Efectivo' ? Banknote : /transfer|nequi|daviplata/i.test(method) ? Smartphone : CreditCard
  const color = I === Banknote ? 'var(--ok)' : I === Smartphone ? 'var(--pending)' : 'var(--accent-text)'
  // con el nombre escrito al lado el ícono sobra para el lector de pantalla
  return <I size={20} color={color} {...(label ? { 'aria-hidden': true } : { role: 'img', 'aria-label': method })}>{!label && <title>{method}</title>}</I>
}

export default function Cuentas({ go }: { go: Go }) {
  const s = useStore()
  const { user } = useUi()
  const [exporting, setExporting] = useState(false)
  const [tab, setTab] = useState(last.tab)
  const today = new Date().toLocaleDateString('en-CA')
  const [day, setDay] = useState(last.day ?? today)
  const [method, setMethod] = useState(last.method) // '' = todos
  last.tab = tab; last.day = day === today ? undefined : day; last.method = method
  const name = (id?: string) => s.users.find((u) => u.id === id)?.name ?? '–'
  const sameDay = (iso?: string) => !!iso && new Date(iso).toLocaleDateString('en-CA') === day

  // pagada y luego anulada su factura: no cuenta como cobrada
  const invoices = new Map(s.invoices.map((i) => [i.id, i]))
  const isVoid = (a: Account) => a.status === 'void' || !!invoices.get(a.invoiceId ?? '')?.voided
  const payments = (a: Account) => invoices.get(a.invoiceId ?? '')?.payments ?? []
  const open = s.accounts.filter((a) => a.status === 'open' && a.lines.length)
  const closed = s.accounts.filter((a) => a.status !== 'open' && sameDay(a.closedAt) && (!method || payments(a).some((p) => p.method === method))).sort((x, y) => (y.closedAt ?? '').localeCompare(x.closedAt ?? ''))
  const list = tab === 'abiertas' ? open : closed
  // con filtro, de una cuenta pagada de varias formas solo suma lo que se pagó con ese método
  const amount = (a: Account) => tab === 'cerradas' && method ? paid(payments(a).filter((p) => p.method === method)) : accountTotals(a, s.convenios, s.settings.taxRate).total
  const total = list.reduce((x, a) => x + (isVoid(a) ? 0 : amount(a)), 0)

  // deslizar con el dedo cambia de pestaña; si el gesto es más vertical que horizontal, es scroll
  const from = useRef({ x: 0, y: 0 })
  const onTouchStart = (e: TouchEvent) => { from.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }
  const onTouchEnd = (e: TouchEvent) => {
    const dx = e.changedTouches[0].clientX - from.current.x, dy = e.changedTouches[0].clientY - from.current.y
    if (Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return
    e.preventDefault() // el dedo se levanta sobre una fila: que no cuente como toque
    setTab(dx < 0 ? 'cerradas' : 'abiertas')
  }

  return (
    <div className="stack swipe" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="row spread">
        <div><h1>Cuentas</h1><p className="muted" style={{ margin: 0 }}>Seguimiento de cada cuenta: cuándo se abrió, cuándo se envió y cuándo se cerró.</p></div>
        <div className="row">
          <div className="seg">
            <button aria-pressed={tab === 'abiertas'} onClick={() => setTab('abiertas')}>Abiertas ({open.length})</button>
            <button aria-pressed={tab === 'cerradas'} onClick={() => setTab('cerradas')}>Cerradas</button>
          </div>
          {tab === 'cerradas' && <input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Día" />}
          {tab === 'cerradas' && can(user?.role, 'reportes') && <button onClick={() => setExporting(true)}><FileDown size={18} aria-hidden /> Excel</button>}
        </div>
      </div>

      {tab === 'cerradas' && (
        <div className="seg" role="group" aria-label="Filtrar por tipo de pago">
          {['', ...s.settings.paymentMethods].map((m) => <button key={m} aria-pressed={method === m} onClick={() => setMethod(m)}>{m ? <><PayIcon method={m} label /> {m}</> : 'Todos'}</button>)}
        </div>
      )}

      <div className="grid" style={{ '--min': '170px' } as React.CSSProperties}>
        <div className="card"><div className="muted">{tab === 'abiertas' ? 'Por cobrar' : method ? `Cobrado en ${method}` : 'Cobrado'}</div><div className="kpi">{money(total)}</div></div>
        <div className="card"><div className="muted">Cuentas</div><div className="kpi">{list.length}</div></div>
        {tab === 'cerradas' && <div className="card"><div className="muted">Tiempo promedio en mesa</div><div className="kpi">{closed.length ? Math.round(closed.reduce((x, a) => x + minutes(a.openedAt, a.closedAt), 0) / closed.length) : 0} min</div></div>}
      </div>

      <div className="card scroll">
        <table className="oneline">
          <thead><tr><th>Mesa</th><th className="wide">Cuenta</th><th className={tab === 'cerradas' ? 'wide' : ''}>Estado</th><th>{tab === 'abiertas' ? 'Abierta' : 'Cerrada'}</th><th className="wide">{tab === 'abiertas' ? 'Abrió' : 'Cerró'}</th><th className="num wide">Duración</th>{tab === 'cerradas' && <th>Pago</th>}<th className="num">Total</th></tr></thead>
          <tbody>
            {list.map((a) => {
              const t = accountTotals(a, s.convenios, s.settings.taxRate)
              const voided = isVoid(a)
              return (
                // toda la fila abre el detalle; el botón de la mesa es para teclado y lector de pantalla
                <tr key={a.id} onClick={() => go('cuenta', a.id)}>
                  <td><button className="link">{s.tables.find((x) => x.id === a.tableId)?.name ?? '?'}</button></td>
                  <td className="wide">{a.label}</td>
                  <td className={tab === 'cerradas' ? 'wide' : ''}>
                    {a.status === 'open' && (t.pending ? <span className="pill warn">{t.pending} sin enviar</span> : <span className="pill gold">abierta</span>)}
                    {a.status !== 'open' && <span className={`pill ${voided ? 'bad' : 'ok'}`}>{voided ? 'anulada' : 'pagada'}</span>}
                  </td>
                  {/* en el celular no hay columna Estado: el ícono de pago ya dice que se pagó, y una anulada lo dice en vez de la hora */}
                  <td>{voided && <span className="pill bad narrow">anulada</span>}<span className={voided ? 'wide' : ''}>{hhmm(a.closedAt ?? a.openedAt)}</span></td>
                  <td className="wide">{name(a.closedBy ?? a.openedBy)}</td>
                  <td className="num wide">{minutes(a.openedAt, a.closedAt)} min</td>
                  {tab === 'cerradas' && <td>{[...new Set(payments(a).map((p) => p.method))].map((m) => <PayIcon key={m} method={m} />)}</td>}
                  <td className="num">{money(t.total)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!list.length && <p className="muted">{tab === 'abiertas' ? 'No hay cuentas abiertas. Se abren tocando una mesa en el Salón.' : method ? `No hay cuentas pagadas en ${method} ese día.` : 'No hay cuentas cerradas ese día.'}</p>}
      </div>
      {exporting && <ExportModal day={day} today={today} onClose={() => setExporting(false)} />}
    </div>
  )
}

function ExportModal({ day, today, onClose }: { day: string; today: string; onClose: () => void }) {
  const [from, setFrom] = useState(day)
  const [to, setTo] = useState(day)
  const [busy, setBusy] = useState(false)
  const download = async () => { setBusy(true); if (await downloadClosedAccounts(from, to)) onClose(); else setBusy(false) }
  return (
    <Modal title="Descargar cuentas cerradas" onClose={onClose}>
      <div className="stack">
        <p className="muted">Excel con dos hojas: una fila por cuenta (pagos, cambio, quién atendió, motivos) y una por producto.</p>
        <div className="row">
          <label className="stack grow">Desde<input type="date" max={today} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="stack grow">Hasta<input type="date" min={from} max={today} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <button className="primary" disabled={busy || !from || !to || to < from} onClick={download}>{busy ? 'Generando…' : 'Descargar Excel'}</button>
      </div>
    </Modal>
  )
}
