import type { SearchResult } from '../model/sar/engine'
import { motion } from '../model/sar/drift'
import type { SarScenario } from '../model/sar/types'

export const SAR_STEPS = [
  { title: '1 · A vessel goes missing', text: 'A fishing vessel lost contact 2.5 hours ago. Nobody knows where it is. The colour map is the planner’s probability, an ellipse drifted downwind and with the current. The blue marker is the last known position.' },
  { title: '2 · What the search is up against', text: 'Four helicopters from three countries, a visual sensor, falling light and visibility. The effective sweep width shrinks over time (Sensor tab). Aircraft carry fuel for a limited search before they must return.' },
  { title: '3 · Run one search', text: 'The simulator draws a hidden target from the same uncertainty. The planner never sees it. Aircraft are allocated by the strategy in the Plan tab.' },
  { title: '4 · Watch the belief change', text: 'Play the run. Probability drifts with the wind and drops where aircraft flew and found nothing. Open the timeline for each aircraft’s sorties and refuelling.' },
  { title: '5 · Reveal the truth', text: 'Only now show where the target really was. One run is one sample; it says little about whether the strategy is good.' },
  { title: '6 · Compare strategies', text: 'The same hidden targets and detection draws are used for all four strategies, so differences come from the allocation. Intervals show the Monte Carlo uncertainty.' },
  { title: '7 · What if the planner is wrong?', text: 'Tell the planner the vessel is not drifting, then compare again. A wrong motion model lowers real success while the planner’s own estimate stays optimistic.' },
]
type Actions = { run: () => void; compare: () => void; setLeft: (t: 'start' | 'target' | 'sensor' | 'aircraft' | 'plan' | 'weather') => void; setRight: (t: 'summary' | 'sorties' | 'compare') => void; setScn: (s: SarScenario) => void; reveal: () => void; play: () => void }
export function SarDemo({ step, setStep, scn, result, actions }: { step: number; setStep: (s: number | null) => void; scn: SarScenario; result: SearchResult | null; actions: Actions }) {
  const s = SAR_STEPS[step]
  const act = () => {
    if (step === 1) actions.setLeft('sensor')
    if (step === 2) { actions.setLeft('plan'); actions.run() }
    if (step === 3) actions.play()
    if (step === 4) { actions.setRight('summary'); actions.reveal() }
    if (step === 5) { actions.setRight('compare'); actions.compare() }
    if (step === 6) actions.setScn({ ...scn, plannerMotion: motion('stationary') })
  }
  const label = ['', 'Show sensor', 'Run one search', 'Play', 'Reveal target', 'Compare strategies', 'Planner assumes no drift'][step]
  return <aside className="demo-guide glass" aria-label="Guided case study">
    <h3>{s.title}</h3><p>{s.text}</p>
    <div className="button-row">{label && <button className="primary" onClick={act}>{label}</button>}
      <button disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button><button disabled={step === SAR_STEPS.length - 1} onClick={() => setStep(step + 1)}>Next</button><button onClick={() => setStep(null)}>Close</button></div>
    <small>{result ? 'Run available' : 'No run yet'} · step {step + 1} of {SAR_STEPS.length}</small>
  </aside>
}
