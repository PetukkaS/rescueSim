/** Guided Baltic demonstration. Each step explains one idea and offers the action that shows it. */
import type { CoverageKind } from '../model/regional/coverage'
import type { RunResult } from '../model/regional/engine'
import type { RegionalScenario } from '../model/regional/types'

export const DEMO_STEPS = [
  { title: '1 · The situation', text: 'A fictional ferry fire and several smaller emergencies in the northern Baltic. Twelve aircraft of seven types are based in three countries. Open Setup to see the fleet, incidents and the fog bank.' },
  { title: '2 · Who can fly where', text: 'Switch the coverage layer to "Nominal", then to "Fuel-feasible now". Small aircraft cannot reach far offshore without a refuelling stop; fog and an exclusion zone remove more area.' },
  { title: '3 · Run the first set', text: 'Run one mission set. Aircraft are dispatched by earliest estimated arrival; crews, pads and fuel are tracked.' },
  { title: '4 · Replay', text: 'Use Play or drag the timeline. Trails show legs, the Gantt shows each aircraft by phase, and the incident table explains every rejection or wait.' },
  { title: '5 · Priority matters', text: 'Under first-come service, the smallest group of persons in the water can wait behind larger groups. Open Policy and choose Priority-weighted, then run again.' },
  { title: '6 · Compare policies', text: 'Compare policies on identical incident realizations with replications. Intervals come from a bootstrap over replications.' },
  { title: '7 · What this is not', text: 'The geography is real; the operation, figures and weather are fictional or assumed. Treat results as a demonstration of the method.' },
]

export function DemoGuide({ step, setStep, scn, result, actions }: {
  step: number; setStep: (s: number | null) => void; scn: RegionalScenario; result: RunResult | null
  actions: { run: () => void; runCompare: () => void; setLeft: (t: 'start' | 'settings' | 'fleet' | 'incidents' | 'environment' | 'library') => void; setRight: (t: 'summary' | 'incidents' | 'aircraft' | 'facilities' | 'decisions' | 'compare') => void
    seek: (m: number) => void; setCoverage: (k: CoverageKind | 'off') => void; setScn: (s: RegionalScenario) => void }
}) {
  const s = DEMO_STEPS[step]
  const act = () => {
    if (step === 0) actions.setLeft('fleet')
    if (step === 1) actions.setCoverage('feasible')
    if (step === 2) actions.run()
    if (step === 3) { actions.setRight('incidents'); actions.seek(Math.round(scn.horizonMinutes / 3)) }
    if (step === 4) actions.setScn({ ...scn, dispatch: { ...scn.dispatch, policy: 'priority-weighted' } })
    if (step === 5) { actions.setRight('compare'); actions.runCompare() }
  }
  const label = ['Show fleet', 'Show fuel-feasible coverage', 'Run', 'Show incident table', 'Switch to priority-weighted', 'Compare policies', ''][step]
  return <aside className="demo-guide glass" aria-label="Guided demonstration">
    <h3>{s.title}</h3><p>{s.text}</p>
    <div className="button-row">
      {label && <button className="primary" onClick={act}>{label}</button>}
      <button disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
      <button disabled={step === DEMO_STEPS.length - 1} onClick={() => setStep(step + 1)}>Next</button>
      <button onClick={() => setStep(null)}>Close</button>
    </div>
    <small>{result ? 'Run available' : 'No run yet'} · step {step + 1} of {DEMO_STEPS.length}</small>
  </aside>
}
