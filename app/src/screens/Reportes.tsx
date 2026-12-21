import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ImageDown, Lightbulb, Trophy } from 'lucide-react'
import { exportPng } from '../exportPng.ts'
import { cashSummary, money, recipeCost } from '../logic.ts'
import { toast, useStore } from '../store.ts'
import { Bars, Columns, Trend, useSwipe } from '../ui.tsx'
import type { Invoice } from '../types.ts'

// Como un tablero de Power BI: se elige la escala (día, semana o mes) y el periodo, cada KPI se compara con el periodo
// anterior, y debajo están la tendencia, el detalle y el producto que se quiera revisar.
type Scale = 'día' | 'semana' | 'mes'
const SCALES: Scale[] = ['día', 'semana', 'mes']
const TREND = 12 // periodos en las tendencias

const startOf = (d: Date, g: Scale) => {
  const x = new Date(d); x.setHours(0, 0, 0, 0)
  if (g === 'semana') x.setDate(x.getDate() - ((x.getDay() + 6) % 7)) // semana de lunes a domingo
  if (g === 'mes') x.setDate(1)
  return x
}
const shift = (d: Date, g: Scale, n: number) => {
  const x = new Date(d)
  if (g === 'mes') x.setMonth(x.getMonth() + n)
  else x.setDate(x.getDate() + n * (g === 'semana' ? 7 : 1))
  return x
}
const short = (d: Date, g: Scale) => g === 'mes' ? d.toLocaleDateString('es-CO', { month: 'short' }) : d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })
const title = (d: Date, g: Scale) => { const t =
  g === 'día' ? d.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })
    : g === 'semana' ? `Semana del ${d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })} al ${shift(d, 'día', 6).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })}`
      : d.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })
  return t[0].toUpperCase() + t.slice(1) }
const before = { día: 'el día anterior', semana: 'la semana anterior', mes: 'el mes anterior' }
const WEEK = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']
const pct = (cur: number, prev: number) => (prev ? Math.round(((cur - prev) / prev) * 100) : null)
const DAY_MS = 864e5
// las ventas cargadas del Excel (ANT-…) tienen la hora inventada: cuentan en todo menos en los análisis por hora
const timed = (i: Invoice) => !i.number.startsWith('ANT-')
const HOURS = Array.from({ length: 24 }, (_, h) => h)
// en el celular se ve una sección a la vez; en el computador todas
const SECTIONS = [['resumen', 'Resumen'], ['tendencia', 'Tendencia'], ['productos', 'Productos'], ['menu', 'Menú'], ['horarios', 'Horarios'], ['operacion', 'Operación']] as const
type Section = (typeof SECTIONS)[number][0]
// ingeniería de menú (popularidad contra ganancia por unidad): qué hacer con cada grupo
const CLASSES = {
  Estrella: ['ok', 'Se vende mucho y deja buena ganancia: mantenla visible y no le bajes calidad'],
  'Caballo de batalla': ['warn', 'Se vende mucho pero deja poco: sube un poco el precio o baja su costo'],
  Enigma: ['gold', 'Deja buena ganancia pero se vende poco: promociónala, recomiéndala o cámbiala de lugar en el menú'],
  Perro: ['bad', 'Se vende poco y deja poco: revisa la receta o sácala del menú'],
} as const

const Sec = ({ id, tab, children }: { id: Section; tab: Section; children: React.ReactNode }) => (
  <section className={`rep-sec stack ${tab === id ? 'on' : ''}`} aria-label={SECTIONS.find((x) => x[0] === id)![1]}>{children}</section>
)

export default function Reportes() {
  const s = useStore()
  const [scale, setScale] = useState<Scale>('semana')
  const [start, setStart] = useState(() => startOf(new Date(), 'semana'))
  const [productId, setProductId] = useState('')
  const [tab, setTab] = useState<Section>('resumen')
  const tabs = useRef<HTMLElement>(null)
  const swipe = useSwipe((d) => setTab((t) => SECTIONS[SECTIONS.findIndex((x) => x[0] === t) + d]?.[0] ?? t))
  useEffect(() => { // al cambiar de sección: su pestaña queda a la vista y la sección empieza desde arriba
    if (!tabs.current?.offsetHeight) return // en el computador no hay pestañas
    const sec = section.current!.querySelector('.rep-sec.on')!
    if (sec.getBoundingClientRect().top < tabs.current.getBoundingClientRect().bottom) sec.scrollIntoView()
    const on = tabs.current.querySelector<HTMLElement>('[aria-pressed=true]')!
    tabs.current.scrollLeft = on.offsetLeft - (tabs.current.clientWidth - on.offsetWidth) / 2
  }, [tab])
  const end = shift(start, scale, 1)
  const isCurrent = new Date() < end
  // un periodo en curso se compara con el mismo tramo del anterior (ej. lunes a miércoles contra lunes a miércoles)
  const prevStart = shift(start, scale, -1)
  const prevEnd = isCurrent ? new Date(prevStart.getTime() + (Date.now() - start.getTime())) : start
  const go = (g: Scale, d: Date) => { setScale(g); setStart(startOf(d, g)) }

  const valid = s.invoices.filter((i) => !i.voided)
  const between = (from: Date, to: Date) => (iso: string) => { const t = new Date(iso); return t >= from && t < to }
  const inRange = between(start, end)
  const invoices = valid.filter((i) => inRange(i.at))
  const prevInvoices = valid.filter((i) => between(prevStart, prevEnd)(i.at))

  // shortcut: costo con las recetas y costos actuales; para costo histórico el backend debe guardar el costo en cada venta.
  const costOf = Object.fromEntries(s.products.map((p) => [p.id, recipeCost(p.recipe, s)]))
  const summarize = (list: Invoice[]) => {
    const sales = list.reduce((x, i) => x + i.total, 0)
    const tax = list.reduce((x, i) => x + i.tax, 0)
    const cost = list.reduce((x, i) => x + i.lines.reduce((y, l) => y + l.qty * (costOf[l.productId] ?? 0), 0), 0)
    return { sales, count: list.length, ticket: list.length ? Math.round(sales / list.length) : 0, profit: Math.round(sales - tax - cost), cost, tax, discounts: list.reduce((x, i) => x + i.discount, 0) }
  }
  const cur = summarize(invoices), prev = summarize(prevInvoices)

  const byProduct: Record<string, { id: string; name: string; cat: string; qty: number; sales: number; cost: number }> = {}
  for (const i of invoices) for (const l of i.lines) {
    const p = s.products.find((x) => x.id === l.productId)
    const r = (byProduct[l.productId] ??= { id: l.productId, name: p?.name ?? l.name, cat: p?.category ?? '–', qty: 0, sales: 0, cost: 0 })
    r.qty += l.qty; r.sales += l.qty * l.price; r.cost += l.qty * (costOf[l.productId] ?? 0)
  }
  const prods = Object.values(byProduct).sort((a, b) => b.sales - a.sales)
  const voids = s.voids.filter((v) => inRange(v.at))
  const waste = s.movements.filter((m) => m.reason === 'ajuste' && m.delta < 0 && inRange(m.at))
  const wasteValue = waste.reduce((x, m) => x + -m.delta * (s.stock.find((i) => i.id === m.itemId)?.cost ?? 0), 0)
  const closes = s.cashSessions.filter((c) => c.closedAt && inRange(c.openedAt)).map((c) => ({ c, diff: (c.countedCash ?? 0) - cashSummary(c.id, c.base, s.invoices).expectedCash }))
  const shortage = closes.reduce((x, { diff }) => x + Math.min(0, diff), 0)

  const group = (key: (i: Invoice) => string | string[], val: (i: Invoice) => number = (i) => i.total) => {
    const out: Record<string, number> = {}
    for (const i of invoices) for (const k of [key(i)].flat()) out[k] = (out[k] ?? 0) + val(i)
    return out
  }
  const byHour = Object.entries(group((i) => (timed(i) ? `${String(new Date(i.at).getHours()).padStart(2, '0')}:00` : []))).sort()
  const byMethod: Record<string, number> = {}
  for (const i of invoices) for (const p of i.payments) byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amount
  const waiterOf = (accountId: string) => s.users.find((u) => u.id === s.accounts.find((a) => a.id === accountId)?.openedBy)?.name ?? '–'
  const byWaiter = group((i) => waiterOf(i.accountId))
  const byCat: Record<string, number> = {}
  for (const p of prods) byCat[p.cat] = (byCat[p.cat] ?? 0) + p.sales
  const sorted = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1])
  const name = (id: string) => s.users.find((u) => u.id === id)?.name ?? '–'

  // dentro del periodo: por hora (día), por día de la semana (semana) o por día del mes (mes), con el anterior de referencia
  const buckets = (list: Invoice[], from: Date, val: (i: Invoice) => number) => {
    const n = scale === 'día' ? 24 : scale === 'semana' ? 7 : 31
    const out = Array<number>(n).fill(0)
    for (const i of list) {
      const t = new Date(i.at)
      const k = scale === 'día' ? t.getHours() : scale === 'semana' ? Math.floor((startOf(t, 'día').getTime() - from.getTime()) / 864e5 + 0.5) : t.getDate() - 1
      if (k >= 0 && k < n) out[k] += val(i)
    }
    return out
  }
  const hourly = (l: Invoice[]) => (scale === 'día' ? l.filter(timed) : l)
  const inside = buckets(hourly(invoices), start, (i) => i.total)
  const insidePrev = buckets(hourly(valid.filter((i) => between(prevStart, start)(i.at))), prevStart, (i) => i.total)
  const days = scale === 'mes' ? new Date(end.getTime() - 1).getDate() : 0
  let keys = scale === 'día' ? inside.map((_, h) => `${h}h`) : scale === 'semana' ? WEEK : inside.slice(0, days).map((_, d) => String(d + 1))
  let from = 0, to = keys.length
  if (scale === 'día') { // solo las horas con movimiento en alguno de los dos días
    const used = inside.map((v, h) => v || insidePrev[h]).flatMap((v, h) => (v ? [h] : []))
    from = used.length ? used[0] : 0; to = used.length ? used.at(-1)! + 1 : 0
  }
  keys = keys.slice(from, to)
  const insideData = keys.map((k, j) => [k, inside[from + j]] as [string, number])

  const periods = Array.from({ length: TREND }, (_, j) => shift(start, scale, j - TREND + 1))
  const perPeriod = (val: (i: Invoice) => number) => periods.map((p) => {
    const t = between(p, shift(p, scale, 1))
    return [short(p, scale), valid.filter((i) => t(i.at)).reduce((x, i) => x + val(i), 0)] as [string, number]
  })
  const trend = perPeriod((i) => i.total)

  // producto: por defecto el ganador del periodo
  const sold = Object.values(valid.reduce<Record<string, { id: string; name: string; sales: number }>>((o, i) => {
    for (const l of i.lines) { const r = (o[l.productId] ??= { id: l.productId, name: s.products.find((p) => p.id === l.productId)?.name ?? l.name, sales: 0 }); r.sales += l.qty * l.price }
    return o
  }, {})).sort((a, b) => a.name.localeCompare(b.name))
  const pid = productId || prods[0]?.id || ''
  const pick = byProduct[pid]
  const units = (list: Invoice[], id: string) => list.reduce((x, i) => x + i.lines.filter((l) => l.productId === id).reduce((y, l) => y + l.qty, 0), 0)
  const pPrev = prevInvoices.reduce((x, i) => x + i.lines.filter((l) => l.productId === pid).reduce((y, l) => y + l.qty * l.price, 0), 0)
  const rank = prods.findIndex((p) => p.id === pid)
  const pTrend = perPeriod((i) => i.lines.filter((l) => l.productId === pid).reduce((y, l) => y + l.qty, 0))
  const prevUnits = units(prevInvoices, pid)

  const Kpi = ({ label, value, hint, delta, bad, lowerIsBetter }: { label: string; value: string; hint?: string; delta?: number | null; bad?: boolean; lowerIsBetter?: boolean }) => (
    <div className="card">
      <div className="muted">{label}</div>
      <div className={`kpi ${bad ? 'bad-text' : ''}`}>{value}</div>
      {delta !== undefined && (delta === null
        ? <div className="muted delta">sin datos de {before[scale]}</div>
        : <div className={`delta ${delta === 0 ? '' : (delta > 0) !== !!lowerIsBetter ? 'up' : 'down'}`}>{delta > 0 ? '▲' : delta < 0 ? '▼' : '='} {Math.abs(delta)}% vs {before[scale]}</div>)}
      {hint && <div className="muted" style={{ fontSize: '.8rem' }}>{hint}</div>}
    </div>
  )

  // ---------- a mediano y largo plazo: con todo el historial cargado (hasta ~2 meses) ----------
  const histFrom = new Date(Date.now() - 56 * DAY_MS) // 8 semanas
  const recent = valid.filter((i) => timed(i) && new Date(i.at) >= histFrom)
  // mapa de calor: promedio por día de la semana y hora, sobre los días que hubo ventas
  const heat = WEEK.map(() => HOURS.map(() => 0))
  const openDays = WEEK.map(() => new Set<string>())
  for (const i of recent) { const t = new Date(i.at), w = (t.getDay() + 6) % 7; heat[w][t.getHours()] += i.total; openDays[w].add(t.toDateString()) }
  const heatAvg = heat.map((row, w) => row.map((v) => (openDays[w].size ? v / openDays[w].size : 0)))
  const usedHours = HOURS.filter((h) => heatAvg.some((row) => row[h]))
  const heatMax = Math.max(1, ...heatAvg.flat())
  // el día de las ventas cargadas del Excel sí es real: entran al promedio por día de la semana
  const dayTotals = WEEK.map(() => 0), dayDates = WEEK.map(() => new Set<string>())
  for (const i of valid) { const t = new Date(i.at); if (t < histFrom) continue; const w = (t.getDay() + 6) % 7; dayTotals[w] += i.total; dayDates[w].add(t.toDateString()) }
  const perWeekday = WEEK.map((d, w) => [d, dayDates[w].size ? Math.round(dayTotals[w] / dayDates[w].size) : 0] as [string, number])
  const byH = HOURS.map((h) => recent.filter((i) => new Date(i.at).getHours() === h).reduce((x, i) => x + i.total, 0))
  const recentTotal = byH.reduce((a, b) => a + b, 0)
  const peak = HOURS.slice(0, 23).reduce((best, h) => (byH[h] + byH[h + 1] > byH[best] + byH[best + 1] ? h : best), 0)

  // ingeniería de menú del periodo: popular = vende al menos el 70% de lo que le tocaría en partes iguales
  const unitMargin = (p: (typeof prods)[number]) => (p.sales / (1 + s.settings.taxRate / 100) - p.cost) / p.qty
  const totalUnits = prods.reduce((x, p) => x + p.qty, 0)
  const avgMargin = totalUnits ? prods.reduce((x, p) => x + unitMargin(p) * p.qty, 0) / totalUnits : 0
  const menu = prods.map((p) => {
    const popular = p.qty >= (0.7 * totalUnits) / prods.length, rich = unitMargin(p) >= avgMargin
    return { ...p, margin: unitMargin(p), noCost: !costOf[p.id], cls: (popular ? (rich ? 'Estrella' : 'Caballo de batalla') : rich ? 'Enigma' : 'Perro') as keyof typeof CLASSES }
  })

  // conclusiones en palabras: lo que un tablero deja ver, dicho de una vez
  const avg12 = trend.slice(0, -1).filter((t) => t[1]).reduce((x, t, _, a) => x + t[1] / a.length, 0)
  const ranked = perWeekday.filter((d) => d[1]).sort((a, b) => b[1] - a[1])
  const top3 = prods.slice(0, 3).reduce((x, p) => x + p.sales, 0)
  const prevBy: Record<string, number> = {}
  for (const i of prevInvoices) for (const l of i.lines) prevBy[l.productId] = (prevBy[l.productId] ?? 0) + l.qty * l.price
  const falling = Object.entries(prevBy).map(([id, v]) => ({ id, drop: v - (byProduct[id]?.sales ?? 0) })).filter((x) => x.drop > 0).sort((a, b) => b.drop - a.drop)[0]
  const month = new Date(Date.now() - 30 * DAY_MS)
  const soldMonth = new Set(valid.filter((i) => new Date(i.at) >= month).flatMap((i) => i.lines.map((l) => l.productId)))
  const idle = s.products.filter((p) => p.available && p.price > 0 && !soldMonth.has(p.id))
  const lowMargin = menu.filter((p) => !p.noCost && p.margin / (p.sales / p.qty / (1 + s.settings.taxRate / 100)) < 0.5)
  const noRecipe = menu.filter((p) => p.noCost)
  const pname = (id: string) => s.products.find((p) => p.id === id)?.name ?? byProduct[id]?.name ?? id
  const insights: string[] = [
    ...(avg12 && cur.sales ? [`${title(start, scale)} ${isCurrent ? 'va' : 'cerró'} ${Math.abs(Math.round((cur.sales / avg12 - 1) * 100))}% ${cur.sales >= avg12 ? 'por encima' : 'por debajo'} del promedio de los ${scale === 'mes' ? 'meses' : scale === 'semana' ? 'semanas' : 'días'} anteriores (${money(Math.round(avg12))}).`] : []),
    ...(ranked.length > 1 ? [`El mejor día es el ${ranked[0][0]} (${money(ranked[0][1])} en promedio) y el más flojo el ${ranked.at(-1)![0]} (${money(ranked.at(-1)![1])}): úsalo para turnos, compras y promociones.`] : []),
    ...(recentTotal ? [`El ${Math.round(((byH[peak] + byH[peak + 1]) / recentTotal) * 100)}% de las ventas de las últimas 8 semanas entra entre las ${peak}:00 y las ${(peak + 2) % 24}:00: ten todo listo antes de esa hora.`] : []),
    ...(prods.length > 3 && cur.sales ? [`3 productos hacen el ${Math.round((top3 / cur.sales) * 100)}% de las ventas: ${prods.slice(0, 3).map((p) => p.name).join(', ')}. Que nunca falten.`] : []),
    ...(falling ? [`El que más cayó frente a ${before[scale]} es ${pname(falling.id)}: ${money(falling.drop)} menos.`] : []),
    ...(lowMargin.length ? [`${lowMargin.length} producto(s) dejan menos del 50% de margen: ${lowMargin.slice(0, 4).map((p) => p.name).join(', ')}. Revisa precio o receta.`] : []),
    ...(idle.length ? [`${idle.length} producto(s) del menú no se venden hace 30 días: ${idle.slice(0, 5).map((p) => p.name).join(', ')}${idle.length > 5 ? '…' : ''}. Promociónalos o sácalos.`] : []),
    ...(noRecipe.length ? [`${noRecipe.length} producto(s) vendidos no tienen costo (sin receta), así que su ganancia sale inflada: ${noRecipe.slice(0, 4).map((p) => p.name).join(', ')}.`] : []),
  ]

  const section = useRef<HTMLDivElement>(null)
  const exportImage = () => {
    const at = new Date()
    exportPng(section.current!, `reportes_${start.toLocaleDateString('en-CA')}_${scale}.png`, `${s.settings.businessName} · ${title(start, scale)} · generado ${at.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })}`)
      .catch(() => toast('No se pudo crear la imagen', 'error'))
  }

  return (
    <div className="stack swipe reportes" ref={section} {...swipe}>
      <div className="row spread">
        <h1>Reportes</h1>
        <div className="row">
          <div className="seg" role="group" aria-label="Escala">{SCALES.map((g) => <button key={g} aria-pressed={g === scale} onClick={() => go(g, isCurrent ? new Date() : start)}>{g[0].toUpperCase() + g.slice(1)}</button>)}</div>
          <button className="no-export" onClick={exportImage} title="Descarga una imagen de lo que muestra esta sección"><ImageDown size={18} aria-hidden /> Exportar</button>
        </div>
      </div>
      <div className="row period">
        <button className="sm no-export" aria-label="Periodo anterior" onClick={() => setStart(shift(start, scale, -1))}><ChevronLeft size={18} aria-hidden /></button>
        <h2 aria-live="polite">{title(start, scale)}{isCurrent && <span className="pill gold">en curso</span>}</h2>
        <button className="sm no-export" aria-label="Periodo siguiente" disabled={isCurrent} onClick={() => setStart(shift(start, scale, 1))}><ChevronRight size={18} aria-hidden /></button>
        <input className="no-export" type="date" aria-label="Ir a la fecha" value={start.toLocaleDateString('en-CA')} max={new Date().toLocaleDateString('en-CA')}
          onChange={(e) => e.target.value && go(scale, new Date(`${e.target.value}T12:00`))} />
        {!isCurrent && <button className="sm no-export" onClick={() => go(scale, new Date())}>Ir a hoy</button>}
      </div>
      <nav ref={tabs} className="rep-tabs pan no-export" aria-label="Secciones del reporte">
        {SECTIONS.map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
      </nav>

      <Sec id="resumen" tab={tab}>
        <div className="grid kpis">
          <Kpi label="Ventas" value={money(cur.sales)} delta={pct(cur.sales, prev.sales)} />
          <Kpi label="Facturas" value={String(cur.count)} delta={pct(cur.count, prev.count)} />
          <Kpi label="Ticket promedio" value={money(cur.ticket)} delta={pct(cur.ticket, prev.ticket)} />
          <Kpi label="Ganancia bruta" value={money(cur.profit)} delta={pct(cur.profit, prev.profit)} hint={`Margen ${cur.sales - cur.tax ? Math.round((cur.profit / (cur.sales - cur.tax)) * 100) : 0}% · ventas sin ${s.settings.taxName} − costo de recetas`} />
          <Kpi label="Anulaciones" value={money(voids.reduce((x, v) => x + v.amount, 0))} hint={`${voids.length} registros`} bad={voids.length > 0} />
          <Kpi label="Mermas" value={money(Math.round(wasteValue))} hint="Ajustes negativos de inventario" bad={wasteValue > 0} />
          <Kpi label="Descuadres de caja" value={money(shortage)} hint={`${closes.filter((c) => c.diff !== 0).length} cierres con diferencia`} bad={shortage < 0} />
          <Kpi label="Descuentos convenios" value={money(cur.discounts)} />
        </div>
        <div className="card stack">
          <h3><Lightbulb size={18} aria-hidden style={{ verticalAlign: '-3px' }} /> Claves para decidir</h3>
          {insights.length ? <ul className="insights">{insights.map((t) => <li key={t}>{t}</li>)}</ul> : <p className="muted">Aún no hay suficientes ventas para sacar conclusiones.</p>}
        </div>
      </Sec>

      <Sec id="tendencia" tab={tab}>
        <div className="grid" style={{ '--min': '340px' } as React.CSSProperties}>
          <div className="card stack">
            <h3>Ventas {scale === 'día' ? 'por hora' : scale === 'semana' ? 'por día de la semana' : 'por día del mes'}</h3>
            {insideData.length ? <Columns data={insideData} compare={insidePrev.slice(from, from + keys.length)} label={`Ventas de ${title(start, scale)}`} /> : <p className="muted">Sin ventas en el periodo.</p>}
            <p className="legend"><span className="key bar" /> {title(start, scale)} <span className="key prev" /> {before[scale]} (completo)</p>
          </div>
          <div className="card stack">
            <h3>Ventas: últimos {TREND} {scale === 'día' ? 'días' : scale === 'semana' ? 'semanas' : 'meses'}</h3>
            <Trend data={trend} label={`Ventas de los últimos ${TREND} periodos`} />
          </div>
          <div className="card stack">
            <h3>Ticket promedio: últimos {TREND}</h3>
            <Trend data={periods.map((p, j) => { const t = between(p, shift(p, scale, 1)); const l = valid.filter((i) => t(i.at)); return [trend[j][0], l.length ? Math.round(l.reduce((x, i) => x + i.total, 0) / l.length) : 0] })} label="Ticket promedio por periodo" />
          </div>
        </div>
      </Sec>

      <Sec id="productos" tab={tab}>
        <div className="card stack">
          <div className="row spread">
            <h3 style={{ margin: 0 }}>Producto</h3>
            <select value={pid} onChange={(e) => setProductId(e.target.value)} aria-label="Producto a revisar">
              {!sold.length && <option value="">Sin ventas</option>}
              {sold.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          {pid && <>
            <div className="grid kpis">
              <Kpi label="Ventas del producto" value={money(pick?.sales ?? 0)} delta={pct(pick?.sales ?? 0, pPrev)} />
              <Kpi label="Unidades" value={String(pick?.qty ?? 0)} delta={pct(pick?.qty ?? 0, prevUnits)} />
              <Kpi label="Participación" value={`${cur.sales ? Math.round(((pick?.sales ?? 0) / cur.sales) * 100) : 0}%`} hint="de las ventas del periodo" />
              <Kpi label="Puesto" value={rank < 0 ? '–' : `#${rank + 1} de ${prods.length}`} hint={rank === 0 ? 'Producto ganador del periodo' : 'por ventas en el periodo'} />
            </div>
            <h4 className="muted" style={{ margin: 0 }}>Unidades vendidas, últimos {TREND} periodos</h4>
            <Columns data={pTrend} highlight={TREND - 1} format={(n) => `${n} und`} label="Unidades del producto por periodo" />
          </>}
        </div>
        <div className="card stack">
          <h3>Ranking de productos</h3>
          {prods[0] && <p className="winner"><Trophy size={20} aria-hidden /> Ganador: <b>{prods[0].name}</b> · {money(prods[0].sales)} ({cur.sales ? Math.round((prods[0].sales / cur.sales) * 100) : 0}% de las ventas)</p>}
          <Bars data={prods.slice(0, 10).map((p) => [p.name, p.sales])} />
        </div>
        <div className="card"><h3>Por categoría</h3><Bars data={sorted(byCat)} /></div>
      </Sec>

      <Sec id="menu" tab={tab}>
        <div className="card stack">
          <h3>Ingeniería de menú</h3>
          <p className="muted" style={{ margin: 0 }}>Cada producto vendido en el periodo según cuánto se vende y cuánto deja por unidad. Para decidir precios y qué quitar, mira un mes completo.</p>
          <div className="grid menu-classes">
            {(Object.keys(CLASSES) as (keyof typeof CLASSES)[]).map((c) => {
              const list = menu.filter((p) => p.cls === c)
              return (
                <div key={c} className="card">
                  <span className={`pill ${CLASSES[c][0]}`}>{c} · {list.length}</span>
                  <p className="muted" style={{ fontSize: '.85rem' }}>{CLASSES[c][1]}</p>
                  <p style={{ margin: 0 }}>{list.map((p) => p.name).join(', ') || '–'}</p>
                </div>
              )
            })}
          </div>
        </div>
        <div className="card scroll pan">
          <h3>Rentabilidad por producto</h3>
          <table className="rentab">
            <thead><tr><th>Producto</th><th className="num">Unid.</th><th className="num">Ventas</th><th className="num wide">Costo</th><th className="num">Margen</th></tr></thead>
            <tbody>{menu.map((p) => {
              const base = p.sales / (1 + s.settings.taxRate / 100)
              const m = base ? Math.round(((base - p.cost) / base) * 100) : 0
              return <tr key={p.id}><td>{p.name}{p.noCost && <span className="pill warn">sin costo</span>}</td><td className="num">{p.qty}</td><td className="num">{money(p.sales)}</td><td className="num wide">{money(Math.round(p.cost))}</td><td className={`num ${m < 50 ? 'bad-text' : ''}`}>{m}%</td></tr>
            })}</tbody>
          </table>
          {!menu.length && <p className="muted">Sin ventas en el periodo.</p>}
        </div>
      </Sec>

      <Sec id="horarios" tab={tab}>
        <div className="card stack">
          <h3>Cuándo se vende</h3>
          <p className="muted" style={{ margin: 0 }}>Promedio de ventas por día de la semana y hora, en las últimas 8 semanas. Más oscuro = más ventas.</p>
          {usedHours.length ? (
            <div className="scroll pan">
              <table className="heat" aria-label="Ventas promedio por día y hora">
                <thead><tr><th />{usedHours.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>{WEEK.map((d, w) => <tr key={d}><th>{d}</th>{usedHours.map((h) => {
                  const v = heatAvg[w][h]
                  return <td key={h} title={`${d} ${h}:00 · ${money(Math.round(v))} en promedio`} style={{ background: v ? `color-mix(in srgb, var(--accent-text) ${Math.round(12 + (v / heatMax) * 88)}%, transparent)` : undefined }} />
                })}</tr>)}</tbody>
              </table>
            </div>
          ) : <p className="muted">Sin ventas en las últimas 8 semanas.</p>}
        </div>
        <div className="grid" style={{ '--min': '300px' } as React.CSSProperties}>
          <div className="card"><h3>Promedio por día de la semana</h3><Bars data={perWeekday} /></div>
          {scale !== 'día' && <div className="card"><h3>Horas con más ventas del periodo</h3><Bars data={byHour} /></div>}
        </div>
      </Sec>

      <Sec id="operacion" tab={tab}>
        <div className="grid" style={{ '--min': '300px' } as React.CSSProperties}>
          <div className="card"><h3>Por método de pago</h3><Bars data={sorted(byMethod)} /></div>
          <div className="card"><h3>Por mesero (quien abrió la cuenta)</h3><Bars data={sorted(byWaiter)} /></div>
        </div>
        <div className="card scroll pan">
          <h3>Anulaciones</h3>
          <table>
            <thead><tr><th>Fecha</th><th>Mesa</th><th>Detalle</th><th>Motivo</th><th>Pidió</th><th>Autorizó</th><th className="num">Valor</th></tr></thead>
            <tbody>{[...voids].reverse().map((v) => <tr key={v.id}><td>{new Date(v.at).toLocaleString('es-CO')}</td><td>{v.tableName}</td><td>{v.detail}</td><td>{v.reason}</td><td>{name(v.requestedBy)}</td><td>{name(v.by)}</td><td className="num">{money(v.amount)}</td></tr>)}</tbody>
          </table>
          {!voids.length && <p className="muted">Sin anulaciones en el rango.</p>}
        </div>
      </Sec>
    </div>
  )
}
