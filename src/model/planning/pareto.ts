/** Empirical non-dominated set of evaluated configurations (all axes minimised). It is not a proof about the whole design space. */
export interface Pt { id: string; values: number[] }
export const dominates = (a: number[], b: number[]) => a.every((v, i) => v <= b[i]) && a.some((v, i) => v < b[i])
export function paretoFront(points: Pt[]): string[] {
  return points.filter(p => !points.some(q => q.id !== p.id && dominates(q.values, p.values))).map(p => p.id)
}
/** Successive fronts, best first. */
export function paretoLayers(points: Pt[]): string[][] {
  const layers: string[][] = []
  let rest = [...points]
  while (rest.length) { const front = paretoFront(rest); layers.push(front); rest = rest.filter(p => !front.includes(p.id)) }
  return layers
}
