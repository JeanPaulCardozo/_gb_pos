import { createRoot } from 'react-dom/client'
import './styles.css'
import App from './App.tsx'
import MenuPublico from './screens/MenuPublico.tsx'

// La app queda guardada en la tablet para abrir sin conexión (en `npm run dev` no, para no servir código viejo).
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js')

// #menu es lo que abre el QR de las mesas: el menú para clientes, sin entrar
createRoot(document.getElementById('root')!).render(location.hash === '#menu' ? <MenuPublico /> : <App />)
