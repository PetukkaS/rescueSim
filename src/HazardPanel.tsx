import { useMemo, useRef } from 'react'
import { CASE_LAYER } from './model/caseStudy'
import { Numeric, Select } from './Fields'
import { classLabels, intensityColors, populationColors } from './hazardUi'
import type { HazardView } from './hazardUi'
import { exposure, HAZARD_LIMITS } from './model/hazard'
import type { HazardLayer } from './model/hazard'
import { defaultDemand } from './model/scenario'
import type { DemandAssumptions, Scenario } from './model/scenario'

export function HazardToggles({ layer, view, setView, thresholds }: {
  layer: HazardLayer; view: HazardView; setView: (view: HazardView) => void; thresholds: readonly number[]
}) {
  const toggle = (key: 'extent' | 'intensity' | 'population' | 'arrivals', label: string) => <label className="check">
    <input type="checkbox" checked={view[key]} onChange={event => setView({ ...view, [key]: event.target.checked })} />{label}</label>
  return <fieldset className="hazard-toggles"><legend>Hazard layer</legend>
    {toggle('extent', 'Hazard extent')}
    {toggle('intensity', layer.unit === 'ft' ? 'Flow depth' : 'Intensity')}
    {view.intensity && <ul className="swatches">{classLabels(thresholds, layer.unit).map((label, i) =>
      <li key={i}><i style={{ background: intensityColors[i] }} />{label}</li>)}</ul>}
    {layer.population && toggle('population', 'Population density')}
    {layer.population && view.population && <ul className="swatches">{['5–50', '50–250', '250–1,000', 'over 1,000'].map((label, i) =>
      <li key={label}><i style={{ background: populationColors[i] }} />{label} /km²</li>)}</ul>}
    {!!layer.arrivals?.length && toggle('arrivals', 'First wave arrival points')}
    <label className="field">Layer opacity<input type="range" min=".2" max="1" step=".05" value={view.opacity}
      onChange={event => setView({ ...view, opacity: event.target.valueAsNumber })} /></label>
  </fieldset>
}

interface Props {
  scenario: Scenario
  layer: HazardLayer | null
  loading: boolean
  view: HazardView
  setView: (view: HazardView) => void
  assumptions: DemandAssumptions
  setAssumptions: (value: DemandAssumptions) => void
  onLoadBundled: () => void
  onImport: (file: File) => void
  onRemove: () => void
  onGenerate: () => void
  onScenarioSeed: (value: number) => void
}

export default function HazardPanel(props: Props) {
  const { scenario, layer, view, setView, assumptions, setAssumptions } = props
  const file = useRef<HTMLInputElement>(null)
  const totals = useMemo(() => layer ? exposure(layer, assumptions.thresholds) : null, [layer, assumptions.thresholds])
  const set = (patch: Partial<DemandAssumptions>) => setAssumptions({ ...assumptions, ...patch })
  const entry = (key: 'thresholds' | 'rescueShare' | 'medical', index: number, value: number) =>
    set({ [key]: assumptions[key].map((item, i) => i === index ? value : item) })
  const labels = classLabels(assumptions.thresholds, layer?.unit ?? '')
  const generated = scenario.hazard && scenario.hazard.layer === layer?.id
  const depth = layer?.unit === 'ft' ? 'Flow depth' : 'Intensity'
  return <>
    <p className="muted">A hazard layer says where an event is modelled to reach. It does not say who needs rescue: that comes from the assumptions below.</p>
    <button className="wide" disabled={props.loading} onClick={props.onLoadBundled}>{props.loading ? 'Loading…' : 'Load Cascadia tsunami (WGS data)'}</button>
    <button className="wide" onClick={() => file.current?.click()}>Import GeoJSON or ASCII grid</button>
    <input ref={file} type="file" accept=".geojson,.json,.asc,.txt" hidden onChange={event => {
      const chosen = event.target.files?.[0]
      event.target.value = ''
      if (chosen) props.onImport(chosen)
    }} />
    <p className="muted">Imports use WGS84 longitude and latitude, up to {HAZARD_LIMITS.fileBytes / 1e6} MB. Polygon properties <code>intensity</code> or <code>depth</code> set the class; points with <code>population</code> add residents. Imported layers are not saved with the scenario.</p>
    {layer && <>
      <h3>{layer.name}</h3>
      <HazardToggles layer={layer} view={view} setView={setView} thresholds={assumptions.thresholds} />
      <details open><summary>Exposure</summary>
        <table><thead><tr><th>{depth}</th><th>km²</th>{layer.population && <th>Residents</th>}</tr></thead>
          <tbody>{labels.map((label, i) => <tr key={i}><th>{label}</th><td>{totals!.areaKm2[i].toFixed(1)}</td>
            {layer.population && <td>{Math.round(totals!.residents[i]).toLocaleString('en-US')}</td>}</tr>)}</tbody></table>
        {layer.population && <p className="muted">{layer.id === CASE_LAYER ? 'Residents are 2020 census counts spread evenly over each block.' : "Residents come from the imported file's points and are not verified."} Visitors, workers and evacuation before arrival are not modelled.</p>}
      </details>
      <details open><summary>Rescue demand assumptions</summary>
        <p className="assumption">Illustrative assumptions with no empirical, clinical or operational basis.</p>
        <Select label="Weight demand by" value={assumptions.weighting} onChange={weighting => set({ weighting })}
          options={{ population: 'Residents exposed', area: 'Affected area' }} />
        <table className="inputs"><thead><tr><th>{depth}</th><th>{assumptions.weighting === 'population' ? 'Share needing rescue' : 'Relative weight'}</th><th>P(medical)</th></tr></thead>
          <tbody>{labels.map((label, i) => <tr key={i}><th>{label}</th>{(['rescueShare', 'medical'] as const).map(key => <td key={key}>
            <input type="number" min="0" max="1" step=".005" aria-label={(key === 'medical' ? 'Medical probability, ' : 'Rescue share, ') + label}
              value={Number.isFinite(assumptions[key][i]) ? assumptions[key][i] : ''}
              onChange={event => entry(key, i, event.target.valueAsNumber)} /></td>)}</tr>)}</tbody></table>
        <div className="fields">
          {assumptions.thresholds.map((value, i) => <Numeric key={i} label={'Class ' + (i + 2) + ' from' + (layer.unit ? ' (' + layer.unit + ')' : '')} step="any"
            value={value} onChange={next => entry('thresholds', i, next)} />)}
          {assumptions.weighting === 'area' && <Numeric label="People in total" value={assumptions.areaPeople} onChange={areaPeople => set({ areaPeople })} />}
          <Numeric label="Demand clusters" value={assumptions.sites} onChange={sites => set({ sites })} />
          <Numeric label="Scenario seed" value={scenario.settings.scenarioSeed} onChange={props.onScenarioSeed} />
        </div>
        {!!layer.arrivals?.length && <>
          <Select label="Demand appears" value={assumptions.release} onChange={release => set({ release })}
            options={{ arrival: 'At first wave arrival (nearest point)', start: 'All at the start' }} />
          {assumptions.release === 'arrival' && <Numeric label="Delay after arrival (min)" value={assumptions.accessDelayMinutes}
            onChange={accessDelayMinutes => set({ accessDelayMinutes })} step="any" />}
        </>}
        <p className="muted">P(higher level), escalation and care durations are set on the Model tab.</p>
        <div className="row"><button className="primary wide" onClick={props.onGenerate}>Generate rescue demand</button>
          <button onClick={() => setAssumptions(defaultDemand())}>Reset</button></div>
        <p className="muted">Generating replaces the rescue origins and keeps bases and facilities.</p>
        {generated && <p className="notice">The current rescue origins were generated from this layer.</p>}
      </details>
      <details><summary>Provenance</summary>
        <dl className="provenance">{Object.entries(layer.provenance).map(([key, value]) => <div key={key}><dt>{key}</dt>
          <dd>{value.startsWith('https://') ? <a href={value} target="_blank" rel="noreferrer">{value}</a> : value}</dd></div>)}</dl>
      </details>
      <button onClick={props.onRemove}>Remove hazard layer</button>
    </>}
  </>
}
