import { useEffect } from 'react'
import { GALLERY } from './cases'

/** Index of the flagship scenarios. Links reload the page with a query so each workspace starts on its scenario. */
export default function Gallery({ nav }: { nav: React.ReactNode }) {
  useEffect(() => { document.title = 'RescueSim: scenario gallery' }, [])
  const base = import.meta.env.BASE_URL
  return <div className="gallery-page">
    <header className="gallery-top"><div className="brand"><span className="brand-mark" aria-hidden="true">+</span><div><h1>RescueSim</h1><p>Scenario gallery</p></div></div>{nav}</header>
    <main className="gallery-main">
      <p className="muted">Every deployment, fleet and capacity is invented. Results are model outputs under stated assumptions and are not forecasts or operational plans. Case-study numbers are in <code>docs/case-studies</code> in the repository, produced by <code>scripts/casestudies.ts</code>.</p>
      <ul className="gallery-grid">{GALLERY.map(c => <li key={c.id} className="gallery-card">
        <p className="gallery-kind">{c.kind}</p><h2>{c.title}</h2><p>{c.summary}</p><p className="muted"><strong>Shows:</strong> {c.shows}</p>
        <div className="button-row">{c.open.map(o => <a key={o.query} className="button-link" href={base + '?' + o.query}>{o.label}</a>)}{c.file && <a className="button-link" href={base + c.file} download>Download scenario file</a>}</div>
        {c.study && <p className="muted">Study: <code>{c.study}</code></p>}
      </li>)}</ul>
    </main>
  </div>
}
