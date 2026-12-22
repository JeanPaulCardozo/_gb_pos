import { useEffect, useState } from 'react'
import { APP_NAME, FULL_ACCESS, ROLE_LABEL, type Perm } from './config.ts'
import { can, endWelcome, logout, openCash, useStore, useUi } from './store.ts'
import { Armchair, ChartLine, ChefHat, EllipsisVertical, FileDown, FileText, Handshake, KeyRound, LogOut, Package, PanelLeftClose, PanelLeftOpen, ReceiptText, Settings, Users, Wallet, type LucideIcon } from 'lucide-react'
import { Modal, PrintHost, SyncBanner, ThemeToggle, Toast } from './ui.tsx'
import type { User } from './types.ts'
import Login from './screens/Login.tsx'
import Mesas from './screens/Mesas.tsx'
import Cuenta from './screens/Cuenta.tsx'
import Cuentas from './screens/Cuentas.tsx'
import Caja from './screens/Caja.tsx'
import Menu from './screens/Menu.tsx'
import Inventario from './screens/Inventario.tsx'
import Compras from './screens/Compras.tsx'
import Facturacion from './screens/Facturacion.tsx'
import Reportes from './screens/Reportes.tsx'
import Personal from './screens/Personal.tsx'
import { Ajustes, Convenios, Permisos } from './screens/Ajustes.tsx'

// Menú lateral: agregar una sección = una línea aquí.
const NAV: { id: string; label: string; icon: LucideIcon; perm: Perm }[] = [
  { id: 'mesas', label: 'Salón', icon: Armchair, perm: 'mesas.ver' },
  { id: 'cuentas', label: 'Cuentas', icon: ReceiptText, perm: 'cuentas' },
  { id: 'caja', label: 'Caja', icon: Wallet, perm: 'caja' },
  { id: 'menu', label: 'Menú y recetas', icon: ChefHat, perm: 'menu.ver' },
  { id: 'inventario', label: 'Inventario', icon: Package, perm: 'inventario.ver' },
  { id: 'compras', label: 'Compras', icon: FileDown, perm: 'compras' },
  { id: 'facturacion', label: 'Facturación', icon: FileText, perm: 'facturacion' },
  { id: 'reportes', label: 'Reportes', icon: ChartLine, perm: 'reportes' },
  { id: 'personal', label: 'Personal', icon: Users, perm: 'personal' },
  { id: 'permisos', label: 'Permisos', icon: KeyRound, perm: 'ajustes' },
  { id: 'convenios', label: 'Convenios', icon: Handshake, perm: 'convenios' },
  { id: 'ajustes', label: 'Ajustes', icon: Settings, perm: 'ajustes' },
]

// En el celular solo estas van en la barra; el resto, en el botón de 3 puntos.
const ESSENTIAL = ['mesas', 'cuentas', 'caja', 'ajustes']

const MINI_KEY = 'mc-menu-mini'

/** id: la cuenta, o el cierre de caja si view es 'caja'. cashId: cierre al que vuelve el detalle de una cuenta. */
export type Go = (view: string, id?: string, cashId?: string) => void

export default function App() {
  const { user, ready, online } = useUi()
  if (user && !ready) return <div className="door"><p className="muted">{online ? 'Cargando…' : 'Sin conexión, y este dispositivo aún no tiene datos guardados. Se carga solo al volver la red.'}</p></div>
  // key: cada ingreso empieza en el Salón, sin heredar la pantalla del usuario anterior
  return user ? <Shell key={user.id} user={user} /> : <><Login /><Toast /></>
}

/** Saludo al entrar con el PIN (no al recargar la página): se va solo, o antes si se toca. */
function Welcome({ name }: { name: string }) {
  const [leaving, setLeaving] = useState(false)
  // 2,8 s = el eco de luz se abre y las líneas entran (≈1,4 s), se leen y salen; el CSS lleva el mismo reloj
  useEffect(() => { const t = setTimeout(endWelcome, 2800); return () => clearTimeout(t) }, [])
  // tocarlo no lo corta en seco: sale con una transición corta
  const skip = () => { if (!leaving) { setLeaving(true); setTimeout(endWelcome, 260) } }
  const h = new Date().getHours()
  return (
    <div className={`welcome ${leaving ? 'leaving' : ''}`} role="status" onClick={skip}>
      <div><p>{h >= 5 && h < 12 ? 'Buenos días' : h >= 12 && h < 18 ? 'Buenas tardes' : 'Buenas noches'}</p><div className="sign">{name}</div><p>Suerte en este inicio de turno</p></div>
    </div>
  )
}

function Shell({ user }: { user: User }) {
  const s = useStore()
  const { welcome } = useUi()
  const [nav, setNav] = useState<{ view: string; id?: string; cashId?: string }>({ view: 'mesas' })
  const go: Go = (view, id, cashId) => setNav({ view, id, cashId })
  const [more, setMore] = useState(false)
  // menú minimizado: solo íconos, para que la sección ocupe el ancho; la elección queda en este navegador
  const [mini, setMini] = useState(() => localStorage.getItem(MINI_KEY) === '1')
  const toggleMini = () => { localStorage.setItem(MINI_KEY, mini ? '0' : '1'); setMini(!mini) }
  const miniLabel = mini ? 'Expandir menú' : 'Minimizar menú'
  const role = user.role
  const allowed = NAV.filter((n) => (n.id === 'permisos' ? !!role && FULL_ACCESS.includes(role) : can(role, n.perm)))
  const view = nav.view === 'cuenta' || allowed.some((n) => n.id === nav.view) ? nav.view : 'mesas'
  const extras = allowed.filter((n) => !ESSENTIAL.includes(n.id))
  const cash = openCash()
  const openCount = s.accounts.filter((a) => a.status === 'open' && a.lines.length).length

  return (
    <div className={`app ${mini ? 'mini' : ''}`}>
      <nav className="side" aria-label="Secciones">
        <button className="mini-toggle" onClick={toggleMini} aria-label={miniLabel} title={miniLabel}>{mini ? <PanelLeftOpen size={20} aria-hidden /> : <PanelLeftClose size={20} aria-hidden />}</button>
        <div className="brand">{APP_NAME}</div>
        {allowed.map((n) => (
          <button key={n.id} title={mini ? n.label : undefined} className={`${view === n.id || (n.id === 'mesas' && view === 'cuenta') ? 'active' : ''} ${ESSENTIAL.includes(n.id) ? '' : 'extra'}`} onClick={() => go(n.id)}>
            <n.icon className="nav-ico" size={20} aria-hidden /><span className="nav-label">{n.label}</span>
            {n.id === 'cuentas' && openCount > 0 && <span className="badge">{openCount}</span>}
          </button>
        ))}
        <button className={`more ${extras.some((n) => n.id === view) ? 'active' : ''}`} aria-label="Más opciones" aria-haspopup="dialog" onClick={() => setMore(true)}>
          <EllipsisVertical className="nav-ico" size={20} aria-hidden /><span className="nav-label">Más</span>
        </button>
        <div className="who">
          <span className="avatar" aria-hidden title={user.name}>{user.name[0]}</span>
          <span className="who-text"><b>{user.name}</b><small>{ROLE_LABEL[role]}</small></span>
          <span className={`dot ${cash ? 'ok' : ''}`} title={cash ? 'Caja abierta' : 'Caja cerrada'} />
          <div className="who-actions">
            <ThemeToggle />
            <button className="ghost" onClick={() => logout(true)} aria-label="Salir y terminar turno" title="Salir y terminar turno"><LogOut size={20} aria-hidden /></button>
          </div>
        </div>
      </nav>
      <main key={view + (nav.id ?? '')} className="page">
        <SyncBanner />
        {view === 'mesas' && <Mesas go={go} />}
        {view === 'cuenta' && nav.id && <Cuenta accountId={nav.id} cashId={nav.cashId} go={go} />}
        {view === 'cuentas' && <Cuentas go={go} />}
        {view === 'caja' && <Caja closingId={nav.id} go={go} />}
        {view === 'menu' && <Menu />}
        {view === 'inventario' && <Inventario />}
        {view === 'compras' && <Compras />}
        {view === 'facturacion' && <Facturacion />}
        {view === 'reportes' && <Reportes />}
        {view === 'personal' && <Personal />}
        {view === 'permisos' && <Permisos />}
        {view === 'convenios' && <Convenios />}
        {view === 'ajustes' && <Ajustes />}
      </main>
      {more && (
        <Modal title="Más opciones" onClose={() => setMore(false)}>
          <div className="grid" style={{ '--min': '130px' } as React.CSSProperties}>
            {extras.map((n) => <button key={n.id} aria-current={view === n.id ? 'page' : undefined} onClick={() => { go(n.id); setMore(false) }}><n.icon size={20} aria-hidden /> {n.label}</button>)}
          </div>
          <div className="row spread" style={{ marginTop: '1rem' }}>
            <span>{user.name} <span className="muted">· {ROLE_LABEL[role]}</span></span>
            <div className="row"><ThemeToggle /><button className="danger" onClick={() => logout(true)}><LogOut size={18} aria-hidden /> Salir y terminar turno</button></div>
          </div>
        </Modal>
      )}
      {welcome && <Welcome name={user.name} />}
      <PrintHost />
      <Toast />
    </div>
  )
}
