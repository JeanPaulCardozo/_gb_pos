import { useEffect, useRef, useState } from 'react'
import { Camera, CreditCard, Paperclip, Pencil, Printer, Split, Trash2, TriangleAlert, X, Zap } from 'lucide-react'
import { accountTotals, fold, money, paid, splitEven } from '../logic.ts'
import { can, addLine, closeEmpty, deleteAccount, moveLines, openAccount, openCash, openCashSession, pay, preBill, remaining, renameAccount, saveProof, sendOrder, setConvenio, toast, updatePending, useStore, useUi, voidAccount, voidLine } from '../store.ts'
import type { Customer, Payment, Product } from '../types.ts'
import { AuthPrompt, CatIcon, isPdf, Modal, PayIcon, Proof, readProof, VoidReasons } from '../ui.tsx'
import type { Go } from '../App.tsx'
import { CorrectForm, Corrections } from './Facturacion.tsx'

export const hhmm = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : '–')
export const minutes =(from: string, to?: string) => Math.round(((to ? +new Date(to) : Date.now()) - +new Date(from)) / 60000)

/** cashId: se llegó desde el detalle de ese cierre de caja, y allá se vuelve. */
export default function Cuenta({ accountId, cashId, go }: { accountId: string; cashId?: string; go: Go }) {
  const s = useStore()
  const { user } = useUi()
  const a = s.accounts.find((x) => x.id === accountId)
  const [cat, setCat] = useState(s.settings.categories[0])
  const [q, setQ] = useState('')
  const [voiding, setVoiding] = useState<string | 'all'>()
  const [splitting, setSplitting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [correcting, setCorrecting] = useState(false)
  const [paying, setPaying] = useState<false | 'normal' | 'quick'>(false)
  // una cuenta que se abrió y se dejó sin nada no debe dejar la mesa ocupada
  useEffect(() => () => closeEmpty(accountId), [accountId])

  if (!a) return <div className="stack"><p>La cuenta ya no existe.</p><button onClick={() => go('mesas')}>← Salón</button></div>
  const table = s.tables.find((t) => t.id === a.tableId)
  const t = accountTotals(a, s.convenios, s.settings.taxRate)
  const products = s.products.filter((p) => (q ? fold(p.name).includes(fold(q)) : p.category === cat))
  const isOpen = a.status === 'open'
  const invoice = s.invoices.find((i) => i.id === a.invoiceId)
  const voided = a.status === 'void' || !!invoice?.voided
  // la API aplica la misma regla: lo de una caja ya cerrada no se borra, porque descuadraría su cierre
  const cash = openCash()
  const inOpenCash = isOpen || (!!cash && (invoice ? invoice.cashSessionId === cash.id : a.closedAt! >= cash.openedAt))
  const active = a.lines.filter((l) => l.status !== 'void')
  const inAccount = (id: string) => active.filter((l) => l.productId === id).reduce((x, l) => x + l.qty, 0)
  const canSell = (p: Product) => p.available && remaining(p) > 0
  // Un toque = una unidad. Cantidad y comentario se ajustan en la línea pendiente.
  const add = (p: Product) => addLine(a.id, p, 1, '')
  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') setQ('')
    const first = products.find(canSell)
    if (e.key === 'Enter' && first && isOpen) { add(first); setQ('') }
  }
  const lastSent = a.lines.map((l) => l.sentAt).filter(Boolean).sort().at(-1)
  const userName = (id?: string) => s.users.find((u) => u.id === id)?.name ?? '–'

  return (
    <div className="stack">
      <div className="row spread">
        <div className="row">
          <button className="ghost" onClick={() => (cashId ? go('caja', cashId) : go(isOpen ? 'mesas' : 'cuentas'))}>← {cashId ? 'Cierre de caja' : isOpen ? 'Salón' : 'Cuentas'}</button>
          <h1 style={{ margin: 0 }}>Mesa {table?.name}</h1>
          <input aria-label="Nombre de la cuenta" value={a.label} onChange={(e) => renameAccount(a.id, e.target.value)} disabled={!isOpen} style={{ width: 160 }} />
          <span className={`pill ${isOpen ? 'gold' : voided ? 'bad' : 'ok'}`}>{isOpen ? 'Abierta' : voided ? 'Anulada' : 'Pagada'}</span>
        </div>
        {isOpen && active.length > 0 && <button className="sm" onClick={() => { const id = openAccount(a.tableId); if (id) go('cuenta', id) }}>+ Otra cuenta en esta mesa</button>}
      </div>

      <div className="timeline" aria-label="Seguimiento de la cuenta">
        {invoice && <span><small>Factura</small><b>{invoice.number}</b></span>}
        <span><small>Abierta</small>{hhmm(a.openedAt)} · {userName(a.openedBy)}</span>
        <span><small>Último envío</small>{hhmm(lastSent)}</span>
        <span><small>{a.status === 'void' ? 'Anulada' : 'Cerrada'}</small>{a.closedAt ? `${hhmm(a.closedAt)} · ${userName(a.closedBy)}` : '–'}</span>
        <span><small>Duración</small>{minutes(a.openedAt, a.closedAt)} min</span>
      </div>

      <div className={`order ${isOpen ? '' : 'closed'}`}>
        {isOpen && <section className="stack" aria-label="Productos">
          <input type="search" placeholder="Buscar producto (Enter agrega el primero)" aria-label="Buscar producto" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} />
          {!q && <div className="cats">{s.settings.categories.map((c) => <button key={c} className={c === cat ? 'active' : ''} onClick={() => setCat(c)}><CatIcon c={c} size={16} /> {c}</button>)}</div>}
          <div className="grid" style={{ '--min': '150px' } as React.CSSProperties}>
            {products.map((p) => {
              const left = remaining(p)
              const n = inAccount(p.id)
              return (
                <button key={p.id} className={`prod ${canSell(p) ? '' : 'off'}`} disabled={!isOpen || !canSell(p)} onClick={() => add(p)}
                  aria-label={`${p.name}, ${money(p.price)}${n ? `, ${n} en la cuenta` : ''}`}>
                  {/* key={n}: la animación se repite en cada toque, así se nota que sí se agregó */}
                  {n > 0 && <span key={n} className="in-acc" aria-hidden>{n}</span>}
                  <span className="ico"><CatIcon c={p.category} size={26} /></span><b>{p.name}</b><span className="price">{money(p.price)}</span>
                  {!p.available ? <span className="pill bad">Agotado</span> : p.count != null && <span className={`pill ${left <= 3 ? 'warn' : ''}`}>{left <= 0 ? 'Sin unidades' : `Quedan ${left}`}</span>}
                </button>
              )
            })}
          </div>
          {q && !products.length && <p className="muted">Ningún producto coincide con "{q}".</p>}
        </section>}

        <aside id="detalle" className="card stack" aria-label="Cuenta">
          <div>
            {a.lines.length === 0 && <p className="muted">Sin productos. Toca uno para agregarlo.</p>}
            {a.lines.map((l) => (
              <div key={l.id} className={`line ${l.status === 'void' ? 'void' : ''}`}>
                <span>
                  {l.status === 'pending' ? (
                    <span className="qty">
                      <button onClick={() => updatePending(a.id, l.id, { qty: l.qty - 1 })} aria-label="Quitar uno">−</button>
                      {l.qty}
                      <button onClick={() => updatePending(a.id, l.id, { qty: l.qty + 1 })} aria-label="Agregar uno">+</button>
                    </span>
                  ) : <b>{l.qty} ×</b>} {l.name}
                  {l.status === 'pending' ? <span className="pill warn"> sin enviar</span> : l.sentAt && <span className="muted" style={{ fontSize: '.75rem' }}> · enviado {hhmm(l.sentAt)}</span>}
                </span>
                <span className="num">{money(l.price * l.qty)}</span>
                {l.status === 'pending'
                  ? <input placeholder="Comentario (sin azúcar, leche de avena…)" value={l.comment} onChange={(e) => updatePending(a.id, l.id, { comment: e.target.value })} style={{ gridColumn: '1 / -1', fontSize: '.85rem' }} />
                  : l.comment && <span className="muted" style={{ gridColumn: '1 / -1', fontSize: '.85rem' }}>» {l.comment}</span>}
                {l.status === 'sent' && isOpen && <button className="sm danger" style={{ justifySelf: 'start' }} onClick={() => setVoiding(l.id)}>Anular</button>}
              </div>
            ))}
          </div>

          <VoidReasons accountId={a.id} />
          {invoice && <Corrections invoice={invoice} />}

          <label className="row">Convenio
            <select className="grow" value={a.convenioId ?? ''} disabled={!isOpen} onChange={(e) => setConvenio(a.id, e.target.value || undefined)}>
              <option value="">Ninguno</option>
              {s.convenios.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name} (−{c.discountPct}%)</option>)}
            </select>
          </label>

          <div className="stack" style={{ gap: '.2rem' }}>
            {t.discount > 0 && <div className="row spread muted"><span>Subtotal</span><span>{money(t.gross)}</span></div>}
            {t.discount > 0 && <div className="row spread muted"><span>Descuento convenio</span><span>−{money(t.discount)}</span></div>}
            <div className="row spread"><b>Total</b><span className="kpi total">{money(t.total)}</span></div>
            <div className="row spread muted" style={{ fontSize: '.8rem' }}><span>{s.settings.taxName} {s.settings.taxRate}% incluido</span><span>{money(t.tax)}</span></div>
          </div>

          {invoice && (
            <div className="stack" style={{ gap: '.2rem' }} role="group" aria-label="Pago">
              {invoice.payments.map((p, i) => (
                <div key={i}>
                  <div className="row spread"><span>Pagó en <b>{p.method}</b></span><span>{money(p.amount)}</span></div>
                  {p.method === 'Efectivo' && (p.received === undefined
                    ? <div className="muted" style={{ fontSize: '.85rem' }}>No se anotó con cuánto pagó</div>
                    : <div className="row spread muted" style={{ fontSize: '.85rem' }}><span>Recibido {money(p.received)}</span><span>Cambio {money(Math.max(0, p.received - p.amount))}</span></div>)}
                </div>
              ))}
              {can(user?.role, 'facturacion') && invoice.payments.some((p) => /transfer/i.test(p.method)) && <Proof accountId={a.id} />}
            </div>
          )}

          {isOpen && <>
            {t.pending > 0 && <button className="primary" onClick={() => sendOrder(a.id)}>Enviar pedido ({t.pending})</button>}
            {t.pending > 0 && can(user?.role, 'cobrar') && <button className="primary" onClick={() => { sendOrder(a.id, false); setPaying('quick') }}><Zap size={18} /> Cobrar ya, sin comanda</button>}
            {can(user?.role, 'cobrar') && active.length > 0 && (
              <button className={t.pending ? '' : 'primary'} disabled={!!t.pending} title={t.pending ? 'Envía los pendientes antes de cobrar' : ''} onClick={() => setPaying('normal')}><CreditCard size={18} /> Cobrar y cerrar cuenta</button>
            )}
            <div className="row">
              <button className="grow" disabled={!active.length} onClick={() => preBill(a.id)}><Printer size={18} /> Precuenta</button>
              <button className="grow" disabled={active.length < 2} onClick={() => setSplitting(true)}>Separar cuenta</button>
            </div>
            {active.length === 0
              ? <button className="sm" onClick={() => { closeEmpty(a.id); go('mesas') }}>Cerrar cuenta vacía y liberar mesa</button>
              : <button className="danger sm" onClick={() => setVoiding('all')}>Anular cuenta completa</button>}
          </>}
          {invoice && !voided && invoice.number !== 'PROVISIONAL' && can(user?.role, 'facturacion') && <button onClick={() => setCorrecting(true)}><Pencil size={18} aria-hidden /> Corregir precio</button>}
          {!isOpen && active.length > 0 && <button onClick={() => preBill(a.id)}><Printer size={18} /> Reimprimir detalle</button>}
          {can(user?.role, 'ajustes') && a.lines.length > 0 && inOpenCash && <button className="ghost danger sm" onClick={() => setDeleting(true)}><Trash2 size={16} aria-hidden /> Eliminar cuenta</button>}
        </aside>
      </div>

      {/* En tablet y celular el detalle queda debajo de los productos: esta barra deja enviar sin bajar */}
      {isOpen && active.length > 0 && (
        <div className="order-bar">
          <a href="#detalle" className="grow"><small>{active.reduce((x, l) => x + l.qty, 0)} productos · ver cuenta</small><b>{money(t.total)}</b></a>
          {t.pending > 0 && <button className="primary" onClick={() => sendOrder(a.id)}>Enviar ({t.pending})</button>}
          {t.pending > 0 && can(user?.role, 'cobrar') && <button className="primary" aria-label="Cobrar ya, sin comanda" onClick={() => { sendOrder(a.id, false); setPaying('quick') }}><Zap size={18} aria-hidden /> Cobrar ya</button>}
        </div>
      )}

      {voiding && <AuthPrompt title={voiding === 'all' ? 'Anular cuenta' : 'Anular producto'} onClose={() => setVoiding(undefined)}
        onOk={async (reason, pin) => { if (voiding === 'all') { await voidAccount(a.id, reason, pin); go('mesas') } else await voidLine(a.id, voiding, reason, pin); toast('Anulación registrada') }} />}
      {deleting && (
        <Modal title="¿Eliminar esta cuenta?" onClose={() => setDeleting(false)}>
          <div className="stack">
            <p>Mesa {table?.name} · {a.label} · {money(t.total)}. Se borra por completo, con su factura, y los insumos vuelven al inventario. No se puede deshacer.</p>
            <p className="muted">Úsalo solo para pruebas. Si la venta fue real, anúlala: así queda el registro.</p>
            <div className="row">
              <button className="danger" onClick={async () => { if (await deleteAccount(a.id)) { toast('Cuenta eliminada'); go('cuentas') } else setDeleting(false) }}>Sí, eliminar</button>
              <button onClick={() => setDeleting(false)}>Cancelar</button>
            </div>
          </div>
        </Modal>
      )}
      {correcting && invoice && <CorrectForm invoice={invoice} onClose={() => setCorrecting(false)} />}
      {splitting && <SplitModal accountId={a.id} onClose={() => setSplitting(false)} onDone={(id) => { setSplitting(false); go('cuenta', id) }} />}
      {paying && <PayModal accountId={a.id} total={t.total} quick={paying === 'quick'} onClose={() => setPaying(false)} onPaid={() => { setPaying(false); toast(`Mesa ${table?.name}: cuenta cerrada`); go('mesas') }} />}
    </div>
  )
}

function SplitModal({ accountId, onClose, onDone }: { accountId: string; onClose: () => void; onDone: (newId: string) => void }) {
  const a = useStore().accounts.find((x) => x.id === accountId)!
  const [ids, setIds] = useState<string[]>([])
  const lines = a.lines.filter((l) => l.status !== 'void')
  return (
    <Modal title="Separar en otra cuenta" onClose={onClose}>
      <div className="stack">
        <p className="muted">Marca lo que va a la cuenta nueva de la misma mesa.</p>
        {lines.map((l) => (
          <label key={l.id} className="row">
            <input type="checkbox" checked={ids.includes(l.id)} onChange={(e) => setIds(e.target.checked ? [...ids, l.id] : ids.filter((x) => x !== l.id))} />
            <span className="grow">{l.qty} × {l.name}</span><span>{money(l.qty * l.price)}</span>
          </label>
        ))}
        <button className="primary" disabled={!ids.length || ids.length === lines.length} onClick={() => onDone(moveLines(accountId, ids))}>Crear cuenta nueva</button>
      </div>
    </Modal>
  )
}

/** Billetes con que suele pagar el cliente: los primeros redondeos por encima de lo que debe. */
const bills = (due: number) => [...new Set([10000, 20000, 50000, 100000].map((b) => Math.ceil(due / b) * b))].filter((v) => v > due).slice(0, 3)

function PayModal({ accountId, total, quick, onClose, onPaid }: { accountId: string; total: number; quick: boolean; onClose: () => void; onPaid: () => void }) {
  const { settings, accounts, tables } = useStore()
  const { user } = useUi()
  const account = accounts.find((a) => a.id === accountId)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [splitting, setSplitting] = useState(false)
  // la confirmación ignora toques por un instante: un doble toque en Cobrar no la aprueba sin leerla
  const [armed, setArmed] = useState(false)
  useEffect(() => { setArmed(false); if (!confirming) return; const t = setTimeout(() => setArmed(true), 450); return () => clearTimeout(t) }, [confirming])
  const methods = settings.paymentMethods
  const [payments, setPayments] = useState<Payment[]>([{ method: '', amount: total }]) // sin método: quien cobra lo elige siempre
  const [received, setReceived] = useState(0)
  const [fe, setFe] = useState(false)
  const [cust, setCust] = useState<Customer>({ docType: 'NIT', doc: '', name: '', email: '' })
  const [base, setBase] = useState('')
  const [photo, setPhoto] = useState<string>()
  const camera = useRef<HTMLInputElement>(null)
  const archive = useRef<HTMLInputElement>(null)
  const pick = async (f?: File) => { const data = f && await readProof(f); if (data) setPhoto(data) }
  const transfer = payments.some((p) => /transfer/i.test(p.method))
  const sum = paid(payments)
  const cashDue = payments.filter((p) => p.method === 'Efectivo').reduce((x, p) => x + p.amount, 0)
  const setP = (i: number, patch: Partial<Payment>) => setPayments(payments.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  const feOk = !fe || (cust.doc.trim() && cust.name.trim() && /\S+@\S+\.\S+/.test(cust.email))

  // Con el cliente esperando, abrir la caja aquí evita salir de la cuenta y volver.
  if (!openCash()) return (
    <Modal title="Cobrar" onClose={onClose}>
      <div className="stack">
        <div className="alert"><strong>La caja está cerrada.</strong> {can(user?.role, 'caja') ? 'Ábrela con el valor de la base y sigue cobrando.' : 'Pide a quien maneja la caja que la abra.'}</div>
        {can(user?.role, 'caja') && <>
          <label className="stack">Base de apertura (COP)<input type="number" inputMode="numeric" min={0} value={base} onChange={(e) => setBase(e.target.value)} /></label>
          <button className="primary" disabled={base === '' || +base < 0} onClick={() => openCashSession(Math.round(+base))}>Abrir caja con {money(+base || 0)}</button>
        </>}
      </div>
    </Modal>
  )

  // lo recibido se guarda en el primer pago en efectivo, descontando los demás: así received − amount es el cambio de toda la venta
  const cashAt = payments.findIndex((p) => p.method === 'Efectivo' && p.amount > 0)
  const withCash = received < cashDue ? payments : payments.map((p, i) => (i === cashAt ? { ...p, received: received - (cashDue - p.amount) } : p))
  const unchosen = payments.some((p) => p.amount > 0 && !p.method)
  const short = received > 0 && received < cashDue
  const submit = async () => { setBusy(true); if (await pay(accountId, withCash, fe ? cust : undefined, !quick)) { if (photo && transfer) saveProof(accountId, photo); onPaid() } else setBusy(false) }

  // último vistazo antes de cerrar: una cuenta cobrada con el método equivocado descuadra la caja
  if (confirming) return (
    <Modal title="¿Cerrar esta cuenta?" onClose={() => !busy && setConfirming(false)}>
      <div className="stack">
        <div className="alert danger" role="alert"><strong><TriangleAlert size={20} aria-hidden style={{ verticalAlign: '-3px' }} /> Revisa el tipo de pago</strong><br />Al confirmar se cierra la cuenta y ya no se puede cambiar cómo se pagó.</div>
        <div className="row spread"><span>Mesa {tables.find((x) => x.id === account?.tableId)?.name} · {account?.label}</span><span className="kpi">{money(total)}</span></div>
        {payments.filter((p) => p.amount > 0).map((p, i) => (
          <div key={i} className="pay-check"><span aria-hidden><PayIcon method={p.method} size={34} /></span><b className="grow">{p.method}</b><b>{money(p.amount)}</b></div>
        ))}
        {cashDue > 0 && <div className="row spread"><span>{received ? `Recibido ${money(received)}` : 'Efectivo exacto, sin cambio'}</span>{received > 0 && <b>Cambio {money(received - cashDue)}</b>}</div>}
        {transfer && <span>{photo ? 'Comprobante adjunto.' : <b className="bad-text">Sin comprobante adjunto.</b>} Verifica que la transferencia ya llegó.</span>}
        <button className="primary" disabled={busy} aria-disabled={!armed} onClick={() => armed && submit()}>Sí, confirmar pago {money(total)}</button>
        <button disabled={busy} onClick={() => setConfirming(false)}>Volver y corregir</button>
      </div>
    </Modal>
  )

  return (
    <Modal title={`Cobrar ${money(total)}`} onClose={onClose}>
      <div className="stack">
        {payments.map((p, i) => (
          <div key={i} className="stack pay-row">
            <h3 style={{ margin: 0 }}>{payments.length > 1 ? `Pago ${i + 1} de ${payments.length}` : '¿Cómo paga el cliente?'}</h3>
            {/* lista con círculo de selección, como en el celular: se lee como "elige uno", distinto de los botones de acción */}
            <div className="pay-methods" role="group" aria-label={`Método del pago ${i + 1}`}>
              {methods.map((m) => (
                <button key={m} aria-pressed={p.method === m} onClick={() => setP(i, { method: m })}>
                  <span aria-hidden><PayIcon method={m} size={26} /></span><span className="grow">{m}</span><span className="radio" aria-hidden />
                </button>
              ))}
            </div>
            {/transfer/i.test(p.method) && (
              <div className="alert stack" role="note" style={{ gap: '.3rem' }}>
                {settings.nequi || settings.breB ? <>
                  <span>Pide al cliente transferir <b>{money(p.amount)}</b> a:</span>
                  {settings.nequi && <span style={{ fontSize: '1.2rem' }}>Nequi: <b>{settings.nequi}</b></span>}
                  {settings.breB && <span style={{ fontSize: '1.2rem' }}>Bre-B: <b>{settings.breB}</b></span>}
                  <span className="muted" style={{ fontSize: '.85rem' }}>Confirma que el pago llegó antes de cerrar la cuenta.</span>
                </> : <span>Aún no hay número de Nequi ni llave Bre-B: un admin los pone en Ajustes, debajo de los métodos de pago.</span>}
              </div>
            )}
            {payments.length > 1 && <div className="row">
              <input className="grow" type="number" inputMode="numeric" min={0} value={p.amount} onChange={(e) => setP(i, { amount: Math.round(+e.target.value) })} aria-label={`Monto del pago ${i + 1}`} />
              {payments.length > 1 && <button className="ghost" aria-label={`Quitar pago ${i + 1}`} onClick={() => setPayments(payments.filter((_, j) => j !== i))}><X size={18} /></button>}
            </div>}
          </div>
        ))}
        {/* dividir es lo raro: un nivel más adentro, para que lo común (un solo pago) quede a la vista */}
        {!splitting && payments.length === 1 ? <button className="ghost sm" style={{ justifySelf: 'start' }} onClick={() => setSplitting(true)}><Split size={16} aria-hidden /> Dividir el pago</button> : <>
        <div className="row">
          <span className="grow muted">Dividir en</span>
          {[2, 3, 4].map((n) => <button key={n} className="sm" onClick={() => setPayments(splitEven(total, n).map((amount, i) => ({ method: payments[i]?.method ?? '', amount })))}>{n} partes</button>)}
          <button className="sm" onClick={() => setPayments([...payments, { method: '', amount: Math.max(0, total - sum) }])}>+ Pago</button>
        </div>
        <div className={`row spread ${sum === total ? '' : 'neon'}`}><span>Pagado</span><b>{money(sum)} {sum !== total && `(faltan ${money(total - sum)})`}</b></div>
        </>}
        {cashDue > 0 && (
          <div className="card stack pay-cash">
            <div className="row">
              <span className="grow">¿Con cuánto paga?</span>
              <button className="sm" aria-pressed={received === cashDue} onClick={() => setReceived(cashDue)}>Exacto</button>
              {bills(cashDue).map((b) => <button key={b} className="sm" aria-pressed={received === b} onClick={() => setReceived(b)}>{money(b)}</button>)}
            </div>
            <input type="number" inputMode="numeric" min={0} placeholder="Otro valor" aria-label="Efectivo recibido" value={received || ''} onChange={(e) => setReceived(+e.target.value)} />
            {received > cashDue && <div className="row spread"><span>Cambio</span><span className="kpi total">{money(received - cashDue)}</span></div>}
            {short && <span className="bad-text">Faltan {money(cashDue - received)} en efectivo</span>}
          </div>
        )}

        {transfer && (
          <div className="row">
            {/* capture abre la cámara trasera de una vez; el otro botón es para un archivo que ya está en el dispositivo */}
            <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Foto del comprobante" onChange={(e) => pick(e.target.files?.[0])} />
            <input ref={archive} type="file" accept="image/*,application/pdf" hidden aria-label="Archivo del comprobante" onChange={(e) => pick(e.target.files?.[0])} />
            <button onClick={() => camera.current?.click()}><Camera size={18} aria-hidden /> Tomar foto</button>
            <button onClick={() => archive.current?.click()}><Paperclip size={18} aria-hidden /> Imagen o PDF</button>
            {!photo ? <span className="muted" style={{ fontSize: '.85rem' }}>Adjunta el comprobante del pago: queda guardado con la venta.</span>
              : isPdf(photo) ? <span className="pill ok">PDF adjunto</span>
              : <img src={`data:image/jpeg;base64,${photo}`} alt="Comprobante de la transferencia" style={{ height: 72, borderRadius: 6 }} />}
          </div>
        )}
        <label className="row"><input type="checkbox" checked={fe} onChange={(e) => setFe(e.target.checked)} /> El cliente pide factura electrónica</label>
        {fe && (
          <div className="stack card">
            <div className="row">
              <label className="stack">Tipo<select value={cust.docType} onChange={(e) => setCust({ ...cust, docType: e.target.value as Customer['docType'] })}>{['NIT', 'CC', 'CE', 'PAS'].map((d) => <option key={d}>{d}</option>)}</select></label>
              <label className="stack grow">Número<input placeholder="NIT con dígito de verificación" value={cust.doc} onChange={(e) => setCust({ ...cust, doc: e.target.value })} /></label>
            </div>
            <label className="stack">Nombre o razón social<input value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} /></label>
            <label className="stack">Correo para enviar la factura<input type="email" value={cust.email} onChange={(e) => setCust({ ...cust, email: e.target.value })} /></label>
            <span className="muted" style={{ fontSize: '.8rem' }}>Demo: el envío a la DIAN y el correo son simulados. La factura queda guardada en Facturación.</span>
          </div>
        )}
        {/* fijo abajo, al alcance del pulgar, y dice lo que va a pasar */}
        <div className="pay-go">
          <button className="primary" disabled={sum !== total || !feOk || short || unchosen} onClick={() => setConfirming(true)}>
            {unchosen ? 'Elige cómo paga' : `Cobrar ${money(total)}${payments.length === 1 ? ` en ${payments[0].method.toLowerCase()}` : ''}`}
          </button>
        </div>
      </div>
    </Modal>
  )
}
