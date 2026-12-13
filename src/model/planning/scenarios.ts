/**
 * Shipped planning problem: national network design for a fictional Finnish-style helicopter rescue network.
 * Coordinates are approximate real towns; costs, fleets and demand are invented.
 */
import { finland } from '../regional/scenarios'
import { PLANNING_SCHEMA } from './types'
import type { Candidate, PlanningProblem } from './types'

const existing = (id: string, name: string, lat: number, lon: number, region: string): Candidate => ({ id, name, lat, lon, region, status: 'existing', capacity: 3, cost: 10 })
const cand = (id: string, name: string, lat: number, lon: number, region: string, cost = 10): Candidate => ({ id, name, lat, lon, region, status: 'candidate', capacity: 3, cost })

export function networkDesign(): PlanningProblem {
  const simulation = finland()
  const bases = simulation.sites.filter(s => s.base)
  const candidates: Candidate[] = [
    ...bases.map(s => existing(s.id, s.name.replace(' base', ''), s.lat, s.lon, s.region)),
    cand('c-kemi', 'Kemi', 65.78, 24.6, 'N'), cand('c-kajaani', 'Kajaani', 64.29, 27.69, 'N'), cand('c-kokkola', 'Kokkola', 63.72, 23.15, 'W'), cand('c-pori', 'Pori', 61.46, 21.8, 'W'),
    cand('c-mikkeli', 'Mikkeli', 61.69, 27.2, 'E'), cand('c-kittila', 'Kittilä', 67.7, 24.85, 'N', 14), cand('c-ivalo', 'Ivalo', 68.61, 27.41, 'N', 14), cand('c-seinajoki', 'Seinäjoki', 62.69, 22.84, 'W'),
    cand('c-hameenlinna', 'Hämeenlinna', 61.0, 24.46, 'S'), cand('c-savonlinna', 'Savonlinna', 61.86, 28.94, 'E'), cand('c-kuusamo', 'Kuusamo', 65.97, 29.2, 'N', 12), cand('c-sodankyla', 'Sodankylä', 67.42, 26.6, 'N', 12),
    cand('c-kemijarvi', 'Kemijärvi', 66.71, 27.43, 'N', 12), cand('c-rauma', 'Rauma', 61.13, 21.5, 'W'), cand('c-porvoo', 'Porvoo', 60.39, 25.66, 'S'), cand('c-hanko', 'Hanko', 59.82, 22.95, 'S'),
    cand('c-raahe', 'Raahe', 64.69, 24.48, 'N'), cand('c-ylivieska', 'Ylivieska', 64.07, 24.53, 'N'), cand('c-varkaus', 'Varkaus', 62.31, 27.87, 'E'), cand('c-kotka', 'Kotka', 60.47, 26.95, 'S'),
  ]
  return {
    app: 'rescuesim', kind: 'planning', schema: PLANNING_SCHEMA, id: 'network-design', name: 'National network design', fictional: true,
    description: 'Where should a fictional national helicopter rescue network open bases, and how should aircraft be allocated? Ten existing bases, twenty candidate towns, population-weighted synthetic demand.',
    candidates, demandCellKm: 25, aircraftType: 'h145', basesMin: 8, basesMax: 14, fleetSizes: [10, 12, 14], thresholds: [30, 60, 90], prepMinutes: 5, detour: 1.1, busyFraction: .25,
    aircraftCost: 25, keepExisting: false, perBaseCap: 3, simulation, simulationHorizonMinutes: 7 * 1440, seeds: { search: 4242 },
    assumptions: [
      'Candidate towns are approximate real places; whether any has a suitable site is not assessed.',
      'Costs are invented units. A base costs 10 to 14 units, an aircraft 25 units. They are not budgets.',
      'Static travel time is preparation time plus great-circle distance times a detour factor at the aircraft cruise speed. Wind, weather, hospitals, fuel and queueing are ignored in stage 1.',
      'Demand is the synthetic Gaussian-mixture model of the Finland scenario, discretised on a coarse grid.',
      'Stage 2 simulates one round-the-clock crew per aircraft with the finite-fleet regional engine and identical incident streams for every configuration.',
    ],
  }
}

/** The national problem with a mixed fleet and a budget ladder. Costs are invented. Two imported sites await approval, one is approved, and the smallest site only accepts the light type. */
export function networkDesignMixed(): PlanningProblem {
  const p = networkDesign()
  const mark = (id: string, patch: Partial<Candidate>) => { const c = p.candidates.find(x => x.id === id); if (c) Object.assign(c, patch) }
  mark('c-kuusamo', { imported: true, note: 'Imported from an airport list. Not approved: suitability has not been assessed.' })
  mark('c-ivalo', { imported: true, note: 'Imported from an airport list. Not approved: suitability has not been assessed.' })
  mark('c-kittila', { imported: true, approved: true, note: 'Imported, then approved manually for this study.' })
  mark('c-hanko', { allowedTypes: ['h145'], note: 'Small site: light type only (assumed).' })
  const types = Array.from(new Set(p.simulation.fleet.map(a => a.type)))
  return { ...p, id: 'network-design-mixed', name: 'National network design, mixed fleet',
    description: 'The national network with three aircraft types, a budget ladder and site suitability. Imported airport sites count only after manual approval.',
    mixed: { types: [{ type: 'h145', available: 10, cost: 25 }, { type: 'aw139', available: 6, cost: 45 }, ...(types.includes('aw189') ? [] : [{ type: 'aw189', available: 3, cost: 70 }])], budgets: [350, 450, 550] },
    fleetSizes: [14], screening: { environment: false, fuel: true, minute: 0 },
    assumptions: [...p.assumptions.filter(a => !a.startsWith('Costs are invented')), 'Costs are invented units: bases 10 to 14, aircraft 25 (light), 45 (medium), 70 (heavy). They are not budgets of any real organisation.',
      'Stage 1 screening excludes demand points beyond the out-and-back fuel range of a type (no refuelling away from the base). The simulation in stage 2 refuels at hospitals and pads.',
      'Imported sites are unsuitable until approved. Approval here is part of the fictional study design and implies no site assessment.'] }
}
export const PLANNING_PROBLEMS = { 'network-design': networkDesign, 'network-design-mixed': networkDesignMixed } as const
