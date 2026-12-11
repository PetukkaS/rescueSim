import { WORKSPACES } from './modes'
import type { DisasterView, Workspace } from './modes'

export default function ModeNav({ workspace, onWorkspace, view, onView, narrow }: { workspace: Workspace; onWorkspace: (w: Workspace) => void; view: DisasterView; onView: (v: DisasterView) => void; narrow: boolean }) {
  if (narrow) return <select aria-label="Simulation mode" className="mode-select" value={workspace === 'disaster' && view === 'missions' ? 'disaster:missions' : workspace}
    onChange={event => { const [w, v] = event.target.value.split(':'); onView((v as DisasterView) ?? 'evacuation'); onWorkspace(w as Workspace) }}>
    {WORKSPACES.map(([id, name]) => id === 'disaster' ? [<option key={id} value="disaster">{name}: evacuation case</option>, <option key="m" value="disaster:missions">{name}: regional missions</option>] : <option key={id} value={id}>{name}</option>)}
  </select>
  return <nav className="modes" aria-label="Simulation mode">
    <div className="segmented">{WORKSPACES.map(([id, name, hint]) => <button key={id} title={hint} aria-pressed={workspace === id} onClick={() => onWorkspace(id)}>{name}</button>)}</div>
    {workspace === 'disaster' && <div className="segmented sub" role="group" aria-label="Disaster response view">
      <button aria-pressed={view === 'evacuation'} onClick={() => onView('evacuation')}>Evacuation case study</button>
      <button aria-pressed={view === 'missions'} onClick={() => onView('missions')}>Regional missions</button>
    </div>}
  </nav>
}
