import { useState } from 'react'
import { money } from '../logic.ts'
import { can, correctInvoice, invoiceTicket, print, proofUrl, saveProof, toast, useStore, useUi, voidInvoice } from '../store.ts'
import type { Invoice } from '../types.ts'
import { AuthPrompt, Modal, shrinkPhoto, VoidReasons } from '../ui.tsx'

export default function Facturacion() {
  const s = useStore()
  const { user } = useUi()
  const [kind, setKind] = useState<'' | 'POS' | 'FE'>('')
  const [q, setQ] = useState('')
  const [voiding, setVoiding] = useState<string>()
  const [correcting, setCorrecting] = useState<Invoice>()
  const [proof, setProof] = useState<{ accountId: string; url: string | null }>()
  const name = (id: string) => s.users.find((u) => u.id === id)?.name ?? '–'
  const openProof = async (accountId: string) => { const url = await proofUrl(accountId); if (url !== undefined) setProof({ accountId, url }) }
  const closeProof = () => { if (proof?.url) URL.revokeObjectURL(proof.url); setProof(undefined) }
  const attach = async (file?: File) => {
    if (!file || !proof) return
    const image = await shrinkPhoto(file).catch(() => undefined)
    if (!image) return toast('No se pudo leer la foto', 'error')
    saveProof(proof.accountId, image)
    setProof({ ...proof, url: `data:image/jpeg;base64,${image}` })
  }
  const list = [...s.invoices].reverse().filter((i) => (!kind || i.kind === kind) && (!q || `${i.number} ${i.customer?.name ?? ''} ${i.customer?.doc ?? ''}`.toLowerCase().includes(q.toLowerCase()))).slice(0, 200)

  return (
    <div className="stack">
      <h1>Facturación</h1>
      <div className="card muted">
        Cada venta genera su documento electrónico: <b>tiquete POS</b> para consumidor final o <b>factura electrónica</b> cuando el cliente da NIT/cédula y correo.
        En el demo el envío a la DIAN y el correo son simulados; quedan guardados aquí como constancia. Resolución, prefijo y NIT en Ajustes.
      </div>
      <div className="row">
        <input className="grow" placeholder="Buscar número, cliente o documento…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="">Todos</option><option value="POS">Tiquete POS</option><option value="FE">Factura electrónica</option></select>
      </div>
      <div className="card scroll">
        <table>
          <thead><tr><th>Número</th><th>Fecha</th><th>Tipo</th><th>Cliente</th><th>Mesa</th><th className="num">Total</th><th /></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id} style={{ opacity: i.voided ? 0.5 : 1 }}>
                <td>{i.number} {i.voided && <span className="pill bad">anulada</span>}
                  <VoidReasons accountId={i.accountId} />
                  {i.corrections?.map((c) => <div key={c.at} className="muted" style={{ fontSize: '.85rem' }}>Precio corregido, antes {money(c.total)}: <b>{c.reason}</b><br />Pidió {name(c.requestedBy)} · autorizó {name(c.by)}</div>)}
                </td>
                <td>{new Date(i.at).toLocaleString('es-CO')}</td>
                <td><span className={`pill ${i.kind === 'FE' ? 'gold' : ''}`}>{i.kind === 'FE' ? 'Electrónica' : 'POS'}</span></td>
                <td>{i.customer ? <>{i.customer.name}<br /><span className="muted">{i.customer.docType} {i.customer.doc} · {i.customer.email}</span></> : <span className="muted">Consumidor final</span>}</td>
                <td>{i.tableName}</td>
                <td className="num">{money(i.total)}</td>
                <td className="row">
                  <button className="sm" onClick={() => print(invoiceTicket(i))}>Ver / imprimir</button>
                  {i.payments.some((p) => /transfer/i.test(p.method)) && <button className="sm" onClick={() => openProof(i.accountId)}>Comprobante</button>}
                  {i.customer && <button className="sm" onClick={() => toast(`Reenviada a ${i.customer!.email} (simulado)`)}>Reenviar</button>}
                  {!i.voided && i.number !== 'PROVISIONAL' && <button className="sm" onClick={() => setCorrecting(i)}>Corregir precio</button>}
                  {!i.voided && can(user?.role, 'anular') && <button className="sm danger" onClick={() => setVoiding(i.id)}>Anular</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {proof && (
        <Modal title="Comprobante de la transferencia" onClose={closeProof}>
          {proof.url ? <img src={proof.url} alt="Comprobante de la transferencia" style={{ width: '100%' }} /> : (
            <label className="stack">Esta venta no tiene foto. Tómala ahora o elige una de la galería:
              <input type="file" accept="image/*" aria-label="Subir comprobante" onChange={(e) => attach(e.target.files?.[0])} />
            </label>
          )}
        </Modal>
      )}
      {correcting && <CorrectForm invoice={correcting} onClose={() => setCorrecting(undefined)} />}
      {voiding && <AuthPrompt title="Anular factura (nota crédito)" onClose={() => setVoiding(undefined)} onOk={async (reason, pin) => { await voidInvoice(voiding, reason, pin); toast('Factura anulada') }} />}
    </div>
  )
}

/** Corrige precios de una factura ya cobrada. Pide motivo (y PIN, si quien lo hace no puede anular) y deja constancia. */
function CorrectForm({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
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
