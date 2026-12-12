/** Top-level router between the classic coverage and evacuation workspaces and the regional modes. */
import { useEffect, useState } from 'react'
import App from './App'
import MissionsApp from './regional/MissionsApp'
import PlanningApp from './plan/PlanningApp'
import MultimodalApp from './multimodal/MultimodalApp'
import Gallery from './gallery/Gallery'
import SearchApp from './sar/SearchApp'
import OperationsApp from './ops/OperationsApp'
import ModeNav from './ui/ModeNav'
import { useViewport } from './ui/Frame'
import type { DisasterView, Workspace } from './ui/modes'
import type { RegionalId } from './model/regional/scenarios'

const WORKSPACE_IDS: Workspace[] = ['coverage', 'disaster', 'search', 'operations', 'planning', 'multimodal', 'gallery']
function fromUrl(): { workspace: Workspace; view: DisasterView; scenario?: string } {
  const q = new URLSearchParams(window.location.search)
  const mode = q.get('mode') as Workspace | null
  const scenario = q.get('scenario')
  if (q.get('case') === 'cascadia') return { workspace: 'disaster', view: 'evacuation' }
  const workspace = mode && WORKSPACE_IDS.includes(mode) ? mode : 'coverage'
  return { workspace, view: q.get('view') === 'missions' || scenario ? 'missions' : 'evacuation', scenario: scenario ?? undefined }
}

export default function Shell() {
  const start = fromUrl()
  const [workspace, setWorkspace] = useState<Workspace>(start.workspace)
  const [view, setView] = useState<DisasterView>(start.view)
  const narrow = useViewport() < 900
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    if (q.get('case')) return
    q.set('mode', workspace); if (workspace === 'disaster') q.set('view', view); else q.delete('view'); q.delete('scenario')
    window.history.replaceState(null, '', window.location.pathname + '?' + q.toString())
  }, [workspace, view])
  const nav = <ModeNav workspace={workspace} onWorkspace={setWorkspace} view={view} onView={setView} narrow={narrow} />
  if (workspace === 'coverage') return <App forced="coverage" nav={nav} />
  if (workspace === 'disaster' && view === 'evacuation') return <App forced="operation" nav={nav} />
  if (workspace === 'disaster') return <MissionsApp workspace={workspace} onWorkspace={setWorkspace} view={view} onView={setView} narrow={narrow} initialId={start.scenario as RegionalId | undefined} />
  if (workspace === 'search') return <SearchApp workspace={workspace} onWorkspace={setWorkspace} view={view} onView={setView} narrow={narrow} />
  if (workspace === 'operations') return <OperationsApp workspace={workspace} onWorkspace={setWorkspace} view={view} onView={setView} narrow={narrow} />
  if (workspace === 'gallery') return <Gallery nav={nav} />
  if (workspace === 'multimodal') return <MultimodalApp workspace={workspace} onWorkspace={setWorkspace} view={view} onView={setView} narrow={narrow} initialScenario={start.scenario} />
  return <PlanningApp workspace={workspace} onWorkspace={setWorkspace} view={view} onView={setView} narrow={narrow} />
}
