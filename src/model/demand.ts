import { rng, seedFor } from './scenario'
import type { Location, Probabilities, Scenario } from './scenario'

/** Mutually exclusive care requirement of one person. Escalation is revealed only after lower-level care. */
export const NEED = { none: 0, lower: 1, escalating: 2, higher: 3 } as const

export function probabilities(scenario: Scenario, site: Location): Probabilities {
  const { medical, higher, escalate } = scenario.medical
  return { medical, higher, escalate, ...site.demand }
}

/**
 * One outcome per person, keyed by trial and rescue origin, independent of dispatch policy.
 * P(medical) = medical. P(higher | medical) = higher. P(escalate | medical and not higher) = escalate.
 * Three uniforms are always drawn per person, so changing one probability leaves the other draws in place.
 */
export function sampleDemand(scenario: Scenario, site: Location, trialSeed: number): Uint8Array {
  const needs = new Uint8Array(site.people)
  const p = probabilities(scenario, site)
  if (p.medical <= 0) return needs
  const random = rng(seedFor(trialSeed, 'demand', site.id))
  for (let i = 0; i < needs.length; i++) {
    const a = random(), b = random(), c = random()
    if (a < p.medical) needs[i] = b < p.higher ? NEED.higher : c < p.escalate ? NEED.escalating : NEED.lower
  }
  return needs
}
