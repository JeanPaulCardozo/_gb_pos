import { Check, Dices } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ROLE_LABEL } from '../config.ts'
import { uid } from '../logic.ts'
import { deleteUser, endOwnSession, saveUser, toast, useStore, useUi } from '../store.ts'
import type { Role, User } from '../types.ts'
import { Modal } from '../ui.tsx'

const hours = (a: { in: string; out?: string }) => ((a.out ? +new Date(a.out) : Date.now()) - +new Date(a.in)) / 36e5

export default function Personal() {
  const s = useStore()
  const [edit, setEdit] = useState<User>()
  const since = Date.now() - 7 * 864e5
  const onShift = s.attendance.filter((a) => !a.out)

  return (
    <div className="stack">
      <h1>Personal</h1>
      <div className="card">
        <h3>En turno ahora</h3>
        {onShift.length ? <div className="row">{onShift.map((a) => <span key={a.id} className="pill ok">{s.users.find((u) => u.id === a.userId)?.name} · desde {new Date(a.in).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}</span>)}</div>
          : <p className="muted">Nadie está en turno. El turno empieza al entrar con el PIN y termina con Salir.</p>}
      </div>

      <div className="card scroll">
        <div className="row spread"><h3>Equipo</h3><button className="sm" onClick={() => setEdit({ id: uid(), name: '', role: 'mesero', active: true })}>+ Nuevo</button></div>
        <table>
          <thead><tr><th>Nombre</th><th>Rol</th><th className="num">Horas (7 días)</th><th>Estado</th><th /></tr></thead>
          <tbody>{s.users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td><td>{ROLE_LABEL[u.role]}</td>
              <td className="num">{s.attendance.filter((a) => a.userId === u.id && +new Date(a.in) > since).reduce((x, a) => x + hours(a), 0).toFixed(1)}</td>
              <td><span className={`pill ${u.active ? 'ok' : ''}`}>{u.active ? 'Activo' : 'Inactivo'}</span></td>
              <td><button className="sm" onClick={() => setEdit(u)}>Editar</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>

      <div className="card scroll">
        <h3>Registro de ingresos</h3>
        <table>
          <thead><tr><th>Empleado</th><th>Entrada</th><th>Salida</th><th className="num">Horas</th></tr></thead>
          <tbody>{[...s.attendance].reverse().slice(0, 100).map((a) => (
            <tr key={a.id}><td>{s.users.find((u) => u.id === a.userId)?.name}</td><td>{new Date(a.in).toLocaleString('es-CO')}</td><td>{a.out ? new Date(a.out).toLocaleString('es-CO') : <span className="pill ok">en turno</span>}</td><td className="num">{hours(a).toFixed(2)}</td></tr>
          ))}</tbody>
        </table>
        {!s.attendance.length && <p className="muted">Sin registros todavía.</p>}
      </div>
      {edit && <UserForm initial={edit} onClose={() => setEdit(undefined)} />}
    </div>
  )
}

const randomPin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0')

function UserForm({ initial, onClose }: { initial: User; onClose: () => void }) {
  const { users } = useStore()
  const { user: current } = useUi()
  const [u, setU] = useState(initial)
  const [draft, setDraft] = useState('') // el PIN escrito o generado, aún sin confirmar
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [pin, setPin] = useState<string>()
  const isNew = !users.some((x) => x.id === u.id)
  // su propio PIN: la sesión es del viejo, así que la app sale sola para entrar con el nuevo
  const ownPin = !!pin && u.id === current?.id
  const [left, setLeft] = useState(10)
  useEffect(() => {
    if (!ownPin) return
    if (left <= 0) return endOwnSession()
    const t = setTimeout(() => setLeft(left - 1), 1000)
    return () => clearTimeout(t)
  }, [ownPin, left])
  const save = async (newPin?: string) => {
    if (busy) return
    if (u.role !== 'admin' && users.filter((x) => x.role === 'admin' && x.active && x.id !== u.id).length === 0) return toast('Debe quedar al menos un admin activo', 'error')
    setBusy(true)
    try {
      const p = await saveUser(u, newPin)
      if (p) return setPin(p)
      if (isNew) toast('No llegó el PIN nuevo: edita a la persona y genera otro', 'error')
      onClose()
    } catch { /* la API ya avisó */ } finally { setBusy(false) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(pin!); toast('PIN copiado') } catch { toast('No se pudo copiar: anótalo', 'error') }
  }
  // la API solo guarda la huella del PIN: después de esta ventana no se puede consultar, así que solo se cierra con "Listo"
  if (pin) return (
    <Modal title={`PIN de ${u.name}`} onClose={onClose} sticky>
      <div className="stack">
        <button className="pin-shown ghost" aria-label={`PIN nuevo ${pin}, toca para copiar`} onClick={copy}>{pin}</button>
        {ownPin ? <>
          <p className="muted">Toca el PIN para copiarlo. Es tu PIN nuevo: no se vuelve a mostrar.</p>
          <p className="neon" role="alert">Por seguridad, la app se cerrará en {left} s. Entra de nuevo con tu PIN nuevo.</p>
          <button className="primary" onClick={endOwnSession}>Salir ahora</button>
        </> : <>
          <p className="muted">Toca el PIN para copiarlo. Entrégaselo a {u.name}: no se vuelve a mostrar y, si lo olvida, hay que generar uno nuevo.</p>
          <button className="primary" onClick={onClose}>Listo, ya lo anoté</button>
        </>}
      </div>
    </Modal>
  )
  if (deleting) return (
    <Modal title={`¿Eliminar a ${u.name}?`} onClose={() => setDeleting(false)}>
      <div className="stack">
        <p>Sale de la lista de personal y su PIN deja de servir. Solo se puede con alguien que aún no tiene ventas, turnos ni movimientos de caja; si ya los tiene, desmarca "Activo".</p>
        <div className="row">
          <button className="danger" onClick={async () => { try { await deleteUser(u.id); toast(`${u.name} eliminado`); onClose() } catch { setDeleting(false) } }}>Eliminar</button>
          <button onClick={() => setDeleting(false)}>Cancelar</button>
        </div>
      </div>
    </Modal>
  )
  return (
    <Modal title={u.name || 'Nuevo empleado'} onClose={onClose}>
      <div className="stack">
        <label className="stack">Nombre<input value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></label>
        <label className="stack">Rol<select value={u.role} onChange={(e) => setU({ ...u, role: e.target.value as Role })}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <div className="stack" style={{ gap: '.5rem' }}>
          {/* texto con teclado numérico, no type=number: ese borra los ceros del inicio (012345) */}
          <label className="stack">{isNew ? 'PIN' : 'PIN nuevo'} (6 números)
            <input className="pin-input" inputMode="numeric" autoComplete="off" maxLength={6} value={draft} onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))} />
          </label>
          <div className="row">
            <button onClick={() => setDraft(randomPin())}><Dices size={18} aria-hidden /> Generar PIN</button>
            {!isNew && <button className="primary" disabled={draft.length !== 6 || busy || !u.name.trim()} onClick={() => save(draft)}><Check size={18} aria-hidden /> Confirmar PIN</button>}
          </div>
          <p className="muted" style={{ fontSize: '.85rem' }}>{isNew ? 'Escríbelo o genéralo; queda al guardar. Si lo dejas vacío, el sistema pone uno.'
            : `Escríbelo o genéralo. Al confirmar, el PIN actual deja de servir${u.id === current?.id ? ' y la app se cierra para que entres con el nuevo' : ''}.`}</p>
        </div>
        <label className="row"><input type="checkbox" checked={u.active} onChange={(e) => setU({ ...u, active: e.target.checked })} /> Activo</label>
        <button className="primary" disabled={!u.name.trim() || busy || (isNew && !!draft && draft.length !== 6)} onClick={() => (!isNew && draft ? toast('Confirma el PIN nuevo o borra el campo', 'error') : save(draft || undefined))}>Guardar</button>
        {!isNew && u.id !== current?.id && <button className="ghost danger" style={{ justifySelf: 'start' }} onClick={() => setDeleting(true)}>Eliminar</button>}
      </div>
    </Modal>
  )
}
