import { useEffect, useState } from 'react'
import { servicesOf } from './model/scenario'
import type { Location, Policy, Service } from './model/scenario'
import type { PersonState, Reason } from './model/operation'
import type { CoverageLayer } from './model/coverage'

export const format = (value: number | null | undefined, digits = 1) => value == null || Number.isNaN(value) ? '—' :
  value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
export const count = (value: number) => format(value, Number.isInteger(value) ? 0 : 1)
export const percent = (fraction: number) => format(fraction * 100, 1) + '%'
export const duration = (seconds: number) => seconds < .1 ? 'under 0.1 s' : seconds < 10 ? format(seconds, 2) + ' s' :
  seconds < 90 ? Math.round(seconds) + ' s' : format(seconds / 60, 1) + ' min'

export const policyLabel: Record<Policy, string> = { earliest: 'Earliest arrival', random: 'Feasible random' }
export const serviceLabel: Record<Service, string> = { reception: 'Safe reception', shelter: 'Shelter', care1: 'Lower-level care', care2: 'Higher-level care' }

export type Entity = 'origin' | 'base' | 'fuel' | 'reception' | 'shelter' | 'care1' | 'care2' | 'site'
export const entityLabel: Record<Entity, string> = { origin: 'Awaiting rescue', base: 'Operating base', fuel: 'Refuel point',
  reception: 'Safe reception', shelter: 'Shelter', care1: 'Lower-level care', care2: 'Higher-level care', site: 'Unused site' }
/** The symbol shown for a facility with several capabilities: the most specialised one. */
export function entityOf(location: Location): Entity {
  if (location.kind === 'rescue') return 'origin'
  if (location.kind === 'base') return 'base'
  const services = servicesOf(location)
  for (const service of ['care2', 'care1', 'reception', 'shelter'] as const) if (services.includes(service)) return service
  return location.kind === 'fuel' || location.refuel ? 'fuel' : 'site'
}
export const capabilities = (location: Location) => [
  ...(location.kind === 'rescue' ? ['Rescue origin'] : []),
  ...(location.kind === 'base' ? ['Operating base'] : []),
  ...(location.kind === 'fuel' || (location.kind !== 'rescue' && location.refuel) ? ['Refuel'] : []),
  ...servicesOf(location).map(service => serviceLabel[service]),
]

const stroke = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'
const path = (d: string) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path ' + stroke + ' d="' + d + '"/></svg>'
export const glyph: Record<Entity | 'aircraft', string> = {
  origin: path('M12 5.5a2 2 0 1 0 0.01 0M7 12l5-1.5 5 1.5M12 10.5V15m0 0-3 5m3-5 3 5'),
  base: path('M7 5v14M17 5v14M7 12h10'),
  fuel: path('M12 3.5c3.5 4.2 5.5 7.2 5.5 10a5.5 5.5 0 0 1-11 0c0-2.8 2-5.8 5.5-10z'),
  reception: path('M7 21V4m0 1h11l-2.5 4L18 13H7'),
  shelter: path('M3.5 11 12 4l8.5 7M6 10v10h12V10'),
  care1: path('M12 6v12M6 12h12'),
  care2: path('M5 4h14v16H5zM12 8v8M8 12h8'),
  site: path('M12 12h.01'),
  aircraft: path('M4 5h16M12 5v4m-5 3.500c0-2 2.2-3.5 5-3.5s5 1.5 5 3.500S15 17 12 17s-5-2.500-5-4.500zM17 12.500h4M9 17l-1 3m7-3 1 3M6 20h12'),
}

export const stateLabel: Record<PersonState, string> = {
  waiting: 'Awaiting primary rescue', assigned: 'Assigned to an aircraft', inPrimaryTransport: 'In primary transport',
  awaitingTriage: 'Awaiting triage', inTriage: 'In triage', awaitingMedicalTransfer: 'Awaiting medical transfer',
  assignedTransfer: 'Assigned for transfer', inSecondaryTransport: 'In secondary transport', lowerCare: 'In lower-level care',
  awaitingAdvancedTransfer: 'Awaiting advanced-care transfer', higherCare: 'In higher-level care',
  awaitingShelterTransfer: 'Awaiting shelter transfer', sheltered: 'Sheltered', received: 'Received at safe site (endpoint)', discharged: 'Care period ended',
}
export const reasonLabel: Record<Reason, string> = {
  'aircraft-busy': 'Eligible aircraft busy', 'no-route': 'No fuel-feasible route', 'no-eligible-aircraft': 'No eligible aircraft',
  'no-destination': 'No facility offers the destination', 'destination-full': 'Destination full or closed', 'triage-queue': 'Triage queue',
}
export const layerLabel: Record<CoverageLayer, string> = {
  response: 'Mean time to first response', pickup: 'Mean time to pickup complete', evacuation: 'Mean time to destination',
  ready: 'Mean time to aircraft ready', probability: 'Mission completion probability', within: 'Probability within threshold', feasible: 'Mission feasibility',
}

/** One-hue sequential ramp, light to dark. Separate status colors mark failures. */
export const ramp = ['#b6d5f8', '#84b9f3', '#519ced', '#257de0', '#1757ac', '#0e3d7e']
export const mapStatus = { failure: '#dc3c3d', noData: '#8b94a1' }
export const timeCutoffs = [15, 30, 60, 120, 240]

export type Theme = 'system' | 'light' | 'dark'
function stored<T extends string>(key: string, options: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key) as T
    return options.includes(value) ? value : fallback
  } catch { return fallback }
}
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => stored('rescuesim.theme', ['system', 'light', 'dark'], 'system'))
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    try { localStorage.setItem('rescuesim.theme', theme) } catch { /* Appearance still applies for this visit. */ }
  }, [theme, dark])
  return { theme, setTheme, dark }
}

export function useStoredNumber(key: string, fallback: number, min: number, max: number) {
  const [value, setValue] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key) ?? NaN)
      return Number.isFinite(saved) ? Math.min(max, Math.max(min, saved)) : fallback
    } catch { return fallback }
  })
  useEffect(() => { try { localStorage.setItem(key, String(value)) } catch { /* Not persisted. */ } }, [key, value])
  return [value, (next: number) => setValue(Math.min(max, Math.max(min, next)))] as const
}
