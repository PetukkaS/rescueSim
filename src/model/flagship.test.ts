/** The downloadable flagship scenarios in public/scenarios are generated from code and must import again. `WRITE_SCENARIOS=1 npm test` rewrites them. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { networkDesign, networkDesignMixed } from './planning/scenarios'
import { exportProblem, parseProblem } from './planning/schema'
import { baltic, finland } from './regional/scenarios'
import { importRegional, toEnvelope as regionalEnvelope } from './regional/schema'
import { balticMultimodal } from './multimodal/scenarios'
import { exportMm, importMm } from './multimodal/schema'
import { cascadiaMultimodal } from './multimodal/cascadia'
import { parseBundled } from './hazard'

const cascadiaText = () => {
  const read = (p: string) => JSON.parse(readFileSync(new URL('../../public/data/' + p, import.meta.url), 'utf8'))
  return exportMm(cascadiaMultimodal(parseBundled(read('cascadia-sw-wa.json')), read('geo/land-cascadia.json').rings))
}
import { missingVessel } from './sar/scenarios'
import { importSar, toEnvelope as sarEnvelope } from './sar/schema'

const dir = new URL('../../public/scenarios/', import.meta.url)
const files: [string, () => string, (t: string) => unknown][] = [
  ['baltic-mass-rescue.rescuesim.json', () => JSON.stringify(regionalEnvelope(baltic()), null, 2), importRegional],
  ['missing-vessel-search.rescuesim.json', () => JSON.stringify(sarEnvelope(missingVessel()), null, 2), importSar],
  ['finland-operations.rescuesim.json', () => JSON.stringify(regionalEnvelope({ ...finland(), horizonMinutes: 7 * 1440 }), null, 2), importRegional],
  ['national-network-design.planning.json', () => exportProblem(networkDesign()), parseProblem],
  ['baltic-multimodal.multimodal.json', () => exportMm(balticMultimodal()), importMm],
  ['cascadia-multimodal.multimodal.json', cascadiaText, importMm],
  ['national-network-design-mixed.planning.json', () => exportProblem(networkDesignMixed()), parseProblem],
]
describe('flagship scenario files', () => {
  if (process.env.WRITE_SCENARIOS) { mkdirSync(dir, { recursive: true }); for (const [name, make] of files) writeFileSync(new URL(name, dir), make() + '\n') }
  for (const [name, make, parse] of files) {
    it(name + ' is current and imports', () => {
      expect(existsSync(new URL(name, dir))).toBe(true)
      const text = readFileSync(new URL(name, dir), 'utf8')
      expect(text.trim()).toBe(make().trim())
      expect(() => parse(text)).not.toThrow()
    })
  }
})
