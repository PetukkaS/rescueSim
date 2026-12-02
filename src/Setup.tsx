import type { Bounds, Location, Profile, Scenario } from './model/scenario'
import { kindLabel } from './StudyMap'
import { policyLabel } from './Results'
import type { MapAction } from './StudyMap'

export function Numeric({ label, value, onChange, step = 1 }: {
  label: string; value: number; onChange: (value: number) => void; step?: number | 'any'
}) {
  return <label className="field">{label}<input type="number" step={step} value={Number.isFinite(value) ? value : ''} onChange={event => onChange(event.target.valueAsNumber)} /></label>
}

export default function Setup({ scenario, onChange, onPreset, onGenerate, selected, onSelect, action, setAction, mode }: {
  scenario: Scenario; onChange: (scenario: Scenario) => void; onPreset: (name: 'finland' | 'cascadia') => void
  onGenerate: () => void; selected: string | null; onSelect: (id: string | null) => void
  action: MapAction; setAction: (action: MapAction) => void; mode: 'coverage' | 'operation'
}) {
  const { settings, bounds, profiles, locations } = scenario
  const setting = <K extends keyof Scenario['settings']>(key: K, value: Scenario['settings'][K]) =>
    onChange({ ...scenario, settings: { ...settings, [key]: value } })
  const bound = (key: keyof Bounds, value: number) => onChange({ ...scenario, bounds: { ...bounds, [key]: value } })
  const location = locations.find(item => item.id === selected)
  const updateLocation = (patch: Partial<Location>) => onChange({ ...scenario, locations: locations.map(item => item.id === selected ? { ...item, ...patch } : item) })
  const updateProfile = (id: string, patch: Partial<Profile>) => onChange({ ...scenario, profiles: profiles.map(item => item.id === id ? { ...item, ...patch } : item) })
  const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]
  return <div className="setup-body">
    <label className="field">Load a preset<select value="" onChange={event => onPreset(event.target.value as 'finland' | 'cascadia')}>
      <option value="" disabled>Choose a scenario</option><option value="finland">Finland flood rescue</option><option value="cascadia">Cascadia tsunami rescue</option>
    </select></label>
    <label className="field">Scenario name<input value={scenario.name} onChange={event => onChange({ ...scenario, name: event.target.value })} /></label>
    <details open><summary>Run settings</summary>
      <label className="field">Dispatch policy<select value={settings.policy} onChange={event => setting('policy', event.target.value as Scenario['settings']['policy'])}>
        {Object.entries(policyLabel).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
      <label className="check"><input type="checkbox" checked={settings.compare} onChange={event => setting('compare', event.target.checked)} /> Compare both policies</label>
      <div className="fields">
        {mode === 'coverage' ? <>
          <Numeric label="Grid cells per side" value={settings.grid} onChange={value => setting('grid', value)} />
          <Numeric label="Trials per cell" value={settings.coverageRuns} onChange={value => setting('coverageRuns', value)} />
        </> : <Numeric label="Batch trials" value={settings.operationRuns} onChange={value => setting('operationRuns', value)} />}
        <Numeric label="Horizon (min)" value={settings.horizon} onChange={value => setting('horizon', value)} />
      </div>
    </details>
    <details><summary>Weather and delay</summary>
      <p className="muted">Uniform draws per sortie. Equal endpoints give a fixed value. Extra delay repeats at prep and each refuel.</p>
      <div className="fields">
        <Numeric label="Min speed factor" step="any" value={settings.speedMin} onChange={value => setting('speedMin', value)} />
        <Numeric label="Max speed factor" step="any" value={settings.speedMax} onChange={value => setting('speedMax', value)} />
        <Numeric label="Min delay (min)" value={settings.delayMin} onChange={value => setting('delayMin', value)} />
        <Numeric label="Max delay (min)" value={settings.delayMax} onChange={value => setting('delayMax', value)} />
      </div>
    </details>
    <details><summary>Study area and seeds</summary>
      <div className="fields">
        {(['south', 'north', 'west', 'east'] as const).map(key => <Numeric key={key} label={key[0].toUpperCase() + key.slice(1) + ' (°)'} step="any" value={bounds[key]} onChange={value => bound(key, value)} />)}
        <Numeric label="Scenario seed" value={settings.scenarioSeed} onChange={value => setting('scenarioSeed', value)} />
        <Numeric label="Simulation seed" value={settings.seed} onChange={value => setting('seed', value)} />
        <button onClick={() => setting('scenarioSeed', newSeed())}>New scenario seed</button>
        <button onClick={() => setting('seed', newSeed())}>New simulation seed</button>
        <Numeric label="Synthetic sites" value={settings.complexity} onChange={value => setting('complexity', value)} />
      </div>
      <button onClick={onGenerate}>Generate demo scenario</button>
      <p className="muted">Synthetic points may fall on land or water. Generating replaces the map objects.</p>
    </details>
    <details open><summary>Map objects <small>{locations.length}</small></summary>
      <label className="field">Inspect or edit<select value={selected ?? ''} onChange={event => onSelect(event.target.value || null)}>
        <option value="">Select an object</option>{locations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label className="field">Place on map<select value={action ?? ''} onChange={event => setAction((event.target.value || null) as MapAction)}>
        <option value="">Browse map</option>
        {Object.entries(kindLabel).map(([key, name]) => <option key={key} value={key}>Add {name.toLowerCase()}</option>)}
        {location && <option value="move">Move selected object</option>}
      </select></label>
      {location && <div className="object-editor">
        <strong>{kindLabel[location.kind]}</strong>
        <label className="field">Object name<input value={location.name} onChange={event => updateLocation({ name: event.target.value })} /></label>
        <div className="fields">
          <Numeric label="Latitude" step="any" value={location.lat} onChange={lat => updateLocation({ lat })} />
          <Numeric label="Longitude" step="any" value={location.lon} onChange={lon => updateLocation({ lon })} />
        </div>
        {location.kind === 'rescue' && <Numeric label="People waiting" value={location.people} onChange={people => updateLocation({ people })} />}
        {location.kind === 'base' && <>
          <Numeric label="Initial helicopters" value={location.aircraft} onChange={aircraft => updateLocation({ aircraft })} />
          <label className="field">Aircraft profile<select value={location.profile} onChange={event => updateLocation({ profile: event.target.value })}>
            {profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="check"><input type="checkbox" checked={location.refuel} onChange={event => updateLocation({ refuel: event.target.checked })} /> Refueling available</label>
        </>}
        <button className="danger" onClick={() => {
          onChange({ ...scenario, locations: locations.filter(item => item.id !== location.id) }); onSelect(null); setAction(null)
        }}>Remove object</button>
      </div>}
    </details>
    <details><summary>Aircraft profiles</summary>
      {profiles.map(profile => <details className="profile" key={profile.id}><summary>{profile.name}</summary>
        <label className="field">Profile name<input value={profile.name} onChange={event => updateProfile(profile.id, { name: event.target.value })} /></label>
        <div className="fields">
          {([['knots', 'Cruise (kt)'], ['rangeNm', 'Range (NM)'], ['capacity', 'Capacity'], ['reserve', 'Reserve fraction'],
            ['prep', 'Prep (min)'], ['pickup', 'Pickup (min)'], ['unload', 'Unload (min)'], ['refuel', 'Refuel (min)']] as const).map(([key, label]) =>
            <Numeric key={key} label={label} step={key === 'capacity' ? 1 : 'any'} value={profile[key]} onChange={value => updateProfile(profile.id, { [key]: value })} />)}
        </div>
      </details>)}
    </details>
  </div>
}
