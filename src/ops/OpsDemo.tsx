import type { RegionalScenario } from '../model/regional/types'

export const OPS_STEPS = [
  { title: '1 · A regional network over a week', text: 'Twelve helicopters at ten bases in Finland serve random demand: about 40 incidents a day, busier in the afternoon, at weekends and in summer. Crews work shifts, aircraft are sometimes serviced, hospitals have limits.' },
  { title: '2 · Replicate, do not guess', text: 'A single week is one random sample. Run replications to get intervals. Response times use all incidents, with those still unanswered at the end of the run counted as censored, not dropped.' },
  { title: '3 · Lose an aircraft', text: 'Remove one aircraft from day 2 and compare with the normal fleet on the same incident streams. The paired difference shows the cost with its uncertainty.' },
  { title: '4 · Add demand', text: 'Demand doubled, alone and together with the loss. In the development runs one lost aircraft changed response times by minutes and doubled demand roughly doubled the median response; check the intervals here. Watch the queue of waiting incidents and the coverage gap.' },
  { title: '5 · Change the dispatch policy', text: 'Under doubled demand, compare nearest, earliest arrival, priority-weighted and coverage-preserving dispatch. Policies see only incidents that have already appeared.' },
  { title: '6 · Keep a reserve', text: 'Hold one aircraft per region for the most urgent incidents. That trades some average response time for protection of priority-1 incidents.' },
  { title: '7 · Limits', text: 'Aircraft figures, service times, demand and shift patterns are assumptions. This shows how a method behaves, not how any real service performs.' },
]
type Actions = { replicate: () => void; compareVariants: (ids: string[]) => void; comparePolicies: () => void; setScn: (s: RegionalScenario) => void; reserve: () => void; setTab: (t: string) => void }
export function OpsDemo({ step, setStep, actions }: { step: number; setStep: (s: number | null) => void; actions: Actions }) {
  const s = OPS_STEPS[step]
  const act = () => {
    if (step === 0) actions.setTab('horizon')
    if (step === 1) actions.replicate()
    if (step === 2) actions.compareVariants(['normal', 'loss'])
    if (step === 3) actions.compareVariants(['normal', 'loss', 'demand', 'both'])
    if (step === 4) actions.comparePolicies()
    if (step === 5) actions.reserve()
  }
  const label = ['Show horizon', 'Run replications', 'Compare normal and loss', 'Compare all four', 'Compare policies', 'Compare with a reserve', ''][step]
  return <aside className="demo-guide glass" aria-label="Guided case study"><h3>{s.title}</h3><p>{s.text}</p>
    <div className="button-row">{label && <button className="primary" onClick={act}>{label}</button>}
      <button disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button><button disabled={step === OPS_STEPS.length - 1} onClick={() => setStep(step + 1)}>Next</button><button onClick={() => setStep(null)}>Close</button></div>
    <small>step {step + 1} of {OPS_STEPS.length}</small></aside>
}
