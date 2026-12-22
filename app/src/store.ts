// Estado del POS sincronizado con la API. Cada acción se aplica primero aquí, así la pantalla responde al
// instante, y entra a una cola guardada en el dispositivo que se manda a la API en orden. La API valida permisos
// y reglas, y lo que devuelve /sync manda: si rechaza algo, se avisa y se recarga todo del servidor.
//
// Sin conexión: la cola sigue guardando (también si se recarga la página o se apaga la tablet) y se manda sola
// al volver la red, con la hora real de cada acción. Cada acción lleva un id, así un reintento nunca la duplica.
import { useSyncExternalStore } from 'react'
import type { Account, CashSession, Customer, Invoice, OrderLine, Payment, Product, Role, Settings, State, StockItem, User } from './types.ts'
import { accountTotals, explode, paid, uid } from './logic.ts'
import { ADMIN_ONLY, DEFAULT_PERMS, FULL_ACCESS, ROOM_SHAPES, type Perm } from './config.ts'

const API = import.meta.env.VITE_API_URL ?? '/api'
const KEY = 'mc-pos-session'
const POLL_MS = 3000 // cada cuánto se traen los cambios de los demás dispositivos
const RETRY_MS = 5000 // sin conexión, cada cuánto se reintenta mandar la cola
const TIMEOUT_MS = 8000 // sin internet pero con wifi, una petición puede colgarse: pasado esto, cuenta como sin conexión
const TYPING_MS = 500 // lo que se escribe tecla a tecla se manda cuando la persona para

const empty = (): State => ({
  settings: {} as Settings, room: { width: 14, depth: 9, points: ROOM_SHAPES['Rectángulo'] },
  users: [], attendance: [], tables: [], stock: [], subRecipes: [], products: [], accounts: [],
  invoices: [], cashSessions: [], voids: [], movements: [], purchases: [], convenios: [],
})

// ---------- lo que se guarda en el dispositivo ----------
const STATE_KEY = 'mc-pos-state', OUTBOX_KEY = 'mc-pos-outbox', KNOWN_KEY = 'mc-pos-known', FAILED_KEY = 'mc-pos-failed'
const load = <T,>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback } catch { return fallback } }
const save = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* lleno o bloqueado */ } }

/** Una escritura pendiente. `offline`: pasó sin conexión, así que la API no la rechaza por conteo o agotado. */
interface Op { id: string; userId: string; method: string; path: string; body?: unknown; at: string; offline: boolean }
export interface Failed { at: string; what: string; message: string }

let outbox: Op[] = load(OUTBOX_KEY, [])
// Quienes entraron en este dispositivo: su token (para mandar lo que hicieron) y una huella del PIN (para entrar
// sin conexión). Quien tenga la tablet en la mano ya podría leer el token, así que la huella no agrega riesgo.
let known: Record<string, { user: User; token: string; check: string }> = load(KNOWN_KEY, {})

let state: State = load(STATE_KEY, null) ?? empty()
let ui: {
  user?: User; token?: string; ready: boolean; online: boolean; pending: number; waitingFor?: string; failed: Failed[]
  print: Ticket[]; welcome?: boolean; toast?: { msg: string; kind: 'ok' | 'error' }
} = { ready: !!state.settings.businessName, online: true, pending: outbox.length, failed: load(FAILED_KEY, []), print: [] }
// localStorage, no sessionStorage: la sesión sigue abierta al cerrar la app o recargar; solo "Salir" la cierra.
try { Object.assign(ui, JSON.parse(localStorage.getItem(KEY) ?? '{}')) } catch { /* sin sesión */ }
if (ui.user && ui.token) known[ui.user.id] ??= { user: ui.user, token: ui.token, check: '' }

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l))

export const useStore = () => useSyncExternalStore(subscribe, () => state)
export const useUi = () => useSyncExternalStore(subscribe, () => ui)
export const getState = () => state

// Se guarda lo del servicio en curso, no el historial (que puede no caber): al volver la red se recarga todo.
let saveTimer: ReturnType<typeof setTimeout> | undefined
function persist() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    const day = new Date(); day.setHours(0, 0, 0, 0)
    const today = day.toISOString()
    const cash = state.cashSessions.find((c) => !c.closedAt)
    save(STATE_KEY, {
      ...state,
      accounts: state.accounts.filter((a) => a.status === 'open' || (a.closedAt ?? '') >= today),
      // los datos del cliente solo los reciben algunos roles: no se dejan en el dispositivo para el siguiente
      invoices: state.invoices.filter((i) => i.cashSessionId === cash?.id || i.at >= today).map((i) => ({ ...i, customer: undefined })),
      cashSessions: state.cashSessions.filter((c) => !c.closedAt || c.closedAt >= today),
      attendance: state.attendance.filter((a) => !a.out),
      voids: state.voids.filter((v) => v.at >= today),
      movements: [], purchases: [],
    } satisfies State)
  }, 300)
}

function set(fn: (d: State) => void) {
  const d = structuredClone(state)
  fn(d)
  state = d
  persist()
  emit()
}
const setUi = (patch: Partial<typeof ui>) => { ui = { ...ui, ...patch }; emit() }

// Al desbloquear el celular la red tarda un instante en volver y la primera petición falla: eso no es estar sin
// conexión. Se avisa con dos fallos seguidos, o de una si el sistema dice que no hay red.
let netFails = 0
const netDown = () => { netFails++; if (ui.online && (netFails >= 2 || !navigator.onLine)) setUi({ online: false }) }
const netUp = () => { netFails = 0 }

const now = () => new Date().toISOString()
const me = () => ui.user?.id ?? '?'
const acc = (d: State, id: string) => d.accounts.find((a) => a.id === id)!

export function toast(msg: string, kind: 'ok' | 'error' = 'ok') {
  setUi({ toast: { msg, kind } })
  setTimeout(() => ui.toast?.msg === msg && setUi({ toast: undefined }), 3000)
}

// ---------- API ----------
class NetError extends Error {}
class AuthError extends Error {}
/** La API reconoce el token pero la persona fue desactivada o tiene un PIN nuevo: volver a entrar con él no sirve. */
class RevokedError extends AuthError {}

async function http<T>(method: string, path: string, body?: unknown, token = ui.token, headers: Record<string, string> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(API + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch { throw new NetError('Sin conexión con el servidor') }
  // nginx o Funnel arriba pero la API caída: para la cola es lo mismo que no tener red
  if ([502, 503, 504].includes(res.status)) throw new NetError('El servidor no responde')
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && token) throw data.code === 'revoked' ? new RevokedError(data.message) : new AuthError('Sesión vencida, vuelve a entrar')
  if (!res.ok) throw new Error(data.message ?? `Error ${res.status}`)
  return data as T
}

/** Lo que devuelve una escritura que quedó en la cola sin conexión: se guardará al volver la red. */
export const QUEUED = Symbol('queued')
const waiters = new Map<string, { ok: (v: unknown) => void; fail: (e: Error) => void }>()
let writes = 0
const timers = new Map<string, { t: ReturnType<typeof setTimeout>; run: () => void }>()

/** Pone una escritura en la cola. Resuelve con la respuesta de la API, o con QUEUED si no hay conexión. Falla si la API la rechaza. */
function send<T = void>(method: string, path: string, body?: unknown): Promise<T | typeof QUEUED> {
  flush() // lo que se estaba escribiendo va antes: ej. el comentario de una línea antes de enviar el pedido
  const op: Op = { id: uid() + uid(), userId: me(), method, path, body, at: now(), offline: !ui.online }
  outbox.push(op); save(OUTBOX_KEY, outbox); writes++
  setUi({ pending: outbox.length })
  const p = new Promise<T | typeof QUEUED>((ok, fail) => waiters.set(op.id, { ok: ok as (v: unknown) => void, fail }))
  p.catch(() => {}) // quien no espera la respuesta no necesita el error: drain ya avisó
  if (!ui.online) settle(op.id, QUEUED)
  drain()
  return p
}
function settle(id: string, value: unknown, error?: Error) {
  const w = waiters.get(id)
  waiters.delete(id)
  if (error) w?.fail(error)
  else w?.ok(value)
}

let draining = false
let retry: ReturnType<typeof setTimeout> | undefined

/** Manda la cola en orden, una por una. Sin red se detiene y reintenta; un rechazo de la API se avisa y se descarta. */
async function drain() {
  if (draining) return
  draining = true
  clearTimeout(retry)
  let replayed = false
  try {
    while (outbox.length) {
      const op = outbox[0]
      const who = known[op.userId]
      if (!who?.token && op.path !== '/auth/clock') return setUi({ waitingFor: who?.user.name ?? 'quien hizo los cambios' })
      try {
        const res = await http(op.method, op.path, op.body, who?.token, {
          'Idempotency-Key': op.id,
          ...(op.offline ? { 'X-Offline': '1', 'X-Created-At': op.at } : {}),
        })
        outbox.shift(); save(OUTBOX_KEY, outbox)
        replayed ||= op.offline
        settle(op.id, res)
        // salió y ya no le queda nada por enviar: su token no se queda en la tablet
        if (op.path === '/auth/shift/end' && op.userId !== ui.user?.id && !outbox.some((x) => x.userId === op.userId)) {
          known[op.userId] = { ...who!, token: '' }; save(KNOWN_KEY, known)
        }
        netUp()
        if (!ui.online || ui.waitingFor) setUi({ online: true, waitingFor: undefined })
      } catch (e) {
        if (e instanceof NetError) {
          // todo lo que está en la cola ya pasó en el local: al reintentar, la API no lo rechaza por conteo
          outbox.forEach((x) => { x.offline = true }); save(OUTBOX_KEY, outbox)
          for (const x of outbox) settle(x.id, QUEUED)
          netDown()
          retry = setTimeout(drain, netFails < 2 ? 1000 : RETRY_MS) // el primer fallo se reintenta enseguida
          return
        }
        if (e instanceof RevokedError) { revoke(op.userId, e.message); rev = 0; continue }
        if (e instanceof AuthError) {
          known[op.userId] = { ...who!, token: '' }; save(KNOWN_KEY, known)
          return setUi({ waitingFor: who!.user.name })
        }
        outbox.shift(); save(OUTBOX_KEY, outbox)
        settle(op.id, undefined, e as Error)
        toast((e as Error).message, 'error')
        if (op.offline) { setUi({ failed: [...ui.failed, { at: op.at, what: describe(op), message: (e as Error).message }] }); save(FAILED_KEY, ui.failed) }
        rev = 0 // deshace lo que se mostró antes de tiempo
      }
    }
  } finally {
    draining = false
    setUi({ pending: outbox.length })
    if (replayed) rev = 0 // lo hecho sin conexión (ej. facturas provisionales) se reemplaza por lo que guardó la API
    if (!outbox.length) pull()
  }
}
/** Alguien perdió el acceso: su huella y su token salen de este dispositivo, y lo que dejó en la cola pasa a rechazados
 *  (se ve en el aviso rojo) para que no frene lo de los demás. */
function revoke(id: string, message: string) {
  const mine = outbox.filter((x) => x.userId === id)
  if (mine.length) {
    setUi({ failed: [...ui.failed, ...mine.map((x) => ({ at: x.at, what: describe(x), message }))] }); save(FAILED_KEY, ui.failed)
    outbox = outbox.filter((x) => x.userId !== id); save(OUTBOX_KEY, outbox)
    for (const x of mine) settle(x.id, undefined, new Error(message))
  }
  delete known[id]; save(KNOWN_KEY, known)
  if (ui.user?.id === id) { logout(); toast(message, 'error') }
}
addEventListener('online', () => drain())
// lo que se estaba escribiendo no se pierde si la tablet se bloquea o se recarga la página
addEventListener('pagehide', () => flush())

const describe = (op: Op) => {
  const kind = [[/\/pay$/, 'Cobro'], [/\/lines$/, 'Producto pedido'], [/\/send$/, 'Envío de pedido'], [/void$/, 'Anulación'], [/correct$/, 'Corrección de precio'], [/proof$/, 'Comprobante'],
    [/^\/cash\/open/, 'Apertura de caja'], [/^\/cash\/close/, 'Cierre de caja'], [/^\/accounts$/, 'Cuenta nueva'],
    [/adjust$/, 'Ajuste de inventario'], [/^\/purchases/, 'Compra'], [/^\/auth\/clock/, 'Marcación de turno'], [/^\/auth\/shift/, 'Turno']] as const
  const name = known[op.userId]?.user.name ?? op.userId
  return `${kind.find(([re]) => re.test(op.path))?.[1] ?? `${op.method} ${op.path}`} · ${name} · ${new Date(op.at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}`
}
export const dismissFailed = () => { setUi({ failed: [] }); save(FAILED_KEY, []) }

/** Para lo que se escribe tecla a tecla: espera a que la persona pare y manda el valor que haya en ese momento. */
function sendLater(key: string, req: () => [string, string, unknown] | undefined) {
  clearTimeout(timers.get(key)?.t)
  const run = () => { timers.delete(key); const r = req(); if (r) send(...r) }
  timers.set(key, { t: setTimeout(run, TYPING_MS), run })
}
function flush() {
  const pending = [...timers.values()]
  timers.clear()
  for (const p of pending) { clearTimeout(p.t); p.run() }
}

// ---------- sincronización ----------
type Collection = Exclude<keyof State, 'settings' | 'room'>
interface SyncResult { rev: number; full?: boolean; data?: Partial<State>; deleted?: Partial<Record<Collection, string[]>> }

let rev = 0 // última revisión que se tiene; 0 = traer todo (también al abrir: lo guardado no trae el historial)
let pulling = false

/** Mientras un admin cambia su propio PIN: una sincronización con el token viejo lo sacaría antes de ver el PIN nuevo. */
let holdPull = false
async function pull() {
  // con cambios en cola no se trae nada: lo de la API todavía no los tiene y los borraría de la pantalla
  if (!ui.token || outbox.length || timers.size || pulling || holdPull || document.hidden) return // con la pantalla apagada no se pregunta
  pulling = true
  const w = writes
  let stale = false
  try {
    const r = await http<SyncResult>('GET', `/sync?since=${rev}`)
    netUp()
    if (!ui.online) setUi({ online: true })
    // si mientras tanto se escribió algo, esta respuesta ya es vieja: se pide otra
    if (outbox.length || timers.size || w !== writes) stale = true
    else apply(r)
  } catch (e) {
    if (e instanceof NetError) { netDown(); if (netFails < 2) setTimeout(pull, 1000) }
    else if (e instanceof RevokedError) revoke(ui.user!.id, e.message)
    // la sesión vence (su duración la fija la API): se avisa por qué volvió la pantalla del PIN
    else if (e instanceof AuthError) { logout(); toast('Tu sesión se cerró: entra de nuevo con tu PIN') }
  } finally { pulling = false }
  if (stale) pull()
}
setInterval(pull, POLL_MS)
// al volver a la pantalla se pone al día de una vez, sin esperar el siguiente intervalo
document.addEventListener('visibilitychange', () => { if (!document.hidden) { drain(); pull() } })

function apply(r: SyncResult) {
  rev = r.rev
  if (r.data) {
    const d = r.full ? empty() : structuredClone(state)
    for (const [k, value] of Object.entries(r.data)) {
      if (k === 'settings' || k === 'room') { (d as unknown as Record<string, unknown>)[k] = value; continue }
      const list = d[k as Collection] as { id: string }[]
      for (const row of value as { id: string }[]) {
        const i = list.findIndex((x) => x.id === row.id)
        if (i >= 0) list[i] = row
        else list.push(row)
      }
    }
    for (const [k, ids] of Object.entries(r.deleted ?? {})) {
      (d[k as Collection] as { id: string }[]) = (d[k as Collection] as { id: string }[]).filter((x) => !ids!.includes(x.id))
    }
    state = d
    persist()
    // una huella guardada con un PIN viejo, o de alguien desactivado, ya no deja entrar sin red en esta tablet
    if (d.users.length) for (const [id, k] of Object.entries(known)) {
      const u = d.users.find((x) => x.id === id)
      if (!u || !u.active || u.pinRev !== k.user.pinRev) revoke(id, `${k.user.name} ya no tiene acceso con ese PIN`)
    }
    // un cambio de rol o una desactivación aplica de inmediato también en pantalla
    const self = d.users.find((u) => u.id === ui.user?.id)
    if (self && !self.active) return logout()
    if (self && self.role !== ui.user?.role) setUi({ user: self })
  }
  if (!ui.ready) setUi({ ready: true })
  else emit()
}

// ---------- impresión ----------
export interface Ticket {
  title: string
  subtitle?: string
  lines: { left: string; right?: string; note?: string; bold?: boolean }[]
  footer?: string[]
}
/** Excel de las cuentas cerradas entre dos días. Lo arma la API, que tiene todo el historial; por eso necesita conexión. */
export async function downloadClosedAccounts(from: string, to: string) {
  const res = await fetch(`${API}/reports/closed-accounts.xlsx?from=${from}&to=${to}`, { headers: { Authorization: `Bearer ${ui.token}` } }).catch(() => undefined)
  if (!res?.ok) return toast(res ? 'No se pudo generar el Excel' : 'Sin conexión: el Excel se genera en el servidor', 'error'), false
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await res.blob())
  a.download = `cuentas_${from}_a_${to}.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000) // el celular puede tardar en guardarlo
  return true
}
export const print = (t: Ticket) => setUi({ print: [...ui.print, t] })
export const clearPrint = () => setUi({ print: [] })

// ---------- permisos ----------
export const rolesFor = (perm: Perm): Role[] => (state.settings.perms?.[perm] as Role[] | undefined) ?? DEFAULT_PERMS[perm]
/** El admin siempre puede todo; los demás según lo que el admin haya dado o quitado. La API lo vuelve a revisar. */
export const can = (role: Role | undefined, perm: Perm) =>
  !!role && (FULL_ACCESS.includes(role) || (!ADMIN_ONLY.includes(perm) && rolesFor(perm).includes(role)))
export function setPerm(perm: Perm, role: Role, on: boolean) {
  if (FULL_ACCESS.includes(role) || ADMIN_ONLY.includes(perm)) return
  const cur = rolesFor(perm)
  set((d) => { d.settings.perms = { ...d.settings.perms, [perm]: on ? [...new Set([...cur, role])] : cur.filter((r) => r !== role) } })
  send('PUT', '/settings', { perms: state.settings.perms })
}
export function resetPerms() {
  set((d) => { d.settings.perms = {} })
  send('PUT', '/settings', { perms: {} })
}

// ---------- sesión ----------
const saveSession = () => { try { localStorage.setItem(KEY, JSON.stringify({ user: ui.user, token: ui.token })) } catch { /* */ } }

/** Huella del PIN para reconocerlo sin conexión. Sin crypto.subtle (http sin TLS) no hay entrada sin conexión. */
async function pinCheck(userId: string, pin: string) {
  if (!crypto.subtle) return ''
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`mc-pos:${userId}:${pin}`))
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
/** Quién de los que ya entraron en este dispositivo tiene ese PIN. */
async function knownByPin(pin: string) {
  for (const k of Object.values(known)) if (k.check && k.check === (await pinCheck(k.user.id, pin))) return k
}

function start(user: User, token: string) {
  setUi({ user, token, ready: !!state.settings.businessName, welcome: true })
  saveSession()
  // entrar con el PIN marca la entrada del turno (si ya había uno abierto, sigue ese)
  if (!state.attendance.some((a) => a.userId === user.id && !a.out)) set((d) => { d.attendance.push({ id: uid(), userId: user.id, in: now() }) })
  send('POST', '/auth/shift/start')
  rev = 0
  drain() // si había cambios esperando a esta persona, salen ahora
  pull()
}

export async function login(pin: string) {
  try {
    const r = await http<{ token: string; user: User }>('POST', '/auth/login', { pin }, undefined)
    known[r.user.id] = { user: r.user, token: r.token, check: await pinCheck(r.user.id, pin) }; save(KNOWN_KEY, known)
    start(r.user, r.token)
    return r.user
  } catch (e) {
    if (!(e instanceof NetError)) return void toast((e as Error).message, 'error')
    const k = await knownByPin(pin)
    if (!k) return void toast('Sin conexión: ese PIN aún no ha entrado en este dispositivo', 'error')
    setUi({ online: false })
    start(k.user, k.token)
    toast('Sin conexión: trabajas con lo guardado en este dispositivo')
    return k.user
  }
}

export const endWelcome = () => setUi({ welcome: false })

/** endShift: solo el botón Salir termina el turno. Una sesión vencida, un PIN cambiado o un acceso quitado no lo cierran. */
export function logout(endShift = false) {
  flush()
  if (endShift && ui.user) {
    const id = ui.user.id
    set((d) => { for (const a of d.attendance) if (a.userId === id && !a.out) a.out = now() })
    send('POST', '/auth/shift/end') // va con el token de quien sale; se borra cuando la API lo confirme (ver drain)
  }
  // los datos se quedan en el dispositivo: el siguiente en entrar (con o sin conexión) los necesita.
  // El token sí se borra si no tiene cambios por enviar: así quien use la tablet después no puede tomarlo.
  const id = ui.user?.id
  if (id && known[id] && !outbox.some((op) => op.userId === id)) { known[id].token = ''; save(KNOWN_KEY, known) }
  state = { ...state, invoices: state.invoices.map((i) => ({ ...i, customer: undefined })) }
  setUi({ user: undefined, token: undefined })
  try { localStorage.removeItem(KEY) } catch { /* */ }
}
if (ui.token) { drain(); pull() }

// ---------- catálogo (productos, mesas, convenios, insumos, subrecetas) ----------
type Coll = 'products' | 'tables' | 'convenios' | 'stock' | 'subRecipes'
export function upsert<K extends Coll>(key: K, item: State[K][number]) {
  set((d) => {
    const list = d[key] as { id: string }[]
    const i = list.findIndex((x) => x.id === item.id)
    if (i >= 0) list[i] = item
    else list.push(item)
  })
  sendLater(`${key}:${item.id}`, () => {
    const cur = (state[key] as { id: string }[]).find((x) => x.id === item.id)
    return cur ? ['PUT', `/${key}/${item.id}`, cur] : undefined
  })
}
export function remove(key: 'products' | 'tables' | 'subRecipes', id: string) {
  set((d) => { (d[key] as { id: string }[]) = (d[key] as { id: string }[]).filter((x) => x.id !== id) })
  send('DELETE', `/${key}/${id}`)
}
/** `chosen`: el PIN nuevo. Devuelve el que quedó (a una persona nueva sin PIN se lo genera la API), o null si no cambió. */
export async function saveUser(u: User, chosen?: string): Promise<string | null> {
  if (!ui.online) { toast('Sin conexión: el personal se edita cuando vuelva la red', 'error'); throw new Error('offline') }
  const self = !!chosen && u.id === ui.user?.id
  holdPull ||= self
  try {
    const r = await send<{ pin?: string | null }>('PUT', `/users/${u.id}`, { ...u, pin: chosen })
    if (r === QUEUED && chosen) {
      // un PIN no se queda escrito en la cola de la tablet: se descarta y se vuelve a intentar con red
      outbox = outbox.filter((x) => x.path !== `/users/${u.id}`); save(OUTBOX_KEY, outbox)
      setUi({ pending: outbox.length })
      toast('Se perdió la conexión: vuelve a confirmar el PIN', 'error')
      throw new Error('offline')
    }
    set((d) => { const i = d.users.findIndex((x) => x.id === u.id); if (i >= 0) d.users[i] = u; else d.users.push(u) })
    const pin = r === QUEUED ? null : r?.pin ?? chosen ?? null
    // con su propio PIN nuevo la pausa sigue hasta endOwnSession: así la ventana con el PIN no se cierra sola
    if (self && !pin) holdPull = false
    return pin
  } catch (e) { if (self) holdPull = false; throw e }
}
/** Solo quien no tiene historial: la API lo rechaza si ya vendió, marcó turno o movió caja (ahí se desactiva). */
export async function deleteUser(id: string) {
  if (!ui.online) { toast('Sin conexión: el personal se edita cuando vuelva la red', 'error'); throw new Error('offline') }
  await send('DELETE', `/users/${id}`)
  set((d) => { d.users = d.users.filter((x) => x.id !== id) })
}
/** Tras cambiar su propio PIN: la sesión y la huella de este dispositivo son del PIN viejo, así que se sale para
 *  entrar con el nuevo (y de paso se comprueba que quedó anotado). */
export function endOwnSession() {
  const id = ui.user?.id
  if (id) { delete known[id]; save(KNOWN_KEY, known) }
  holdPull = false
  logout()
}
export function setRoom(room: State['room']) {
  set((d) => { d.room = room })
  sendLater('room', () => ['PUT', '/room', state.room])
}
// Solo los campos que se tocaron: mandar todo pisaría el consecutivo que otra caja acaba de usar.
const settingsTouched = new Set<keyof Settings>()
export function updateSettings(patch: Partial<Settings>) {
  set((d) => { Object.assign(d.settings, patch) })
  Object.keys(patch).forEach((k) => settingsTouched.add(k as keyof Settings))
  sendLater('settings', () => {
    const body = Object.fromEntries([...settingsTouched].map((k) => [k, state.settings[k]]))
    settingsTouched.clear()
    return ['PUT', '/settings', body]
  })
}
export function toggleAvailable(p: Product) {
  set((d) => { d.products.find((x) => x.id === p.id)!.available = !p.available })
  send('PUT', `/products/${p.id}/available`, { available: !p.available })
}

// ---------- cuentas y pedidos ----------
function localOpen(d: State, id: string, tableId: string) {
  const n = d.accounts.filter((a) => a.tableId === tableId && a.status === 'open').length + 1
  d.accounts.push({ id, tableId, label: `Cuenta ${n}`, lines: [], status: 'open', openedAt: now(), openedBy: me() })
}
/** Abre una cuenta, o avisa y devuelve undefined si la caja está cerrada: toda venta tiene que caer en una caja. */
export function openAccount(tableId: string): string | undefined {
  if (!openCash()) {
    toast(can(ui.user?.role, 'caja') ? 'La caja está cerrada: ábrela en Caja antes de abrir cuentas' : 'La caja está cerrada: pide que la abran antes de abrir cuentas', 'error')
    return
  }
  const id = uid()
  set((d) => localOpen(d, id, tableId))
  send('POST', '/accounts', { id, tableId })
  return id
}

/** Unidades que quedan para vender de un producto en conteo (descuenta lo pendiente de enviar en todas las cuentas). */
export function remaining(p: Product, s: State = state) {
  if (p.count == null) return Infinity
  const reserved = s.accounts.filter((a) => a.status === 'open').flatMap((a) => a.lines).filter((l) => l.status === 'pending' && l.productId === p.id).reduce((x, l) => x + l.qty, 0)
  return p.count - reserved
}
export function setCount(p: Product, count: number | null) {
  const value = count == null ? null : Math.max(0, Math.round(count))
  set((d) => { d.products.find((x) => x.id === p.id)!.count = value })
  send('PUT', `/products/${p.id}/count`, { count: value })
}

export function addLine(accountId: string, p: Product, qty: number, comment: string) {
  if (remaining(p) < qty) return toast(`Solo quedan ${Math.max(0, remaining(p))} de ${p.name}`, 'error')
  const id = uid()
  set((d) => {
    const a = acc(d, accountId)
    const same = a.lines.find((l) => l.status === 'pending' && l.productId === p.id && l.comment === comment)
    if (same) same.qty += qty
    else a.lines.push({ id, productId: p.id, name: p.name, price: p.price, qty, comment, status: 'pending', by: me() })
  })
  send('POST', `/accounts/${accountId}/lines`, { id, productId: p.id, qty, comment })
}

export function updatePending(accountId: string, lineId: string, patch: Partial<Pick<OrderLine, 'qty' | 'comment'>>) {
  set((d) => {
    const a = acc(d, accountId)
    const l = a.lines.find((x) => x.id === lineId)!
    if (l.status !== 'pending') return
    const p = d.products.find((x) => x.id === l.productId)
    if (p && patch.qty && patch.qty > l.qty && remaining(p, d) < patch.qty - l.qty) return toast(`No quedan más ${p.name} en conteo`, 'error')
    Object.assign(l, patch)
    if (l.qty <= 0) a.lines = a.lines.filter((x) => x.id !== lineId)
  })
  sendLater(`line:${lineId}`, () => {
    const l = state.accounts.find((a) => a.id === accountId)?.lines.find((x) => x.id === lineId)
    return ['PATCH', `/accounts/${accountId}/lines/${lineId}`, l ? { qty: l.qty, comment: l.comment } : { qty: 0 }]
  })
}

/** Envía los pendientes: la API descuenta inventario por receta; aquí se imprime la comanda por estación. */
/** printTickets=false: venta rápida, quien cobra es quien prepara y no necesita comanda. */
export function sendOrder(accountId: string, printTickets = true) {
  flush() // cantidades y comentarios que se acaban de escribir salen en la comanda
  const a = state.accounts.find((x) => x.id === accountId)!
  const pending = a.lines.filter((l) => l.status === 'pending')
  if (!pending.length) return
  const table = state.tables.find((t) => t.id === a.tableId)?.name ?? '?'
  set((d) => {
    for (const l of acc(d, accountId).lines.filter((x) => x.status === 'pending')) {
      l.status = 'sent'; l.sentAt = now()
      const p = d.products.find((x) => x.id === l.productId)
      if (!p) continue
      if (p.count != null) p.count = Math.max(0, p.count - l.qty)
      for (const [itemId, q] of Object.entries(explode(p.recipe, d.subRecipes, l.qty))) {
        const it = d.stock.find((s) => s.id === itemId)
        if (it) it.qty -= q
      }
    }
  })
  send('POST', `/accounts/${accountId}/send`)
  const station = (id: string) => state.products.find((p) => p.id === id)?.station ?? 'cocina'
  const by = ui.user ? `${ui.user.name} (${ui.user.role})` : '?'
  for (const st of printTickets && state.settings.comandas ? (['cocina', 'barra'] as const) : []) {
    const ls = pending.filter((l) => station(l.productId) === st)
    if (!ls.length) continue
    print({
      title: `COMANDA ${st.toUpperCase()}`,
      subtitle: `Mesa ${table} · ${a.label}`,
      lines: ls.map((l) => ({ left: `${l.qty} × ${l.name}`, note: l.comment, bold: true })),
      footer: [`Pidió: ${by}`, new Date().toLocaleString('es-CO')],
    })
  }
  toast('Pedido enviado')
}

// Las anulaciones esperan a la API: ella revisa el PIN de quien autoriza. Sin PIN = el usuario actual tiene el permiso.
async function voidOp(path: string, reason: string, authPin: string | undefined, local: (d: State) => void, extra = {}) {
  // sin conexión la API no puede revisar el PIN: debe ser de alguien con permiso que ya entró en este dispositivo
  if (!ui.online && authPin) {
    const k = await knownByPin(authPin)
    if (!k || !can(k.user.role, 'anular')) throw new Error('Sin conexión: el PIN debe ser de un admin que ya haya entrado en este dispositivo')
  }
  await send('POST', path, { reason, authPin, ...extra })
  set(local)
}
export const voidLine = (accountId: string, lineId: string, reason: string, authPin?: string) =>
  voidOp(`/accounts/${accountId}/lines/${lineId}/void`, reason, authPin, (d) => {
    const a = acc(d, accountId)
    a.lines.find((l) => l.id === lineId)!.status = 'void'
    if (a.lines.every((l) => l.status === 'void')) Object.assign(a, { status: 'void', closedAt: now(), closedBy: me() })
  })
export const voidAccount = (accountId: string, reason: string, authPin?: string) =>
  voidOp(`/accounts/${accountId}/void`, reason, authPin, (d) => { Object.assign(acc(d, accountId), { status: 'void', closedAt: now(), closedBy: me() }) })

/** Cierra una cuenta sin nada que cobrar para liberar la mesa: si nunca tuvo productos se borra, si todo se anuló queda como anulada. */
export function closeEmpty(accountId: string) {
  const a = state.accounts.find((x) => x.id === accountId)
  if (!a || a.status !== 'open' || a.lines.some((l) => l.status !== 'void')) return
  set((d) => {
    if (!a.lines.length) d.accounts = d.accounts.filter((x) => x.id !== accountId)
    else Object.assign(acc(d, accountId), { status: 'void', closedAt: now(), closedBy: me() } satisfies Partial<Account>)
  })
  send('POST', `/accounts/${accountId}/close-empty`)
}

/** Borra una cuenta de prueba con su factura, anulaciones y foto; la API devuelve los insumos al inventario. */
export async function deleteAccount(id: string) {
  try { await send('DELETE', `/accounts/${id}`) } catch { return false }
  set((d) => {
    d.accounts = d.accounts.filter((a) => a.id !== id)
    d.invoices = d.invoices.filter((i) => i.accountId !== id)
    d.voids = d.voids.filter((v) => v.accountId !== id)
  })
  return true
}

/** Separa líneas a una cuenta nueva de la misma mesa (para pagar en dos cuentas). */
export function moveLines(accountId: string, lineIds: string[]) {
  const id = uid()
  set((d) => {
    const from = acc(d, accountId)
    localOpen(d, id, from.tableId)
    acc(d, id).lines = from.lines.filter((l) => lineIds.includes(l.id))
    from.lines = from.lines.filter((l) => !lineIds.includes(l.id))
  })
  send('POST', `/accounts/${accountId}/move`, { newId: id, lineIds })
  return id
}

export function setConvenio(accountId: string, convenioId?: string) {
  set((d) => { acc(d, accountId).convenioId = convenioId })
  send('PATCH', `/accounts/${accountId}`, { convenioId: convenioId ?? null })
}
export function renameAccount(accountId: string, label: string) {
  set((d) => { acc(d, accountId).label = label })
  sendLater(`label:${accountId}`, () => ['PATCH', `/accounts/${accountId}`, { label: state.accounts.find((a) => a.id === accountId)?.label ?? label }])
}

export const openCash = () => state.cashSessions.find((c) => !c.closedAt)

/** Cobra: la API numera la factura y la devuelve; aquí se imprime. */
export async function pay(accountId: string, payments: Payment[], customer?: Customer, printTicket = true): Promise<Invoice | undefined> {
  if (!openCash()) return toast('Primero abre la caja', 'error'), undefined
  const a = state.accounts.find((x) => x.id === accountId)!
  if (paid(payments) !== accountTotals(a, state.convenios, state.settings.taxRate).total) return toast('Los pagos no suman el total', 'error'), undefined
  try {
    const res = await send<Invoice>('POST', `/accounts/${accountId}/pay`, { payments: payments.filter((p) => p.amount > 0), customer })
    // Sin conexión: se cobra igual y se entrega un comprobante provisional; la API numera la factura al volver la red.
    const inv = res !== QUEUED && res?.number ? res : provisional(a, payments, customer)
    set((d) => {
      d.invoices.push(inv)
      Object.assign(acc(d, accountId), { status: 'paid', invoiceId: inv.id, closedAt: inv.at, closedBy: me() } satisfies Partial<Account>)
    })
    if (printTicket) print(invoiceTicket(inv)) // en venta rápida se reimprime desde Facturación si el cliente la pide
    return inv
  } catch { return undefined }
}

function provisional(a: Account, payments: Payment[], customer?: Customer): Invoice {
  const t = accountTotals(a, state.convenios, state.settings.taxRate)
  return {
    id: `tmp-${uid()}`, number: 'PROVISIONAL', kind: customer ? 'FE' : 'POS', at: now(), accountId: a.id,
    tableName: state.tables.find((x) => x.id === a.tableId)?.name ?? '?', cashSessionId: openCash()?.id ?? '', cashierId: me(), customer,
    lines: a.lines.filter((l) => l.status !== 'void').map(({ productId, name, qty, price }) => ({ productId, name, qty, price })),
    gross: t.gross, discount: t.discount, total: t.total, tax: t.tax, payments: payments.filter((p) => p.amount > 0),
    cufe: '', emailStatus: customer ? 'simulado' : 'n/a',
  }
}

/** Precuenta: lo consumido hasta ahora, sin valor fiscal. */
export function preBill(accountId: string) {
  const a = state.accounts.find((x) => x.id === accountId)!
  const t = accountTotals(a, state.convenios, state.settings.taxRate)
  const conv = state.convenios.find((c) => c.id === a.convenioId)
  print({
    title: 'PRECUENTA',
    subtitle: `${state.settings.businessName}
Mesa ${state.tables.find((x) => x.id === a.tableId)?.name} · ${a.label}
Abierta ${new Date(a.openedAt).toLocaleString('es-CO')}`,
    lines: [
      ...a.lines.filter((l) => l.status !== 'void').map((l) => ({ left: `${l.qty} × ${l.name}`, right: fmt(l.qty * l.price), note: l.status === 'pending' ? 'sin enviar' : undefined })),
      ...(t.discount ? [{ left: `Descuento ${conv?.name ?? ''}`, right: '-' + fmt(t.discount) }] : []),
      { left: 'TOTAL A PAGAR', right: fmt(t.total), bold: true },
      { left: `${state.settings.taxName} ${state.settings.taxRate}% incluido`, right: fmt(t.tax) },
    ],
    footer: ['Documento informativo, no es factura', `Atendió: ${state.users.find((u) => u.id === a.openedBy)?.name ?? ''}`, new Date().toLocaleString('es-CO')],
  })
}

export function invoiceTicket(inv: Invoice): Ticket {
  const s = state.settings
  return {
    title: s.businessName,
    subtitle: inv.number === 'PROVISIONAL'
      ? `NIT ${s.nit}\n${s.address}\nCOMPROBANTE PROVISIONAL (sin conexión)`
      : `NIT ${s.nit}\n${s.address}\n${inv.kind === 'FE' ? 'Factura electrónica de venta' : 'Documento equivalente POS electrónico'} ${inv.number}`,
    lines: [
      ...inv.lines.map((l) => ({ left: `${l.qty} × ${l.name}`, right: fmt(l.qty * l.price) })),
      ...(inv.discount ? [{ left: 'Descuento convenio', right: '-' + fmt(inv.discount) }] : []),
      { left: 'TOTAL', right: fmt(inv.total), bold: true },
      { left: `${s.taxName} ${s.taxRate}% incluido`, right: fmt(inv.tax) },
      ...inv.payments.map((p) => ({ left: p.method, right: fmt(p.amount) })),
    ],
    footer: [
      ...(inv.customer ? [`Cliente: ${inv.customer.name}`, `${inv.customer.docType} ${inv.customer.doc}`, `Enviada a ${inv.customer.email} (simulado)`] : ['Consumidor final']),
      `Mesa ${inv.tableName} · ${new Date(inv.at).toLocaleString('es-CO')}`,
      inv.cufe ? `CUFE/CUDE (simulado): ${inv.cufe}` : 'La factura se emite al volver la conexión; se puede reimprimir en Facturación',
    ],
  }
}
const fmt = (n: number) => '$' + n.toLocaleString('es-CO')

export const voidInvoice = (id: string, reason: string, authPin?: string) =>
  voidOp(`/invoices/${id}/void`, reason, authPin, (d) => { const inv = d.invoices.find((i) => i.id === id); if (inv) inv.voided = true })

/** Corrige precios de una factura ya cobrada. Los totales los calcula la API y llegan con /sync. */
export const correctInvoice = (id: string, prices: number[], amounts: number[], reason: string, authPin?: string) =>
  voidOp(`/invoices/${id}/correct`, reason, authPin, () => {}, { prices, amounts })

// ---------- caja ----------
export async function openCashSession(base: number) {
  try { await send('POST', '/cash/open', { base }) } catch { return false }
  set((d) => { d.cashSessions.push({ id: uid(), openedAt: now(), openedBy: me(), base }) }) // el id real llega con /sync
  toast('Caja abierta')
  return true
}
/** Una caja por día: si la de hoy se cerró por error, un administrador la reabre con su base y sus ventas. */
export async function reopenCashSession() {
  try { await send('POST', '/cash/reopen') } catch { return false }
  set((d) => { Object.assign(d.cashSessions.at(-1)!, { closedAt: undefined, closedBy: undefined, countedCash: undefined } satisfies Partial<CashSession>) })
  toast('Caja de hoy reabierta')
  return true
}

export async function closeCashSession(countedCash: number, note: string) {
  try { await send('POST', '/cash/close', { countedCash, note }) } catch { return false }
  set((d) => { Object.assign(d.cashSessions.find((c) => !c.closedAt)!, { closedAt: now(), closedBy: me(), countedCash, note } satisfies Partial<CashSession>) })
  return true
}

// ---------- inventario ----------
export function adjustStock(itemId: string, delta: number, note = 'Ajuste manual') {
  set((d) => { d.stock.find((s) => s.id === itemId)!.qty += delta })
  send('POST', `/stock/${itemId}/adjust`, { delta, note })
}

export interface PurchaseLineInput { itemId?: string; newItem?: Omit<StockItem, 'id' | 'qty' | 'cost'>; qty: number; unitCost: number }

/** Factura de compra: la API suma cantidades, recalcula el costo promedio y crea los insumos nuevos. */
export async function registerPurchase(supplier: string, number: string, lines: PurchaseLineInput[]) {
  try {
    const res = await send('POST', '/purchases', { supplier, number, lines })
    toast(res === QUEUED ? 'Sin conexión: la compra se registra al volver la red' : 'Factura de compra registrada, inventario actualizado')
    return true
  } catch { return false }
}

/** Foto o PDF (en base64) del comprobante de una transferencia. Va por la cola, después del cobro: también se guarda si se cobró sin red. */
export function saveProof(accountId: string, image: string) { send('POST', `/accounts/${accountId}/proof`, { image }) }

/** La foto no viaja en la sincronización (pesa): se pide solo cuando alguien la abre en Facturación. null = la venta no tiene comprobante; undefined = no se pudo consultar. */
export async function proofUrl(accountId: string): Promise<{ url: string; pdf: boolean } | null | undefined> {
  const res = await fetch(`${API}/accounts/${accountId}/proof`, { headers: { Authorization: `Bearer ${ui.token}` } }).catch(() => undefined)
  if (res?.status === 404) return null
  if (!res?.ok) return undefined
  const blob = await res.blob()
  return { url: URL.createObjectURL(blob), pdf: blob.type === 'application/pdf' }
}
