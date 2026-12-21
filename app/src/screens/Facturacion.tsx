import { useState } from 'react'
import { Ban, Mail, Paperclip, Pencil, Printer, type LucideIcon } from 'lucide-react'
import { fold, money } from '../logic.ts'
import { can, correctInvoice, invoiceTicket, print, toast, useStore, useUi, voidInvoice } from '../store.ts'
import type { Invoice } from '../types.ts'
import { AuthPrompt, Modal, Proof, VoidReasons } from '../ui.tsx'

const Action = ({ icon: I, label, danger, onClick }: { icon: LucideIcon; label: string; danger?: boolean; onClick: () => void }) => (
  <button className={`icon ${danger ? 'danger' : ''}`} aria-label={label} title={label} onClick={onClick}><I size={18} aria-hidden /></button>
)

/** Correcciones de precio de una factura: cuánto valía antes, por qué, quién la pidió y quién la autorizó. */
export function Corrections({ invoice }: { invoice: Invoice }) {
  const { users } = useStore()
  const name = (id: string) => users.find((u) => u.id === id)?.name ?? '–'
  return invoice.corrections?.map((c) => <div key={c.at} className="muted" style={{ fontSize: '.85rem' }}>Precio corregido, antes {money(c.total)}: <b>{c.reason}</b><br />Pidió {name(c.requestedBy)} · autorizó {name(c.by)}</div>)
}

export default function Facturacion() {
  const s = useStore()
  const { user } = useUi()
  const [kind, setKind] = useState<'' | 'POS' | 'FE'>('')
  const [q, setQ] = useState('')
  const [voiding, setVoiding] = useState<string>()
  const [correcting, setCorrecting] = useState<Invoice>()
  const [proof, setProof] = useState<string>() // id de la cuenta
  const [day, setDay] = useState('') // '' = todos
  // cada palabra debe estar en alguna parte: "m3 gatorade" o "corozo 16000" encuentran la venta sin saber su número
  const words = fold(q).split(/\s+/).filter(Boolean)
  const text = (i: Invoice) => fold([i.number, i.tableName, i.total, ...i.lines.map((l) => l.name), i.customer?.name, i.customer?.doc].join(' '))
  const list = [...s.invoices].reverse().filter((i) => (!kind || i.kind === kind) && (!day || new Date(i.at).toLocaleDateString('en-CA') === day) && words.every((w) => text(i).includes(w))).slice(0, 200)

  return (
    <div className="stack">
      <h1>Facturación</h1>
      <div className="row">
        <input type="search" className="grow search" aria-label="Buscar factura" placeholder="Número, producto, mesa, valor o cliente…" value={q} onChange={(e) => setQ(e.target.value)} />
        <input type="date" aria-label="Día" value={day} onChange={(e) => setDay(e.target.value)} />
        {day && <button className="sm" onClick={() => setDay('')}>Todos los días</button>}
        <select aria-label="Tipo de documento" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="">Todos</option><option value="POS">Tiquete POS</option><option value="FE">Factura electrónica</option></select>
      </div>
      <div className="card scroll">
        <table className="invoices">
          <thead><tr><th>Número</th><th>Fecha</th><th>Detalle</th><th className="num">Total</th><th /></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id} style={{ opacity: i.voided ? 0.5 : 1 }}>
                <td>{i.number} {i.voided && <span className="pill bad">anulada</span>}
                  <VoidReasons accountId={i.accountId} />
                  <Corrections invoice={i} />
                </td>
                <td>{new Date(i.at).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · {i.tableName}</td>
                <td className="client">{i.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}{i.customer && <><br />{i.customer.name} <span className="pill gold">electrónica</span><br /><span className="muted">{i.customer.docType} {i.customer.doc} · {i.customer.email}</span></>}</td>
                <td className="num">{money(i.total)}</td>
                <td><div className="actions">
                  <Action icon={Printer} label="Ver / imprimir" onClick={() => print(invoiceTicket(i))} />
                  {i.payments.some((p) => /transfer/i.test(p.method)) && <Action icon={Paperclip} label="Comprobante" onClick={() => setProof(i.accountId)} />}
                  {i.customer && <Action icon={Mail} label="Reenviar" onClick={() => toast(`Reenviada a ${i.customer!.email} (simulado)`)} />}
                  {!i.voided && i.number !== 'PROVISIONAL' && <Action icon={Pencil} label="Corregir precio" onClick={() => setCorrecting(i)} />}
                  {!i.voided && can(user?.role, 'anular') && <Action icon={Ban} label="Anular" danger onClick={() => setVoiding(i.id)} />}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <p className="muted">Ninguna factura coincide con la búsqueda.</p>}
      </div>
      <p className="muted" style={{ fontSize: '.85rem' }}>
        Cada venta genera su documento electrónico: <b>tiquete POS</b> para consumidor final o <b>factura electrónica</b> cuando el cliente da NIT/cédula y correo.
        En el demo el envío a la DIAN y el correo son simulados; quedan guardados aquí como constancia. Resolución, prefijo y NIT en Ajustes.
      </p>
      {proof && <Modal title="Comprobante de la transferencia" onClose={() => setProof(undefined)}><Proof accountId={proof} /></Modal>}
      {correcting && <CorrectForm invoice={correcting} onClose={() => setCorrecting(undefined)} />}
      {voiding && <AuthPrompt title="Anular factura (nota crédito)" onClose={() => setVoiding(undefined)} onOk={async (reason, pin) => { await voidInvoice(voiding, reason, pin); toast('Factura anulada') }} />}
    </div>
  )
}

/** Corrige precios de una factura ya cobrada. Pide motivo (y PIN, si quien lo hace no puede anular) y deja constancia. */
export function CorrectForm({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const s = useStore()
  const { online } = useUi()
  const [prices, setPrices] = useState(invoice.lines.map((l) => l.price))
  const [amounts, setAmounts] = useState(invoice.payments.map((p) => p.amount))
  const gross = invoice.lines.reduce((x, l, i) => x + l.qty * prices[i], 0)
  const total = gross - (invoice.gross ? Math.round((gross * invoice.discount) / invoice.gross) : 0)
  const paidWith = amounts.length === 1 ? [total] : amounts // con un solo pago, el pago es el total
  const missing = total - paidWith.reduce((x, n) => x + n, 0)
  const setPrice = (i: number, v: number) => setPrices(prices.map((p, j) => (j === i ? Math.round(v) : p)))
  return (
    <AuthPrompt title={`Corregir precio · ${invoice.number}`} action="Guardar corrección" onClose={onClose} onOk={async (reason, pin) => {
      if (missing) throw new Error('Los pagos no suman el total nuevo')
      await correctInvoice(invoice.id, prices, paidWith, reason, pin)
      toast(online ? 'Precio corregido' : 'Sin conexión: se corrige al volver la red')
    }}>
      {invoice.lines.map((l, i) => {
        const menu = s.products.find((p) => p.id === l.productId)?.price
        return (
          <div key={i} className="row">
            <label className="stack grow">{l.qty} × {l.name}<input type="number" inputMode="numeric" min={0} value={prices[i]} onChange={(e) => setPrice(i, +e.target.value)} /></label>
            {menu !== undefined && menu !== prices[i] && <button className="sm" onClick={() => setPrice(i, menu)}>Usar el del menú: {money(menu)}</button>}
          </div>
        )
      })}
      <div className="row spread"><span>Total: antes {money(invoice.total)}</span><b>ahora {money(total)}</b></div>
      {amounts.length > 1 && invoice.payments.map((p, i) => (
        <label key={i} className="stack">Pago en {p.method}<input type="number" inputMode="numeric" min={0} value={amounts[i]} onChange={(e) => setAmounts(amounts.map((x, j) => (j === i ? Math.round(+e.target.value) : x)))} /></label>
      ))}
      {missing !== 0 && <p className="neon">{missing > 0 ? 'Faltan' : 'Sobran'} {money(Math.abs(missing))} en los pagos</p>}
      {s.cashSessions.find((c) => c.id === invoice.cashSessionId)?.closedAt && <div className="alert">La caja de esta venta ya se cerró: si cambia el efectivo, cambia también la diferencia de ese cierre.</div>}
    </AuthPrompt>
  )
}
