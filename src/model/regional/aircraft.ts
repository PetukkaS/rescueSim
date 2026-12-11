/**
 * Extended aircraft model for complete rescue missions, and the editable profile library.
 *
 * PROVENANCE. Each profile lists, per parameter, whether the value is `public` (an approximate figure quoted in
 * public manufacturer or open reference material), or `assumed` (an illustrative value chosen for this
 * simulator). Figures marked `public` were entered from general knowledge of those sources and were NOT
 * re-verified against the cited documents in the session that wrote them; treat them as approximate.
 * Fuel flows, hover and ground burn, hoist times, crew availability and servicing times are always assumed.
 * These profiles are illustrative. They are not certified performance data and must not be used for planning.
 */
export type Provenance = 'public' | 'assumed'

export interface AircraftType {
  id: string
  name: string
  manufacturer: string
  /** True airspeeds, knots. */
  cruiseKnots: number
  searchKnots: number
  approachKnots: number
  /** Usable fuel, kg. */
  fuelKg: number
  /** Fuel flow, kg per hour. */
  burn: { cruise: number; search: number; hover: number; ground: number }
  /** Reserve that must remain at every landing, kg. */
  reserveKg: number
  /** Maximum operational endurance of one sortie, minutes (independent of fuel). */
  enduranceMinutes: number
  seats: number
  stretchers: number
  hoist: boolean
  hoistMinutesPerPerson: number
  /** Minutes on the ground (or hover) to load an incident group when landing pickup is possible. */
  landingPickupMinutes: number
  canLand: boolean
  prepMinutes: number
  /** Kilograms of fuel loaded per minute. */
  refuelKgPerMinute: number
  turnaroundMinutes: number
  limits: {
    maxWindKnots: number
    minVisibilityKm: number
    minCeilingFt: number
    /** May operate when the simplified icing indicator is set. */
    icingCapable: boolean
    nightHoist: boolean
    maxSeaState: number
    /**
     * Optional envelope extensions. All are hard feasibility limits (the sortie is refused), unlike `degradation`, which only slows or
     * burns more. Values are assumed for illustration and are not certified operating limits. Absent means no limit.
     */
    maxCrosswindKnots?: number
    minTemperatureC?: number
    maxTemperatureC?: number
    /** Wind limit while hoisting (hover over the pickup). */
    maxHoistWindKnots?: number
    /** Highest pickup or landing-site elevation, metres. */
    maxElevationM?: number
    /** Highest icing-risk index (0..1) the aircraft may fly in. Absent: icingCapable ? 1 : 0, which keeps the earlier behaviour. */
    maxIcingRisk?: number
    /** Highest sea state in which the aircraft may transit over water (distinct from the hoist limit). */
    maxSeaStateTransit?: number
  }
  /** Compatible facility classes the aircraft may land at; empty means all. */
  compatibleClasses: string[]
  /** Provenance of each numeric parameter group. */
  provenance: Partial<Record<string, { kind: Provenance; note: string }>>
  notes?: string
}

const PUB = 'Approximate public manufacturer/open-source figure, not re-verified in the build session.'
const ASM = 'Assumed for illustration.'
type Spec = { id: string; name: string; manufacturer: string; cruise: number; fuelKg: number; cruiseBurn: number; seats: number; stretchers: number
  hoist: boolean; endurance: number; maxWind: number; icing: boolean; refuel: number; notes: string; hoistPerPerson?: number; classes?: string[] }
const make = (s: Spec): AircraftType => ({
  id: s.id, name: s.name, manufacturer: s.manufacturer,
  cruiseKnots: s.cruise, searchKnots: Math.round(s.cruise * .65 / 5) * 5, approachKnots: Math.round(s.cruise * .5 / 5) * 5,
  fuelKg: s.fuelKg, burn: { cruise: s.cruiseBurn, search: Math.round(s.cruiseBurn * .9), hover: Math.round(s.cruiseBurn * 1.15), ground: Math.round(s.cruiseBurn * .3) },
  reserveKg: Math.round(s.cruiseBurn * .5), enduranceMinutes: s.endurance, seats: s.seats, stretchers: s.stretchers,
  hoist: s.hoist, hoistMinutesPerPerson: s.hoistPerPerson ?? 4, landingPickupMinutes: 5, canLand: true,
  prepMinutes: 10, refuelKgPerMinute: s.refuel, turnaroundMinutes: 20,
  limits: { maxWindKnots: s.maxWind, minVisibilityKm: 1.5, minCeilingFt: 300, icingCapable: s.icing, nightHoist: true, maxSeaState: 6 },
  compatibleClasses: s.classes ?? [],
  provenance: {
    speed: { kind: 'public', note: PUB + ' Cruise speed only; search and approach speeds are assumed fractions of cruise.' },
    fuel: { kind: 'public', note: PUB + ' Usable fuel mass varies with configuration and fuel density.' },
    capacity: { kind: 'public', note: PUB + ' Seats and stretchers depend on the cabin configuration.' },
    burn: { kind: 'assumed', note: ASM + ' Cruise flow is a rounded typical value; search, hover and ground flows are assumed ratios.' },
    hoist: { kind: 'assumed', note: ASM + ' Hoisting minutes per person depend on sea state, crew and rescue method.' },
    servicing: { kind: 'assumed', note: ASM + ' Preparation, refuelling rate, turnaround, reserve and weather limits.' },
    availability: { kind: 'assumed', note: ASM + ' Crew availability and aircraft serviceability are scenario inputs.' },
  },
  notes: s.notes,
})

/** Representative, illustrative profiles. Edit freely; edits never change the originals in this list. */
export const AIRCRAFT_LIBRARY: AircraftType[] = [
  make({ id: 'h145', name: 'Airbus H145 (representative)', manufacturer: 'Airbus Helicopters', cruise: 130, fuelKg: 580, cruiseBurn: 250, seats: 8, stretchers: 2,
    hoist: true, endurance: 180, maxWind: 45, icing: false, refuel: 30, notes: 'Light twin. Typical HEMS and light SAR type.', classes: ['hospital', 'base', 'pad'] }),
  make({ id: 'aw139', name: 'Leonardo AW139 (representative)', manufacturer: 'Leonardo', cruise: 150, fuelKg: 1200, cruiseBurn: 480, seats: 12, stretchers: 4,
    hoist: true, endurance: 270, maxWind: 50, icing: true, refuel: 45, notes: 'Medium twin used for SAR and offshore transport.' }),
  make({ id: 'aw189', name: 'Leonardo AW189 (representative)', manufacturer: 'Leonardo', cruise: 145, fuelKg: 2000, cruiseBurn: 700, seats: 16, stretchers: 6,
    hoist: true, endurance: 330, maxWind: 50, icing: true, refuel: 55, notes: 'Super-medium SAR and offshore helicopter.' }),
  make({ id: 'h225', name: 'Airbus H225 (representative)', manufacturer: 'Airbus Helicopters', cruise: 140, fuelKg: 2000, cruiseBurn: 800, seats: 19, stretchers: 6,
    hoist: true, endurance: 330, maxWind: 50, icing: true, refuel: 55, notes: 'Heavy twin used for SAR and offshore transport.' }),
  make({ id: 's92', name: 'Sikorsky S-92 (representative)', manufacturer: 'Sikorsky', cruise: 145, fuelKg: 2600, cruiseBurn: 850, seats: 19, stretchers: 8,
    hoist: true, endurance: 360, maxWind: 50, icing: true, refuel: 60, notes: 'Heavy SAR and offshore helicopter.' }),
  make({ id: 'aw101', name: 'Leonardo AW101 (representative)', manufacturer: 'Leonardo', cruise: 145, fuelKg: 3100, cruiseBurn: 1000, seats: 24, stretchers: 12,
    hoist: true, endurance: 420, maxWind: 55, icing: true, refuel: 70, hoistPerPerson: 5, notes: 'Heavy three-engine SAR and utility helicopter.' }),
  make({ id: 'nh90', name: 'NH90 (representative)', manufacturer: 'NHIndustries', cruise: 145, fuelKg: 2000, cruiseBurn: 750, seats: 20, stretchers: 12,
    hoist: true, endurance: 300, maxWind: 50, icing: true, refuel: 55, notes: 'Military transport helicopter; naval and tactical variants differ.' }),
]

/** Thesis example: speed, range and capacity follow the HH-60J example of the original coverage experiment; fuel flow and mass are assumed so that 80 % of the tank gives the thesis range. */
export const THESIS_HH60: AircraftType = {
  ...make({ id: 'hh60', name: 'HH-60J (thesis example)', manufacturer: 'Sikorsky', cruise: 140, fuelKg: 1340, cruiseBurn: 500, seats: 6, stretchers: 3,
    hoist: true, endurance: 240, maxWind: 45, icing: true, refuel: 45, notes: 'Parameters follow the thesis coverage example (140 kt, 300 nm, 6 persons); fuel mass and flow are assumed.' }),
  provenance: { speed: { kind: 'public', note: 'Thesis example value.' }, capacity: { kind: 'public', note: 'Thesis example value.' },
    fuel: { kind: 'assumed', note: 'Chosen so that 80 % of the tank gives the thesis range of 300 nm at 140 kt and 500 kg/h.' }, burn: { kind: 'assumed', note: ASM },
    hoist: { kind: 'assumed', note: ASM }, servicing: { kind: 'assumed', note: ASM }, availability: { kind: 'assumed', note: ASM } },
}

export const libraryProfile = (id: string) => AIRCRAFT_LIBRARY.find(item => item.id === id)

/** Stable fingerprint of the library values; changes when a figure is edited, so scenarios can record what they used. */
export const profileIssues = (p: AircraftType): string[] => {
  const issues: string[] = []
  const positive: [string, number][] = [['cruise speed', p.cruiseKnots], ['search speed', p.searchKnots], ['approach speed', p.approachKnots], ['fuel capacity', p.fuelKg],
    ['cruise burn', p.burn.cruise], ['search burn', p.burn.search], ['hover burn', p.burn.hover], ['endurance', p.enduranceMinutes], ['seats', p.seats], ['refuelling rate', p.refuelKgPerMinute]]
  for (const [name, value] of positive) if (!(value > 0) || !Number.isFinite(value)) issues.push(name + ' must be positive.')
  if (!(p.burn.ground >= 0)) issues.push('ground burn must not be negative.')
  if (!(p.reserveKg >= 0) || p.reserveKg >= p.fuelKg) issues.push('Reserve must be at least 0 and below usable fuel.')
  if (p.stretchers < 0 || p.stretchers > p.seats) issues.push('Stretchers must be between 0 and the seat count.')
  if (p.hoist && !(p.hoistMinutesPerPerson > 0)) issues.push('Hoisting duration per person must be positive.')
  return issues
}
