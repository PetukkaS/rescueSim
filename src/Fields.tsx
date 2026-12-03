import type { ReactNode } from 'react'

export function Numeric({ label, value, onChange, step = 1, hint }: {
  label: string; value: number; onChange: (value: number) => void; step?: number | 'any'; hint?: string
}) {
  return <label className="field" title={hint}>{label}<input type="number" step={step} value={Number.isFinite(value) ? value : ''}
    onChange={event => onChange(event.target.valueAsNumber)} /></label>
}

/** Empty means the default or unlimited value named in the placeholder. */
export function Optional({ label, value, onChange, placeholder, step = 1 }: {
  label: string; value: number | undefined; onChange: (value: number | undefined) => void; placeholder: string; step?: number | 'any'
}) {
  return <label className="field">{label}<input type="number" step={step} placeholder={placeholder} value={value !== undefined && Number.isFinite(value) ? value : ''}
    onChange={event => onChange(event.target.value === '' ? undefined : event.target.valueAsNumber)} /></label>
}

/** Probability entered as a slider with an exact percentage field. */
export function Probability({ label, value, onChange, hint }: { label: string; value: number; onChange: (value: number) => void; hint?: string }) {
  const shown = Number.isFinite(value) ? Math.round(value * 1000) / 10 : ''
  return <div className="probability" title={hint}>
    <span>{label}</span>
    <input type="range" aria-label={label} min={0} max={1} step={.01} value={Number.isFinite(value) ? value : 0} onChange={event => onChange(+event.target.value)} />
    <input type="number" aria-label={label + ' percent'} min={0} max={100} step="any" value={shown} onChange={event => onChange(event.target.valueAsNumber / 100)} />
    <em>%</em>
  </div>
}

export function Select<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: Record<T, string>; onChange: (value: T) => void
}) {
  return <label className="field">{label}<select value={value} onChange={event => onChange(event.target.value as T)}>
    {(Object.entries(options) as [T, string][]).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
  </select></label>
}

export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (value: T) => void
}) {
  return <div className="segmented" role="group" aria-label={label}>
    {options.map(([key, name]) => <button key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{name}</button>)}
  </div>
}

export function Check({ children, checked, onChange }: { children: ReactNode; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />{children}</label>
}
