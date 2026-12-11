import { createRoot } from 'react-dom/client'
import Shell from './Shell'
import 'leaflet/dist/leaflet.css'
import './styles.css'

createRoot(document.getElementById('root')!).render(<Shell />)
