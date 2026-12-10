import { useState } from 'react'
import type { ReactNode } from 'react'
import { Check, Numeric, Probability, Segmented, Select } from './Fields'
import { PRESETS, presetDescriptions } from './model/presets'
import type { PresetId } from './model/presets'
import { hasMedicalDemand, ROLES, totalAircraft, totalPeople } from './model/scenario'
import type { Bounds, Mode, Profile, Role, Scenario, Unit } from './model/scenario'
import { estimate, WARN_MEMORY_MB } from './model/workload'
import { placementLabel } from './StudyMap'
import type { MapAction, Placement } from './StudyMap'
import { duration, entityLabel, entityOf, glyph, policyLabel } from './ui'

export type SetupTab = 'scenario' | 'hazard' | 'objects' | 'model' | 'run'
export const roleLabel: Record<Role, string> = { rescue: 'Primary rescue', medevac: 'Medical evacuation', general: 'General purpose' }
const GRID_PRESETS = [['Preview', 25, 100], ['Standard', 50, 100], ['High', 100, 200], ['Very high', 200, 200]] as const

interface Props {
  tab: SetupTab
  setTab: (tab: SetupTab) => void
  scenario: Scenario
  mode: Mode
  onChange: (scenario: Scenario) => void
  onPreset: (name: PresetId) => void
  onGenerate: () => void
  onImport: () => void
  onExport: () => void
  selected: string | null
  onSelect: (id: string) => void
  action: MapAction
  setAction: (action: MapAction) => void
  hazardPanel: ReactNode
  onCaseStudy: () => void
}

export default function Setup(props: Props) {
  const { tab, setTab, scenario } = props
  return <>
    <Segmented label="Configuration section" value={tab} onChange={setTab}
      options={[['scenario', 'Scenario'], ['hazard', 'Hazard'], ['objects', 'Objects'], ['model', 'Model'], ['run', 'Run']]} />
    <div className="panel-body" key={tab}>
      {tab === 'scenario' && <ScenarioTab {...props} />}
      {tab === 'hazard' && props.hazardPanel}
      {tab === 'objects' && <ObjectsTab {...props} />}
      {tab === 'model' && <ModelTab scenario={scenario} onChange={props.onChange} />}
      {tab === 'run' && <RunTab scenario={scenario} mode={props.mode} onChange={props.onChange} />}
    </div>
  </>
}

function ScenarioTab({ scenario, onChange, onPreset, onGenerate, onImport, onExport, onCaseStudy }: Props) {
  const { bounds, settings, generator, profiles } = scenario
  const bound = (key: keyof Bounds, value: number) => onChange({ ...scenario, bounds: { ...bounds, [key]: value } })
  const generate = (patch: Partial<Scenario['generator']>) => onChange({ ...scenario, generator: { ...generator, ...patch } })
  const unit = (index: number, patch: Partial<Unit>) => generate({ fleet: generator.fleet.map((item, i) => i === index ? { ...item, ...patch } : item) })
  const setting = (key: 'scenarioSeed' | 'seed', value: number) => onChange({ ...scenario, settings: { ...settings, [key]: value } })
  const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]
  return <>
    <button className="case-button" onClick={onCaseStudy}><strong>Run the Cascadia case study</strong><span>Tsunami hazard, synthetic demand and a finite fleet, guided</span></button>
    <label className="field">Demonstration scenario<select value="" onChange={event => onPreset(event.target.value as PresetId)}>
      <option value="" disabled>Load a demonstration…</option>
      {Object.entries(PRESETS).map(([id, name]) => <option key={id} value={id} title={presetDescriptions[id as PresetId]}>{name}</option>)}
    </select></label>
    <label className="field">Scenario name<input value={scenario.name} onChange={event => onChange({ ...scenario, name: event.target.value })} /></label>
    <p className="muted">{totalPeople(scenario).toLocaleString('en-US')} people · {totalAircraft(scenario)} aircraft · {scenario.locations.length} map objects</p>
    <div className="row"><button onClick={onImport}>Import JSON</button><button onClick={onExport}>Export scenario</button></div>

    <details><summary>Generate a synthetic scenario</summary>
      <p className="muted">Seeded, fictional sites and facilities inside the study area. Points may fall on land or water. Medical probabilities come from the Model tab. Generating replaces all map objects.</p>
      <div className="fields">
        <Numeric label="Rescue origins" value={generator.origins} onChange={origins => generate({ origins })} />
        <Numeric label="People in total" value={generator.population} onChange={population => generate({ population })} />
        <Select label="Demand distribution" value={generator.distribution} onChange={distribution => generate({ distribution })}
          options={{ central: 'Central', uniform: 'Uniform', clustered: 'Clustered' }} />
        <Select label="Facility capacity" value={generator.capacity} onChange={capacity => generate({ capacity })}
          options={{ unlimited: 'Unlimited', limited: 'Limited' }} />
        <Numeric label="Operating bases" value={generator.bases} onChange={bases => generate({ bases })} />
        <Numeric label="Refuel points" value={generator.fuel} onChange={fuel => generate({ fuel })} />
        <Numeric label="Reception sites" value={generator.reception} onChange={reception => generate({ reception })} />
        <Numeric label="Shelters" value={generator.shelters} onChange={shelters => generate({ shelters })} />
        <Numeric label="Lower-care sites" value={generator.care1} onChange={care1 => generate({ care1 })} />
        <Numeric label="Higher-care sites" value={generator.care2} onChange={care2 => generate({ care2 })} />
      </div>
      <h4>Fleet composition</h4>
      {generator.fleet.map((item, i) => <div className="unit" key={i}>
        <input type="number" aria-label={'Aircraft in group ' + (i + 1)} value={Number.isFinite(item.count) ? item.count : ''} onChange={event => unit(i, { count: event.target.valueAsNumber })} />
        <select aria-label="Aircraft profile" value={item.profile} onChange={event => unit(i, { profile: event.target.value })}>
          {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select>
        <select aria-label="Aircraft role" value={item.role} onChange={event => unit(i, { role: event.target.value as Role })}>
          {ROLES.map(role => <option key={role} value={role}>{roleLabel[role]}</option>)}</select>
        <button aria-label="Remove fleet group" onClick={() => generate({ fleet: generator.fleet.filter((_, k) => k !== i) })}>×</button>
      </div>)}
      <button onClick={() => generate({ fleet: [...generator.fleet, { profile: profiles[0].id, count: 1, role: 'general' }] })}>Add fleet group</button>
      <div className="fields">
        <Numeric label="Scenario seed" value={settings.scenarioSeed} onChange={value => setting('scenarioSeed', value)} />
        <button className="align-end" onClick={() => setting('scenarioSeed', newSeed())}>New scenario seed</button>
      </div>
      <button className="primary wide" onClick={onGenerate}>Generate scenario</button>
    </details>

    <details><summary>Study area</summary>
      <div className="fields">
        {(['south', 'north', 'west', 'east'] as const).map(key => <Numeric key={key} label={key[0].toUpperCase() + key.slice(1) + ' (°)'} step="any" value={bounds[key]} onChange={value => bound(key, value)} />)}
      </div>
    </details>

    <details><summary>Simulation seed</summary>
      <p className="muted">Controls weather, delays, dispatch draws and care needs. Independent of the scenario seed.</p>
      <div className="fields">
        <Numeric label="Simulation seed" value={settings.seed} onChange={value => setting('seed', value)} />
        <button className="align-end" onClick={() => setting('seed', newSeed())}>New simulation seed</button>
      </div>
    </details>
  </>
}

function ObjectsTab({ scenario, selected, onSelect, action, setAction }: Props) {
  const [filter, setFilter] = useState('')
  const matches = scenario.locations.filter(item => item.name.toLowerCase().includes(filter.toLowerCase()))
  return <>
    <label className="field">Place on map<select value={action ?? ''} onChange={event => setAction((event.target.value || null) as MapAction)}>
      <option value="">Browse map</option>
      {(Object.keys(placementLabel) as Placement[]).map(key => <option key={key} value={key}>Add {placementLabel[key]}</option>)}
      {selected && <option value="move">Move selected object</option>}
    </select></label>
    <label className="field">Find an object<input type="search" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Name" /></label>
    <ul className="object-list">{matches.slice(0, 200).map(item => {
      const entity = entityOf(item)
      return <li key={item.id}><button aria-pressed={item.id === selected} onClick={() => onSelect(item.id)}>
        <i className={'pin key ' + entity} dangerouslySetInnerHTML={{ __html: glyph[entity] }} />
        <span>{item.name}<small>{entityLabel[entity]}{item.kind === 'rescue' ? ' · ' + item.people + ' people' : ''}</small></span>
      </button></li>
    })}</ul>
    {matches.length > 200 && <p className="muted">Showing 200 of {matches.length}. Narrow the search to see others.</p>}
  </>
}

function ModelTab({ scenario, onChange }: { scenario: Scenario; onChange: (scenario: Scenario) => void }) {
  const { medical, priority, settings, profiles } = scenario
  const care = (patch: Partial<Scenario['medical']>) => onChange({ ...scenario, medical: { ...medical, ...patch } })
  const rank = (patch: Partial<Scenario['priority']>) => onChange({ ...scenario, priority: { ...priority, ...patch } })
  const setting = <K extends keyof Scenario['settings']>(key: K, value: Scenario['settings'][K]) => onChange({ ...scenario, settings: { ...settings, [key]: value } })
  const updateProfile = (id: string, patch: Partial<Profile>) => onChange({ ...scenario, profiles: profiles.map(item => item.id === id ? { ...item, ...patch } : item) })
  const active = hasMedicalDemand(scenario)
  return <>
    <details open><summary>Medical demand</summary>
      <p className="assumption">Illustrative assumptions, not medical estimates. Rescue origins can override them.</p>
      <Probability label="Needs medical care" value={medical.medical} onChange={value => care({ medical: value })} hint="Share of all people" />
      <Probability label="…of those, higher level" value={medical.higher} onChange={value => care({ higher: value })} hint="Conditional on needing medical care" />
      <Probability label="Lower care escalates" value={medical.escalate} onChange={value => care({ escalate: value })} hint="Conditional on needing lower-level care first" />
      {!active && <p className="muted">With 0 % medical demand everyone is non-medical.</p>}
    </details>
    <details><summary>Pathways</summary>
      <Select label="Care needs become known" value={medical.careKnown} onChange={careKnown => care({ careKnown })}
        options={{ triage: 'At reception triage', pickup: 'Before dispatch' }} />
      <Check checked={medical.direct} onChange={direct => care({ direct })}>Allow direct evacuation to medical care</Check>
      {medical.direct && medical.careKnown !== 'pickup' && <p className="muted">Direct evacuation applies only when needs are known before dispatch.</p>}
      <Select label="Medical transfers" value={medical.transfer} onChange={transfer => care({ transfer })}
        options={{ helicopter: 'Simulated helicopter', abstract: 'Abstract delay (not flown)' }} />
      <Select label="Onward movement to shelter" value={medical.shelterMove} onChange={shelterMove => care({ shelterMove })}
        options={{ none: 'None: reception is the endpoint', helicopter: 'Simulated helicopter', abstract: 'Abstract delay (not flown)' }} />
      <div className="fields">
        <Numeric label="Abstract delay (min)" value={medical.abstractMinutes} onChange={value => care({ abstractMinutes: value })} step="any" />
        <Numeric label="Triage time (min)" value={medical.triageMinutes} onChange={value => care({ triageMinutes: value })} step="any" />
        <Numeric label="Lower care (min)" value={medical.care1Minutes} onChange={value => care({ care1Minutes: value })} step="any" />
        <Numeric label="Higher care (min)" value={medical.care2Minutes} onChange={value => care({ care2Minutes: value })} step="any" />
      </div>
    </details>
    <details><summary>Task priorities</summary>
      <p className="muted">Dispatch considers only the highest-scoring feasible tasks, then applies the policy.</p>
      <div className="fields">
        <Numeric label="Primary rescue" value={priority.rescue} onChange={rescue => rank({ rescue })} step="any" />
        <Numeric label="Medical transfer" value={priority.medical} onChange={value => rank({ medical: value })} step="any" />
        <Numeric label="Higher-care bonus" value={priority.advanced} onChange={advanced => rank({ advanced })} step="any" />
        <Numeric label="Shelter transfer" value={priority.shelter} onChange={shelter => rank({ shelter })} step="any" />
        <Numeric label="Per hour waiting" value={priority.waitingPerHour} onChange={waitingPerHour => rank({ waitingPerHour })} step="any" />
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
    <details><summary>Aircraft profiles</summary>
      {profiles.map(profile => <details className="nested" key={profile.id}><summary>{profile.name}</summary>
        <label className="field">Profile name<input value={profile.name} onChange={event => updateProfile(profile.id, { name: event.target.value })} /></label>
        <div className="fields">
          {([['knots', 'Cruise (kt)'], ['rangeNm', 'Range (NM)'], ['capacity', 'Seats'], ['reserve', 'Reserve fraction'],
            ['prep', 'Prep (min)'], ['pickup', 'Loading (min)'], ['unload', 'Unload (min)'], ['refuel', 'Refuel (min)']] as const).map(([key, label]) =>
            <Numeric key={key} label={label} step={key === 'capacity' ? 1 : 'any'} value={profile[key]} onChange={value => updateProfile(profile.id, { [key]: value })} />)}
        </div>
        <Check checked={profile.medical !== false} onChange={value => updateProfile(profile.id, { medical: value })}>May carry medical patients (modelling assumption)</Check>
      </details>)}
    </details>
  </>
}

function RunTab({ scenario, mode, onChange }: { scenario: Scenario; mode: Mode; onChange: (scenario: Scenario) => void }) {
  const { settings } = scenario
  const update = (patch: Partial<Scenario['settings']>) => onChange({ ...scenario, settings: { ...settings, ...patch } })
  const baseline = mode === 'coverage' && settings.coverageMethod !== 'dispatch'
  return <>
    {mode === 'coverage' && <>
      <Select label="Method" value={settings.coverageMethod} onChange={coverageMethod => update({ coverageMethod })}
        options={{ dispatch: 'Dispatch model (v0.2)', 'thesis-corrected': 'Thesis baseline, corrected', 'thesis-script': 'Thesis script as printed' }} />
      {baseline && <p className="assumption">Random origin and target drawn from all operating bases, ignoring dispatch policy, reserve and horizon. Not a numerical replication of thesis figures.</p>}
      {!baseline && <Select label="Destination type" value={settings.coverageTarget} onChange={coverageTarget => update({ coverageTarget })}
        options={{ reception: 'Safe reception', care1: 'Lower-level medical care', care2: 'Higher-level medical care' }} />}
      <div className="segmented wrap" role="group" aria-label="Grid resolution preset">
        {GRID_PRESETS.map(([name, grid, runs]) => <button key={name} aria-pressed={settings.grid === grid && settings.coverageRuns === runs}
          onClick={() => update({ grid, coverageRuns: runs })}>{name}<small>{grid}²</small></button>)}
      </div>
      <div className="fields">
        <Numeric label="Grid cells per side" value={settings.grid} onChange={grid => update({ grid })} />
        <Numeric label="Trials per cell" value={settings.coverageRuns} onChange={coverageRuns => update({ coverageRuns })} />
        <Numeric label="Time threshold (min)" value={settings.threshold} onChange={threshold => update({ threshold })} />
      </div>
    </>}
    {mode === 'operation' && <Numeric label="Monte Carlo trials" value={settings.operationRuns} onChange={operationRuns => update({ operationRuns })} />}
    <Numeric label="Horizon (min)" value={settings.horizon} onChange={horizon => update({ horizon })} />
    {!baseline && <>
      <Select label="Dispatch policy" value={settings.policy} onChange={policy => update({ policy })} options={policyLabel} />
      <Check checked={settings.compare} onChange={compare => update({ compare })}>Compare both policies</Check>
    </>}
    <WorkloadNote scenario={scenario} mode={mode} />
  </>
}

export function WorkloadNote({ scenario, mode }: { scenario: Scenario; mode: Mode }) {
  const workload = estimate(scenario, mode)
  if (!Number.isFinite(workload.seconds)) return null
  return <p className={'workload ' + workload.level}>
    {workload.units} · estimated {duration(workload.seconds)} on a desktop single core
    {workload.level === 'large' && '. Large run: you can cancel it at any time.'}
    {workload.level === 'large' && workload.memoryMB > WARN_MEMORY_MB && ' It may need about ' + Math.round(workload.memoryMB) +
      ' MB for results and playback: phones and low-memory computers can fail, and JSON export can be very large or fail.'}
    {workload.level === 'refused' && '. Too large to run: ' + workload.reasons.join(' ')}
  </p>
}
