import { useState } from 'react'
import { accountTotals, money } from '../logic.ts'
import { useStore } from '../store.ts'
import type { Account } from '../types.ts'
import type { Go } from '../App.tsx'
import { hhmm, minutes } from './Cuenta.tsx'

// Al volver de un detalle se sigue en la misma pestaña y día (sin día = hoy).
const last: { tab: 'abiertas' | 'cerradas'; day?: string } = { tab: 'abiertas' }

export default function Cuentas({ go }: { go: Go }) {
  const s = useStore()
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

  return (
    <div className="stack">
      <div className="row spread">
        <div><h1>Cuentas</h1><p className="muted" style={{ margin: 0 }}>Seguimiento de cada cuenta: cuándo se abrió, cuándo se envió y cuándo se cerró.</p></div>
        <div className="row">
          <div className="seg">
            <button aria-pressed={tab === 'abiertas'} onClick={() => setTab('abiertas')}>Abiertas ({open.length})</button>
            <button aria-pressed={tab === 'cerradas'} onClick={() => setTab('cerradas')}>Cerradas</button>
          </div>
          {tab === 'cerradas' && <input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Día" />}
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
    </div>
  )
}
