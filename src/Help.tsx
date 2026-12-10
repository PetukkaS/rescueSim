import { forwardRef } from 'react'
import { ENGINE } from './model/scenario'

const Help = forwardRef<HTMLDialogElement, { onClose: () => void }>(function Help({ onClose }, ref) {
  return <dialog ref={ref} className="help" aria-labelledby="help-title">
    <h2 id="help-title">Methodology and help</h2>
    <p>An experimental demonstration accompanying Petri Suurnäkki's 2025 University of Helsinki master's thesis on controlling uncertainty in command and control systems, §3.1.1–3.1.2 and Appendices A/B.</p>
    <p className="warning-text">Unsuitable for rescue planning, flight dispatch, emergency advice, medical decisions or aircraft performance decisions.</p>
    <h3>Getting started</h3>
    <ol>
      <li>Load a demonstration scenario from the Scenario tab.</li>
      <li><strong>Coverage</strong> maps hypothetical single missions to each grid cell. <strong>Operation</strong> simulates a finite fleet with competing demand.</li>
      <li>Select map objects to inspect and edit them. Editing a scenario clears results, so they never go stale.</li>
      <li>After an operation run, use the playback bar to replay the recorded first trial.</li>
    </ol>
    <h3>Hazard-driven demand</h3>
    <p>Setup → Hazard loads the Washington Geological Survey Cascadia tsunami data or imports your own layer. Rescue demand and medical needs generated from it are synthetic: the shares and probabilities are illustrative assumptions you can change. The bundled layer is a resampled extract and not an official hazard or evacuation map.</p>
    <h3>Model in brief</h3>
    <p>Coverage independently samples one-sortie missions at cell centers and checks every leg against fuel, reserve and onward refuelling. Times are conditional on delivery by the horizon.</p>
    <p>Operation dispatches individual helicopters, reserves seats and destination places, and tracks each person from rescue origin to safe reception, triage, medical care and shelter. Safe arrival is not pathway completion when further care or sheltering is required.</p>
    <p>Care probabilities, capacities, durations, aircraft performance and facilities are illustrative or historical model inputs. The script as printed matches digitized thesis Figure 3.2 values within Monte Carlo noise; that is not a bit-level reproduction or a validation of the method.</p>
    <h3>Keyboard</h3>
    <p>Tab moves between controls; arrow keys adjust sliders and the map when focused; Escape cancels map placement and closes dialogs.</p>
    <p className="muted">RescueSim {ENGINE}. Runs entirely in your browser. Map data © OpenStreetMap contributors. See METHODOLOGY.md in the repository for definitions.</p>
    <p className="muted">© 2026 Petri Suurnäkki. Source-available, not open-source, under the <a href="https://polyformproject.org/licenses/noncommercial/1.0.0" target="_blank" rel="noreferrer">PolyForm Noncommercial License 1.0.0</a>. Third-party components and map data keep their own licences.</p>
    <button className="primary" onClick={onClose}>Close</button>
  </dialog>
})
export default Help
