import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { accountTotals, cashSummary, money } from '../logic.ts'
import { can, closeCashSession, openCash, openCashSession, print, reopenCashSession, toast, useStore, useUi } from '../store.ts'
import { InvoiceNumber, Modal, PayIcon } from '../ui.tsx'
import type { CashSession } from '../types.ts'
import type { Go } from '../App.tsx'
import { hhmm } from './Cuenta.tsx'

export default function Caja({ closingId, go }: { closingId?: string; go: Go }) {
  const s = useStore()
  const { user } = useUi()
  const cash = openCash()
  const [base, setBase] = useState('')
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const name = (id?: string) => s.users.find((u) => u.id === id)?.name ?? '–'

  const history = [...s.cashSessions].filter((c) => c.closedAt).reverse()
  const closing = history.find((c) => c.id === closingId)

  // una caja por día: la de hoy, si ya se cerró, se reabre; nunca se abre otra
  const todays = [...s.cashSessions].reverse().find((c) => new Date(c.openedAt).toDateString() === new Date().toDateString())
  const tryOpen = () => todays ? toast('Hoy ya se abrió y cerró la caja: no se puede abrir otra el mismo día', 'error') : openCashSession(Math.round(+base))

  if (closing) return <Closing session={closing} go={go} />

  if (!cash && todays) return (
    <div className="stack" style={{ maxWidth: 800 }}>
      <h1>Caja cerrada</h1>
      <div className="alert danger stack" role="alert">
        <strong><TriangleAlert size={20} style={{ verticalAlign: '-3px' }} /> No se puede abrir otra caja hoy</strong>
        <span>La caja de hoy se abrió a las {new Date(todays.openedAt).toLocaleTimeString('es-CO', { timeStyle: 'short' })} con {money(todays.base)} y ya se cerró. Solo se permite una caja por día.</span>
        {can(user?.role, 'ajustes')
          ? <><span>Si se cerró por error, reábrela: conserva su base y sus ventas.</span><button className="primary" style={{ justifySelf: 'start' }} onClick={reopenCashSession}>Reabrir la caja de hoy</button></>
          : <span>Si se cerró por error, pide a un administrador que la reabra.</span>}
      </div>
      <History />
    </div>
  )

  if (!cash) return (
    <div className="stack" style={{ maxWidth: 800 }}>
      <h1>Abrir caja</h1>
      <div className="card stack">
        <label className="stack">Base de apertura (COP)<input type="number" min={0} autoFocus value={base} onChange={(e) => setBase(e.target.value)} placeholder="200000" /></label>
        <button className="primary" disabled={base === '' || +base < 0} onClick={tryOpen}>Abrir caja con {money(+base || 0)}</button>
      </div>
      <History />
    </div>
  )

  const sum = cashSummary(cash.id, cash.base, s.invoices)
  const c = counted === '' ? undefined : Math.round(+counted)
  const diff = c === undefined ? 0 : c - sum.expectedCash
  const baseMissing = c !== undefined && c < cash.base
  const openAccounts = s.accounts.filter((a) => a.status === 'open' && a.lines.length)

  const close = async () => {
    if (!(await closeCashSession(c!, note))) return
    print({
      title: 'CIERRE DE CAJA',
      subtitle: `${s.settings.businessName}\n${new Date().toLocaleString('es-CO')}`,
      lines: [
        { left: 'Apertura', right: new Date(cash.openedAt).toLocaleTimeString('es-CO') },
        { left: 'Base', right: money(cash.base), bold: true },
        { left: `Ventas (${sum.count} facturas)`, right: money(sum.sales) },
        ...Object.entries(sum.byMethod).map(([m, v]) => ({ left: `  ${m}`, right: money(v) })),
        { left: 'Efectivo esperado', right: money(sum.expectedCash) },
        { left: 'Efectivo contado', right: money(c!), bold: true },
        { left: diff === 0 ? 'Cuadre exacto' : diff < 0 ? 'FALTANTE' : 'SOBRANTE', right: money(Math.abs(diff)), bold: true },
        ...(baseMissing ? [{ left: '*** BASE INCOMPLETA ***', bold: true }] : []),
      ],
      footer: [`Abrió: ${name(cash.openedBy)}`, `Cerró: ${user?.name ?? ''}`, ...(note ? [`Nota: ${note}`] : [])],
    })
    setConfirming(false); setCounted(''); setNote('')
  }

  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <h1>Caja</h1>
      <div className="grid" style={{ '--min': '180px' } as React.CSSProperties}>
        <div className="card"><div className="muted">Base</div><div className="kpi">{money(cash.base)}</div></div>
        <div className="card"><div className="muted">Ventas del turno</div><div className="kpi">{money(sum.sales)}</div><div className="muted">{sum.count} facturas</div></div>
        <div className="card"><div className="muted">Efectivo esperado</div><div className="kpi">{money(sum.expectedCash)}</div><div className="muted">base + ventas en efectivo</div></div>
      </div>
      <div className="card">
        <h3>Por método de pago</h3>
        <table><tbody>{Object.entries(sum.byMethod).map(([m, v]) => <tr key={m}><td>{m}</td><td className="num">{money(v)}</td></tr>)}</tbody></table>
        {!Object.keys(sum.byMethod).length && <p className="muted">Aún no hay ventas en este turno.</p>}
      </div>
      <div className="card muted"><h3>Cierre de datáfonos</h3>Pendiente. Por ahora se cuadra el total de tarjetas contra el voucher de cierre del datáfono.</div>

      <div className="card stack">
        <h2>Cerrar caja</h2>
        <p className="muted">Abierta por {name(cash.openedBy)} a las {new Date(cash.openedAt).toLocaleTimeString('es-CO')}. Recuerda: la base de {money(cash.base)} debe quedar en la caja.</p>
        {openAccounts.length > 0 && <div className="alert"><strong>Hay {openAccounts.length} cuenta(s) abiertas.</strong> Cóbralas o anúlalas antes de cerrar.</div>}
        <label className="stack">Efectivo contado en caja (incluye la base)<input type="number" min={0} value={counted} onChange={(e) => setCounted(e.target.value)} /></label>
        {baseMissing && <div className="alert danger" role="alert"><strong><TriangleAlert size={20} style={{ verticalAlign: '-3px' }} /> ¡LA BASE NO ESTÁ COMPLETA!</strong><br />Contaste {money(c!)} y la base es {money(cash.base)}. Algo está mal: revisa antes de cerrar.</div>}
        {c !== undefined && !baseMissing && diff !== 0 && <div className="alert"><strong>{diff < 0 ? 'Faltante' : 'Sobrante'} de {money(Math.abs(diff))}</strong> frente al efectivo esperado.</div>}
        {c !== undefined && diff === 0 && <span className="pill ok">Cuadre exacto</span>}
        <input placeholder="Nota del cierre (opcional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="primary" disabled={c === undefined || openAccounts.length > 0} onClick={() => setConfirming(true)}>Cerrar caja e imprimir</button>
      </div>
      {confirming && (
        <Modal title="Confirmar cierre" onClose={() => setConfirming(false)}>
          <div className="stack">
            {(baseMissing || diff !== 0) && <div className="alert"><strong>El cierre tiene diferencias.</strong> Quedará registrado en los reportes.</div>}
            <button className="primary" onClick={close}>Sí, cerrar caja</button>
          </div>
        </Modal>
      )}
      <History />
    </div>
  )

  function History() {
    return (
      <div className="card scroll">
        <h3>Cierres anteriores</h3>
        <p className="muted">Toca un cierre para ver sus cuentas.</p>
        <table className="oneline">
          <thead><tr><th>Fecha</th><th className="num wide">Base</th><th className="num">Ventas</th><th className="num wide">Esperado</th><th className="num">Contado</th><th className="num">Diferencia</th></tr></thead>
          <tbody>
            {history.map((h) => {
              const x = cashSummary(h.id, h.base, s.invoices)
              const d = (h.countedCash ?? 0) - x.expectedCash
              return <tr key={h.id} onClick={() => go('caja', h.id)}><td><button className="link">{new Date(h.openedAt).toLocaleDateString('es-CO')}</button></td><td className="num wide">{money(h.base)}</td><td className="num">{money(x.sales)}</td><td className="num wide">{money(x.expectedCash)}</td><td className="num">{money(h.countedCash ?? 0)}</td><td className={`num ${d < 0 ? 'bad-text' : ''}`}>{money(d)}</td></tr>
            })}
          </tbody>
        </table>
      </div>
    )
  }
}

/** Un cierre: cómo cuadró y las cuentas que se cobraron o anularon en esa caja. */
function Closing({ session: c, go }: { session: CashSession; go: Go }) {
  const s = useStore()
  const name = (id?: string) => s.users.find((u) => u.id === id)?.name ?? '–'
  const when = (iso: string) => new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })
  const sum = cashSummary(c.id, c.base, s.invoices)
  const diff = (c.countedCash ?? 0) - sum.expectedCash
  const rows = [
    ...s.invoices.filter((i) => i.cashSessionId === c.id).map((i) => ({ id: i.accountId, number: i.number, table: i.tableName, at: i.at, lines: i.lines, payments: i.payments, total: i.total, voided: i.voided })),
    // las anuladas antes de cobrar no tienen factura: son de esta caja por la hora
    ...s.accounts.filter((a) => a.status === 'void' && a.lines.length && a.closedAt! >= c.openedAt && a.closedAt! <= c.closedAt!)
      .map((a) => ({ id: a.id, number: undefined, table: s.tables.find((t) => t.id === a.tableId)?.name ?? '?', at: a.closedAt!, lines: a.lines, payments: [], total: accountTotals(a, s.convenios, s.settings.taxRate).total, voided: true })),
  ].sort((x, y) => y.at.localeCompare(x.at))
  const Kpi = ({ label, value, bad }: { label: string; value: number; bad?: boolean }) => <div className="card"><div className="muted">{label}</div><div className={`kpi ${bad ? 'bad-text' : ''}`}>{money(value)}</div></div>

  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <div className="row"><button className="ghost" onClick={() => go('caja')}>← Caja</button><h1 style={{ margin: 0 }}>Cierre del {new Date(c.openedAt).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' })}</h1></div>
      <p className="muted" style={{ margin: 0 }}>Abrió {name(c.openedBy)} · {when(c.openedAt)}<br />Cerró {name(c.closedBy)} · {when(c.closedAt!)}{c.note && <><br />Nota: {c.note}</>}</p>
      <div className="grid closing">
        <Kpi label="Ventas" value={sum.sales} />
        <Kpi label="Base" value={c.base} />
        <Kpi label="Efectivo esperado" value={sum.expectedCash} />
        <Kpi label="Efectivo contado" value={c.countedCash ?? 0} />
        <Kpi label="Diferencia" value={diff} bad={diff < 0} />
      </div>
      <div className="card row">{Object.entries(sum.byMethod).map(([m, v]) => <span key={m} className="row grow"><span aria-hidden><PayIcon method={m} size={26} /></span>{m}<b>{money(v)}</b></span>)}{!sum.sales && <span className="muted">Sin ventas en esta caja.</span>}</div>
      <div className="card scroll">
        <h3>Cuentas ({rows.length})</h3>
        <table className="oneline">
          <thead><tr><th>Mesa</th><th>Hora</th><th className="wide">Productos</th><th>Pago</th><th className="num">Total</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} onClick={() => go('cuenta', r.id, c.id)}>
                <td><button className="link">{r.table}</button><InvoiceNumber number={r.number} /></td>
                <td>{hhmm(r.at)}</td>
                <td className="wide products">{r.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}</td>
                <td>{r.voided ? <span className="pill bad">anulada</span> : [...new Set(r.payments.map((p) => p.method))].map((m) => <PayIcon key={m} method={m} />)}</td>
                <td className="num">{money(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
