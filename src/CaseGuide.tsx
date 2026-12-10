export const CASE_STEPS: { title: string; text: string }[] = [
  { title: 'The hazard', text: 'Modelled maximum flow depth of a magnitude 9.0 Cascadia (L1) tsunami in southwest Washington, from the Washington Geological Survey. Dots give published first wave arrival times. This is a maximum envelope, not a wave moving over time.' },
  { title: 'Who is exposed', text: '2020 census residents, spread over their census blocks. Setup → Hazard counts residents in each depth class.' },
  { title: 'Synthetic demand', text: 'An assumed small share of exposed residents needs helicopter rescue. Seeded draws group them into pickup clusters that appear at the nearest wave arrival time. These numbers are illustrative.' },
  { title: 'The rescue', text: 'A finite, fictional fleet flies fuel-limited sorties to high-ground reception and moves medical cases onward. This is minute 150 of the first trial; press Play below.' },
  { title: 'Reach is not service', text: 'A lone helicopter could reach nearly every cluster quickly. The same fleet serving everyone at once cannot. Map colours show the gap per cluster.' },
  { title: 'What would help?', text: 'Compare smaller and larger fleets, an extra forward site and both dispatch policies on identical demand. Press Compare below.' },
]

export default function CaseGuide({ step, setStep, onClose }: { step: number; setStep: (step: number) => void; onClose: () => void }) {
  const current = CASE_STEPS[step]
  const last = step === CASE_STEPS.length - 1
  return <section className="guide" aria-label="Guided case study">
    <p className="muted">Cascadia case study · step {step + 1} of {CASE_STEPS.length}</p>
    <h3>{current.title}</h3>
    <p>{current.text}</p>
    <div className="row">
      <button disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
      {last ? <button className="wide" onClick={onClose}>Finish guide</button> :
        <><button className="primary wide" onClick={() => setStep(step + 1)}>Next</button><button onClick={onClose}>Close</button></>}
    </div>
  </section>
}
