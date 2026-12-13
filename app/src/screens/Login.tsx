import { useState } from 'react'
import { APP_NAME } from '../config.ts'
import { clock, login, toast } from '../store.ts'
import { Keypad, SyncBanner, ThemeToggle } from '../ui.tsx'

// La puerta del speakeasy: se entra con contraseña (PIN).
export default function Login() {
  const [pin, setPin] = useState('')
  const [mode, setMode] = useState<'entrar' | 'turno'>('entrar')

  const done = async (p: string) => {
    setPin('')
    if (mode === 'entrar') return void login(p) // si el PIN no sirve, login avisa
    const r = await clock(p)
    if (!r) return
    toast(`${r.user.name}: ${r.action} registrada ${new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}`)
  }

  return (
    <div className="door">
      <ThemeToggle />
      <SyncBanner />
      <div className="stack" style={{ justifyItems: 'center', gap: '1.5rem' }}>
        <div className="sign">{APP_NAME.split(' ').map((w) => <div key={w}>{w.toUpperCase()}</div>)}</div>
        <div className="seg" style={{ width: 'min(260px, 100%)' }}>
          <button aria-pressed={mode === 'entrar'} onClick={() => setMode('entrar')}>Entrar</button>
          <button aria-pressed={mode === 'turno'} onClick={() => setMode('turno')}>Marcar turno</button>
        </div>
        <p className="muted" style={{ margin: 0 }}>{mode === 'entrar' ? '¿Cuál es la contraseña?' : 'Marca tu entrada o salida'}</p>
        <Keypad value={pin} onChange={setPin} onDone={done} />
      </div>
    </div>
  )
}
