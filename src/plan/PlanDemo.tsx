export const PLAN_STEPS = [
  { title: '1 · The question', text: 'A fictional national helicopter network has ten bases and twelve aircraft. Twenty more towns could host a base. Where should bases go, and how should aircraft be spread over them?' },
  { title: '2 · Static screening', text: 'Stage 1 scores layouts with static travel times: mean response (p-median), worst response (p-center) and share of demand reached within 30, 60 or 90 minutes. It is cheap, so thousands of layouts can be compared. Exact enumeration is used where it fits and heuristics elsewhere; heuristic layouts carry no proof of optimality.' },
  { title: '3 · Read the layouts', text: 'Each row is one objective and base count. Different objectives pick different layouts: minimising mean time favours population centres, minimising the worst time pulls bases north.' },
  { title: '4 · The static front', text: 'The chart plots cost against a static metric. The dashed line is the empirical non-dominated set among the layouts evaluated. Click a point to see its bases on the map.' },
  { title: '5 · Simulate a shortlist', text: 'Static scores ignore queueing, finite aircraft, fuel and weather. Stage 2 simulates a shortlist (Pareto layers plus the current network) with the regional simulator. Every configuration sees the same incident streams, so differences are caused by the configuration.' },
  { title: '6 · Compare simulated results', text: 'Check intervals before reading a ranking: configurations closer than their uncertainty are not distinguishable at this replication count. Configurations that look best on the static score may not be best under load.' },
  { title: '7 · Limits', text: 'Costs, demand and aircraft figures are assumptions, candidate sites are not assessed, and the shortlist may miss good layouts the static score ranked poorly. This demonstrates a method, not a siting recommendation.' },
]
type Actions = { stage1: () => void; stage2: () => void; setLeft: (t: string) => void; setRight: (t: string) => void; keepExisting: (v: boolean) => void }
export function PlanDemo({ step, setStep, state, actions }: { step: number; setStep: (s: number | null) => void; state: { stage1: boolean; simulated: number; selected: boolean }; actions: Actions }) {
  const s = PLAN_STEPS[step]
  const act = () => {
    if (step === 0) actions.setLeft('problem')
    if (step === 1) actions.stage1()
    if (step === 2) actions.setRight('layouts')
    if (step === 3) actions.setRight('static')
    if (step === 4) actions.stage2()
    if (step === 5) actions.setRight('simulated')
  }
  const label = ['Show the problem', state.stage1 ? 'Run stage 1 again' : 'Run stage 1', 'Show layouts', 'Show static front', 'Simulate shortlist', 'Show simulated results', ''][step]
  return <aside className="demo-guide glass" aria-label="Guided case study"><h3>{s.title}</h3><p>{s.text}</p>
    <div className="button-row">{label && <button className="primary" onClick={act} disabled={(step >= 2 && step <= 4 && !state.stage1 && step !== 4) || (step === 4 && !state.stage1)}>{label}</button>}
      <button disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button><button disabled={step === PLAN_STEPS.length - 1} onClick={() => setStep(step + 1)}>Next</button><button onClick={() => setStep(null)}>Close</button></div>
    <small>step {step + 1} of {PLAN_STEPS.length}</small></aside>
}
