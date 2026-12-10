import { Segmented } from './Fields'
import { shareColor, siteColourLabel } from './hazardUi'
import type { SiteColour } from './hazardUi'
import type { OperationSummary } from './model/batch'
import type { SiteCoverage } from './model/coverage'
import { format, percent } from './ui'

/** Demand-weighted reach and service per rescue origin, both within `threshold` of the demand appearing. */
export function siteRows(batch: OperationSummary, coverage: SiteCoverage[]) {
  const byId = new Map(coverage.map(item => [item.id, item]))
  return batch.siteMeans.filter(site => site.initial > 0).map(site => ({
    ...site, reach: byId.get(site.id)?.within ?? 0, service: site.within / site.initial,
  }))
}

/** Geographic reach (one mission at a time) beside what the finite fleet delivers to everyone at once. */
export default function ServiceView({ batch, coverage, threshold, colour, setColour, onSelect }: {
  batch: OperationSummary; coverage: SiteCoverage[] | undefined; threshold: number
  colour: SiteColour; setColour: (colour: SiteColour) => void; onSelect: (id: string) => void
}) {
  if (!coverage) return <p className="muted">Reach is not computed for more than 500 rescue origins.</p>
  const rows = siteRows(batch, coverage).sort((a, b) => (b.reach - b.service) - (a.reach - a.service) || b.initial - a.initial)
  const people = rows.reduce((sum, row) => sum + row.initial, 0)
  const weighted = (pick: (row: typeof rows[number]) => number) => people ? rows.reduce((sum, row) => sum + pick(row) * row.initial, 0) / people : 0
  const reach = weighted(row => row.reach), service = weighted(row => row.service)
  return <>
    <div className="tiles">
      <div className="stat headline"><strong style={{ color: shareColor(reach) }}>{percent(reach)}</strong><span>Reach: a lone helicopter, within {threshold} min</span></div>
      <div className="stat headline"><strong style={{ color: shareColor(service) }}>{percent(service)}</strong><span>Service: this fleet, within {threshold} min</span></div>
    </div>
    <p className="muted">Share of demand delivered to safe reception. Reach assumes one rescue at a time with every aircraft free; service is all demand competing for the finite fleet. Both count minutes from when the demand appears.</p>
    <div className="field">Colour demand clusters on the map by
      <Segmented label="Cluster colour" value={colour} onChange={setColour}
        options={(Object.keys(siteColourLabel) as SiteColour[]).map(key => [key, siteColourLabel[key]])} /></div>
    <p className="muted"><i className="key reach" /> reach <i className="key service" /> service · scale 0–100 % · largest gaps first</p>
    <ul className="dumbbells" aria-label="Reach and service per demand cluster">{rows.map(row => <li key={row.id}>
      <button onClick={() => onSelect(row.id)} title={row.name + ': reach ' + percent(row.reach) + ', service ' + percent(row.service) +
        (row.safeMinutes === null ? '' : ', mean ' + format(row.safeMinutes) + ' min to safety')}>
        <span>{row.name.replace('Demand cluster ', 'Cluster ').replace(' (synthetic)', '')} · {row.initial}</span>
        <span className="track" aria-hidden="true">
          <i className="span" style={{ left: Math.min(row.reach, row.service) * 100 + '%', width: Math.abs(row.reach - row.service) * 100 + '%' }} />
          <i className="dot reach" style={{ left: row.reach * 100 + '%' }} />
          <i className="dot service" style={{ left: row.service * 100 + '%' }} />
        </span>
        <b>{percent(row.service)}</b>
      </button></li>)}</ul>
  </>
}
