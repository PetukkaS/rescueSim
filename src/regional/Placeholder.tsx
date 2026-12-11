import type { ReactNode } from 'react'
import type { Workspace } from '../ui/modes'
export default function Placeholder({ workspace, nav }: { workspace: Workspace; nav: ReactNode }) {
  return <div className="app"><header className="top glass"><div className="brand"><span className="brand-mark" aria-hidden="true">+</span><div><h1>RescueSim</h1><p>{workspace}</p></div></div>{nav}</header>
    <section className="panel glass" style={{ margin: '6rem auto', maxWidth: 520 }}><h2>Not yet available</h2><p>This workspace is planned for a later milestone.</p></section></div>
}
