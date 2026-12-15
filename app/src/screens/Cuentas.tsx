import { useRef, useState, type TouchEvent } from 'react'
import { FileDown } from 'lucide-react'
import { accountTotals, money } from '../logic.ts'
import { can, downloadClosedAccounts, useStore, useUi } from '../store.ts'
import { Modal } from '../ui.tsx'
import type { Account } from '../types.ts'
import type { Go } from '../App.tsx'
import { hhmm, minutes } from './Cuenta.tsx'

// Al volver de un detalle se sigue en la misma pestaña y día (sin día = hoy).
const last: { tab: 'abiertas' | 'cerradas'; day?: string } = { tab: 'abiertas' }

export default function Cuentas({ go }: { go: Go }) {
  const s = useStore()
  const { user } = useUi()
  const [exporting, setExporting] = useState(false)
  const [tab, setTab] = useState(last.tab)
  const today = new Date().toLocaleDateString('en-CA')
  const [day, setDay] = useState(last.day ?? today)
  last.tab = tab; last.day = day === today ? undefined : day
  const name = (id?: string) => s.users.find((u) => u.id === id)?.name ?? '–'
  const sameDay = (iso?: string) => !!iso && new Date(iso).toLocaleDateString('en-CA') === day

  // pagada y luego anulada su factura: no cuenta como cobrada
  const isVoid = (a: Account) => a.status === 'void' || !!s.invoices.find((i) => i.id === a.invoiceId)?.voided
  const open = s.accounts.filter((a) => a.status === 'open' && a.lines.length)
  const closed = s.accounts.filter((a) => a.status !== 'open' && sameDay(a.closedAt)).sort((x, y) => (y.closedAt ?? '').localeCompare(x.closedAt ?? ''))
  const list = tab === 'abiertas' ? open : closed
  const total = list.reduce((x, a) => x + (isVoid(a) ? 0 : accountTotals(a, s.convenios, s.settings.taxRate).total), 0)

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

      <div className="grid" style={{ '--min': '170px' } as React.CSSProperties}>
        <div className="card"><div className="muted">{tab === 'abiertas' ? 'Por cobrar' : 'Cobrado'}</div><div className="kpi">{money(total)}</div></div>
        <div className="card"><div className="muted">Cuentas</div><div className="kpi">{list.length}</div></div>
        {tab === 'cerradas' && <div className="card"><div className="muted">Tiempo promedio en mesa</div><div className="kpi">{closed.length ? Math.round(closed.reduce((x, a) => x + minutes(a.openedAt, a.closedAt), 0) / closed.length) : 0} min</div></div>}
      </div>

      <div className="card scroll">
        <table className="oneline">
          <thead><tr><th>Mesa</th><th className="wide">Cuenta</th><th>Estado</th><th>{tab === 'abiertas' ? 'Abierta' : 'Cerrada'}</th><th className="wide">{tab === 'abiertas' ? 'Abrió' : 'Cerró'}</th><th className="num wide">Duración</th><th className="num">Total</th></tr></thead>
          <tbody>
            {list.map((a) => {
              const t = accountTotals(a, s.convenios, s.settings.taxRate)
              const voided = isVoid(a)
              return (
                // toda la fila abre el detalle; el botón de la mesa es para teclado y lector de pantalla
                <tr key={a.id} onClick={() => go('cuenta', a.id)}>
                  <td><button className="link">{s.tables.find((x) => x.id === a.tableId)?.name ?? '?'}</button></td>
                  <td className="wide">{a.label}</td>
                  <td>
                    {a.status === 'open' && (t.pending ? <span className="pill warn">{t.pending} sin enviar</span> : <span className="pill gold">abierta</span>)}
                    {a.status !== 'open' && <span className={`pill ${voided ? 'bad' : 'ok'}`}>{voided ? 'anulada' : 'pagada'}</span>}
                  </td>
                  <td>{hhmm(a.closedAt ?? a.openedAt)}</td>
                  <td className="wide">{name(a.closedBy ?? a.openedBy)}</td>
                  <td className="num wide">{minutes(a.openedAt, a.closedAt)} min</td>
                  <td className="num">{money(t.total)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!list.length && <p className="muted">{tab === 'abiertas' ? 'No hay cuentas abiertas. Se abren tocando una mesa en el Salón.' : 'No hay cuentas cerradas ese día.'}</p>}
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
