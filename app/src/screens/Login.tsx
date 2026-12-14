import { useState } from 'react'
import { APP_NAME } from '../config.ts'
import { login } from '../store.ts'
import { Keypad, SyncBanner, ThemeToggle } from '../ui.tsx'

// La puerta del speakeasy: se entra con contraseña (PIN). Entrar marca la entrada del turno; "Salir" la salida.
export default function Login() {
  const [pin, setPin] = useState('')

  return (
    <div className="door">
      <ThemeToggle />
      <SyncBanner />
      <div className="stack" style={{ justifyItems: 'center', gap: '1.5rem' }}>
        <div className="sign">{APP_NAME.split(' ').map((w) => <div key={w}>{w.toUpperCase()}</div>)}</div>
        <p className="muted" style={{ margin: 0 }}>¿Cuál es la contraseña? Al entrar empieza tu turno.</p>
        <Keypad value={pin} onChange={setPin} onDone={(p) => { setPin(''); void login(p) }} />
      </div>
    </div>
  )
}
