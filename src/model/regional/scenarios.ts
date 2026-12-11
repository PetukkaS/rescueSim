/**
 * Shipped regional scenarios. Geography is real (airports, hospitals and coastlines are real places, with
 * approximate coordinates); every operational assumption is fictional: fleets, crews, incidents, capacities,
 * weather and demand are invented for exercise and demonstration. None of it describes any real organisation.
 */
import { AIRCRAFT_LIBRARY, THESIS_HH60 } from './aircraft'
import type { AircraftType } from './aircraft'
import { calmWeather } from './environment'
import type { EnvironmentConfig } from './environment'
import { defaultDispatch } from './types'
import type { Category, Crew, DemandCentre, DemandModel, FleetAircraft, Incident, RegionalScenario, Site } from './types'

const FICTIONAL = 'Fictional exercise. Real places, invented operations: not an operational plan.'
const typesOf = (...ids: string[]): AircraftType[] => ids.map(id => structuredClone(id === 'hh60' ? THESIS_HH60 : AIRCRAFT_LIBRARY.find(t => t.id === id)!))

const base = (id: string, name: string, lat: number, lon: number, region: string, extra: Partial<Site> = {}): Site =>
  ({ id, name, lat, lon, class: 'base', region, refuel: true, base: true, reception: false, pads: 2, ...extra })
const hospital = (id: string, name: string, lat: number, lon: number, region: string, intakeLimit: number, extra: Partial<Site> = {}): Site =>
  ({ id, name, lat, lon, class: 'hospital', region, refuel: false, base: false, reception: true, pads: 1, intakeLimit, unloadMinutes: 8, ...extra })
const fuel = (id: string, name: string, lat: number, lon: number, region: string): Site =>
  ({ id, name, lat, lon, class: 'fuel', region, refuel: true, base: false, reception: false, pads: 2 })

const craft = (id: string, type: string, baseId: string, region: string, extra: Partial<FleetAircraft> = {}): FleetAircraft => ({ id, type, base: baseId, region, ...extra })
/** One round-the-clock crew per aircraft, stationed at its base, unless a shift is given. */
const crewFor = (fleet: FleetAircraft[], shifts: Record<string, { start: number; minutes: number }> = {}): Crew[] =>
  fleet.map(a => ({ id: 'crew-' + a.id, site: a.base, shiftStart: shifts[a.id]?.start ?? 0, shiftMinutes: shifts[a.id]?.minutes ?? 1440, extensionMinutes: 60 }))

let counter = 0
const inc = (minute: number, name: string, lat: number, lon: number, people: number, region: string, o: Partial<Incident> = {}): Incident =>
  ({ id: 'I-' + String(++counter).padStart(2, '0'), minute, lat, lon, people, stretchers: 0, priority: 2, landing: false, category: 'rescue', region, name, ...o })

// ---------------------------------------------------------------------------------------------------------------
export function baltic(): RegionalScenario {
  counter = 0
  const sites: Site[] = [
    base('fi-malmi', 'Helsinki-Malmi', 60.2546, 25.0428, 'FI'), base('fi-turku', 'Turku', 60.5141, 22.2628, 'FI'), base('fi-mariehamn', 'Mariehamn', 60.1222, 19.8982, 'FI'),
    base('ee-tallinn', 'Tallinn', 59.4133, 24.8328, 'EE'), base('ee-kuressaare', 'Kuressaare', 58.2299, 22.5095, 'EE'),
    base('se-arlanda', 'Stockholm Arlanda', 59.6519, 17.9186, 'SE'), base('se-visby', 'Visby', 57.6628, 18.3462, 'SE'),
    fuel('fuel-hanko', 'Hanko (fuel)', 59.8486, 22.9500, 'FI'), fuel('fuel-uto', 'Utö (fuel)', 59.7794, 21.3753, 'FI'),
    hospital('h-meilahti', 'Helsinki Meilahti hospital', 60.1905, 24.9097, 'FI', 40), hospital('h-turku', 'Turku University Hospital', 60.4482, 22.2965, 'FI', 25),
    hospital('h-mariehamn', 'Mariehamn hospital', 60.1010, 19.9340, 'FI', 15), hospital('h-tallinn', 'North Estonia Medical Centre', 59.4174, 24.7003, 'EE', 40),
    hospital('h-kuressaare', 'Kuressaare hospital', 58.2480, 22.4890, 'EE', 10), hospital('h-karolinska', 'Karolinska hospital', 59.3489, 18.0306, 'SE', 30),
    hospital('h-visby', 'Visby hospital', 57.6318, 18.3048, 'SE', 10),
    { ...hospital('p-helsinki', 'Helsinki South Harbour reception', 60.1673, 24.9547, 'FI', 50, { class: 'port', pads: 2, unloadMinutes: 5 }) },
    { ...hospital('p-tallinn', 'Tallinn harbour reception', 59.4425, 24.7655, 'EE', 50, { class: 'port', pads: 2, unloadMinutes: 5 }) },
  ]
  const fleet: FleetAircraft[] = [
    craft('FI-H1', 'aw139', 'fi-malmi', 'FI'), craft('FI-H2', 'h145', 'fi-malmi', 'FI'), craft('FI-T1', 'h145', 'fi-turku', 'FI'), craft('FI-N1', 'nh90', 'fi-turku', 'FI'),
    craft('FI-M1', 'aw139', 'fi-mariehamn', 'FI'), craft('EE-T1', 'aw139', 'ee-tallinn', 'EE'), craft('EE-T2', 'h225', 'ee-tallinn', 'EE'), craft('EE-K1', 'h145', 'ee-kuressaare', 'EE'),
    craft('SE-A1', 'aw189', 'se-arlanda', 'SE'), craft('SE-A2', 's92', 'se-arlanda', 'SE'), craft('SE-A3', 'aw101', 'se-arlanda', 'SE'), craft('SE-V1', 'aw139', 'se-visby', 'SE'),
  ]
  const environment: EnvironmentConfig = {
    epoch: '2026-10-20T05:00:00Z',
    base: { ...calmWeather(), windFromDeg: 300, windKnots: 24, visibilityKm: 9, ceilingFt: 1800, temperatureC: 8, seaState: 5, currentToDeg: 60, currentKnots: .6 },
    keyframes: [{ minute: 0, patch: { windKnots: 24 } }, { minute: 240, patch: { windKnots: 36 } }, { minute: 480, patch: { windKnots: 28 } }],
    zones: [{ id: 'fog', name: 'Coastal fog near Tallinn (illustrative)', lat: 59.42, lon: 24.8, radiusKm: 28, fromMinute: 60, toMinute: 200, patch: { visibilityKm: .8 } }],
    exclusions: [{ id: 'r1', name: 'Fictional restricted airspace', lat: 59.95, lon: 27.4, radiusKm: 35, reason: 'airspace' }],
    origin: { lat: 59.5, lon: 22 }, gradients: [],
  }
  const incidents: Incident[] = [
    inc(0, 'MV Fictional Aurora: deck evacuation', 59.88, 23.45, 70, 'FI', { stretchers: 12, priority: 2, category: 'vessel-deck' }),
    inc(8, 'Liferaft cluster A', 59.86, 23.40, 36, 'FI', { stretchers: 4, priority: 1, deadlineMinutes: 360, category: 'liferaft' }),
    inc(8, 'Liferaft cluster B', 59.83, 23.55, 28, 'FI', { stretchers: 2, priority: 1, deadlineMinutes: 360, category: 'liferaft' }),
    inc(20, 'Persons in the water', 59.89, 23.40, 14, 'FI', { stretchers: 6, priority: 1, deadlineMinutes: 180, category: 'water' }),
    inc(45, 'Fishing vessel taking water', 59.65, 21.60, 4, 'FI', { priority: 2, category: 'vessel' }),
    inc(70, 'Island medical emergency', 59.92, 20.90, 2, 'FI', { stretchers: 1, priority: 3, landing: true, category: 'medical' }),
    inc(130, 'Ferry passenger, cardiac', 60.25, 20.00, 1, 'FI', { stretchers: 1, priority: 2, category: 'medical' }),
    inc(200, 'Yacht crew', 58.60, 21.20, 3, 'EE', { priority: 3, category: 'vessel' }),
  ]
  const nightLimited = typesOf('h145', 'aw139', 'aw189', 'h225', 's92', 'aw101', 'nh90')
  nightLimited[0].limits.nightHoist = false
  return {
    schema: 3, kind: 'regional', id: 'baltic', name: 'Baltic Sea maritime emergency', fictional: true,
    description: 'A fictional passenger vessel emergency in the northern Baltic with offshore demand, three national fleets, hoist evacuations and limited reception capacity. ' + FICTIONAL,
    bounds: { south: 57.2, north: 61.2, west: 17.0, east: 27.8 }, sites, aircraftTypes: nightLimited, fleet, crews: crewFor(fleet, { 'EE-K1': { start: 0, minutes: 720 } }), incidents, environment,
    horizonMinutes: 720, dispatch: { ...defaultDispatch(), policy: 'earliest-arrival', maxPickups: 2 }, seeds: { scenario: 2026, simulation: 77, policy: 5 }, coverageMinutes: 60, jitter: .1,
    assumptions: ['All incidents, fleets and crews are invented.', 'Aircraft figures are approximate public values or assumptions (see the aircraft library).', 'Straight-line routes; wind enters through ground speed.',
      'Fog near Tallinn and rising wind are synthetic conditions.', 'Reception limits are illustrative.'],
  }
}

export function wilderness(): RegionalScenario {
  counter = 0
  const sites: Site[] = [
    base('fi-rovaniemi', 'Rovaniemi', 66.5648, 25.8304, 'FI'), base('fi-ivalo', 'Ivalo', 68.6073, 27.4053, 'FI'), base('fi-kittila', 'Kittilä', 67.7010, 24.8468, 'FI'),
    base('se-kiruna', 'Kiruna', 67.8222, 20.3367, 'SE'), base('se-lulea', 'Luleå', 65.5436, 22.1219, 'SE'), base('no-tromso', 'Tromsø', 69.6833, 18.9189, 'NO'),
    base('no-bodo', 'Bodø', 67.2692, 14.3653, 'NO'), base('fi-oulu', 'Oulu', 64.9301, 25.3546, 'FI'),
    fuel('f-sodankyla', 'Sodankylä (fuel)', 67.3950, 26.6290, 'FI'), fuel('f-enontekio', 'Enontekiö (fuel)', 68.3626, 23.4243, 'FI'), fuel('f-alta', 'Alta (fuel)', 69.9761, 23.3717, 'NO'),
    fuel('f-gallivare', 'Gällivare (fuel)', 67.1324, 20.8146, 'SE'), fuel('f-kemijarvi', 'Kemijärvi (fuel)', 66.7134, 27.1568, 'FI'),
    hospital('h-rovaniemi', 'Rovaniemi central hospital', 66.4960, 25.7275, 'FI', 30), hospital('h-oulu', 'Oulu University Hospital', 65.0050, 25.5200, 'FI', 40),
    hospital('h-kiruna', 'Kiruna hospital', 67.8500, 20.2100, 'SE', 12), hospital('h-lulea', 'Sunderby hospital', 65.6400, 22.0300, 'SE', 25),
    hospital('h-tromso', 'University hospital of North Norway', 69.6805, 18.9876, 'NO', 25), hospital('h-bodo', 'Nordland hospital Bodø', 67.2885, 14.4100, 'NO', 15),
  ]
  const fleet: FleetAircraft[] = [
    craft('FI-R1', 'h145', 'fi-rovaniemi', 'FI'), craft('FI-R2', 'aw139', 'fi-rovaniemi', 'FI'), craft('FI-I1', 'h145', 'fi-ivalo', 'FI'), craft('FI-K1', 'h145', 'fi-kittila', 'FI'),
    craft('SE-K1', 'aw139', 'se-kiruna', 'SE'), craft('SE-L1', 'h145', 'se-lulea', 'SE'), craft('NO-T1', 'aw189', 'no-tromso', 'NO'), craft('NO-B1', 'aw101', 'no-bodo', 'NO'), craft('FI-O1', 'aw139', 'fi-oulu', 'FI'),
  ]
  const types = typesOf('h145', 'aw139', 'aw189', 'aw101')
  types[0].limits.nightHoist = false; types[0].limits.icingCapable = false
  const environment: EnvironmentConfig = {
    epoch: '2026-02-12T06:00:00Z',
    base: { ...calmWeather(), windFromDeg: 250, windKnots: 16, visibilityKm: 7, ceilingFt: 2500, temperatureC: -12, seaState: 0 },
    keyframes: [{ minute: 0, patch: { windKnots: 16 } }, { minute: 300, patch: { windKnots: 26 } }],
    zones: [{ id: 'storm', name: 'Coastal storm (illustrative)', lat: 69.4, lon: 19.5, radiusKm: 110, fromMinute: 100, toMinute: 320, patch: { windKnots: 55, visibilityKm: 1.2 } },
      { id: 'cloud', name: 'Low cloud over the fells (illustrative)', lat: 68.3, lon: 24.5, radiusKm: 90, fromMinute: 0, toMinute: 400, patch: { ceilingFt: 700, temperatureC: -3, visibilityKm: 3 } }],
    exclusions: [{ id: 'nt', name: 'Fictional restricted area', lat: 69.0, lon: 28.5, radiusKm: 40, reason: 'airspace' }],
  }
  const incidents: Incident[] = [
    inc(0, 'Snowmobile party lost, Lemmenjoki', 68.55, 25.95, 4, 'FI', { landing: true, priority: 2, category: 'wilderness' }),
    inc(15, 'Avalanche, Riksgränsen', 68.42, 18.12, 3, 'SE', { stretchers: 2, priority: 1, category: 'avalanche', deadlineMinutes: 240 }),
    inc(30, 'Injured hiker, Pallas fells', 68.10, 24.05, 1, 'FI', { stretchers: 1, landing: true, priority: 2, category: 'medical' }),
    inc(45, 'Skier fall, Lyngen Alps', 69.62, 20.25, 2, 'NO', { stretchers: 1, priority: 2, category: 'mountain' }),
    inc(60, 'Reindeer herder, snowmobile accident', 69.05, 26.40, 1, 'FI', { stretchers: 1, landing: true, priority: 2, category: 'medical' }),
    inc(90, 'Hut group, Sarek', 67.35, 17.60, 6, 'SE', { priority: 3, category: 'wilderness' }),
    inc(120, 'Light aircraft down, Saltfjellet', 66.75, 15.45, 5, 'NO', { stretchers: 2, priority: 1, category: 'aviation', deadlineMinutes: 300 }),
    inc(150, 'Fishing cabin, Inari lake', 69.10, 27.40, 2, 'FI', { landing: true, priority: 3, category: 'wilderness' }),
    inc(200, 'Ice-fishing group, Kemijärvi', 66.75, 27.30, 5, 'FI', { landing: true, priority: 3, category: 'wilderness' }),
    inc(260, 'Ski tourers overdue, Abisko', 68.35, 18.80, 3, 'SE', { priority: 2, category: 'mountain' }),
  ]
  return {
    schema: 3, kind: 'regional', id: 'wilderness', name: 'Nordic wilderness rescue', fictional: true,
    description: 'Dispersed rescue requests across Finnish Lapland, northern Sweden and Norway with long transits, sparse refuelling and winter weather. ' + FICTIONAL,
    bounds: { south: 64.4, north: 70.6, west: 13.5, east: 29.5 }, sites, aircraftTypes: types, fleet, crews: crewFor(fleet, { 'FI-I1': { start: 0, minutes: 600 }, 'FI-K1': { start: 0, minutes: 720 } }), incidents, environment,
    horizonMinutes: 720, dispatch: { ...defaultDispatch(), policy: 'priority-weighted' }, seeds: { scenario: 2027, simulation: 78, policy: 6 }, coverageMinutes: 60, jitter: .1,
    assumptions: ['Winter day: low sun, so night-hoist limits apply early. Daylight is computed from latitude, date and time.', 'The H145 profile is set not to operate in the simplified icing condition and not to hoist at night.',
      'Storm and cloud zones are synthetic. No terrain model: terrain is represented only by exclusion circles.'],
  }
}

const finlandSites = (): { sites: Site[]; fleet: FleetAircraft[] } => {
  const sites: Site[] = [
    base('hel', 'Helsinki-Malmi base', 60.2546, 25.0428, 'S'), base('tku', 'Turku base', 60.5141, 22.2628, 'S'), base('tmp', 'Tampere-Pirkkala base', 61.4141, 23.6044, 'W'),
    base('jyv', 'Jyväskylä base', 62.3995, 25.6784, 'C'), base('kuo', 'Kuopio base', 63.0071, 27.7978, 'E'), base('vaa', 'Vaasa base', 63.0507, 21.7622, 'W'),
    base('oul', 'Oulu base', 64.9301, 25.3546, 'N'), base('rov', 'Rovaniemi base', 66.5648, 25.8304, 'N'), base('jns', 'Joensuu base', 62.6629, 29.6076, 'E'), base('lpr', 'Lappeenranta base', 61.0446, 28.1444, 'S'),
    fuel('f-lahti', 'Lahti (fuel)', 60.98, 25.65, 'S'), fuel('f-kajaani', 'Kajaani (fuel)', 64.2855, 27.6924, 'N'), fuel('f-kemi', 'Kemi-Tornio (fuel)', 65.7787, 24.5991, 'N'),
    fuel('f-ivalo', 'Ivalo (fuel)', 68.6073, 27.4053, 'N'),
    hospital('h-hus', 'Helsinki Meilahti hospital', 60.1905, 24.9097, 'S', 1e6), hospital('h-tays', 'Tampere University Hospital', 61.5056, 23.8140, 'W', 1e6),
    hospital('h-tyks', 'Turku University Hospital', 60.4482, 22.2965, 'S', 1e6), hospital('h-oys', 'Oulu University Hospital', 65.0050, 25.5200, 'N', 1e6),
    hospital('h-kys', 'Kuopio University Hospital', 62.8870, 27.6240, 'E', 1e6), hospital('h-ksshp', 'Central Finland hospital', 62.2326, 25.7218, 'C', 1e6),
    hospital('h-vaasa', 'Vaasa central hospital', 63.1000, 21.6080, 'W', 1e6), hospital('h-rovaniemi', 'Rovaniemi central hospital', 66.4960, 25.7275, 'N', 1e6),
    hospital('h-pks', 'North Karelia hospital, Joensuu', 62.6000, 29.7500, 'E', 1e6), hospital('h-eksote', 'South Karelia hospital, Lappeenranta', 61.0600, 28.1900, 'S', 1e6),
  ].map(s => s.reception ? { ...s, intakeLimit: undefined, pads: 2 } : s)
  const fleet: FleetAircraft[] = [
    craft('A-HEL1', 'h145', 'hel', 'S'), craft('A-HEL2', 'aw139', 'hel', 'S'), craft('A-TKU1', 'h145', 'tku', 'S'), craft('A-TMP1', 'h145', 'tmp', 'W'), craft('A-JYV1', 'h145', 'jyv', 'C'),
    craft('A-KUO1', 'h145', 'kuo', 'E'), craft('A-VAA1', 'h145', 'vaa', 'W'), craft('A-OUL1', 'aw139', 'oul', 'N'), craft('A-OUL2', 'h145', 'oul', 'N'), craft('A-ROV1', 'aw139', 'rov', 'N'),
    craft('A-JNS1', 'h145', 'jns', 'E'), craft('A-LPR1', 'h145', 'lpr', 'S'),
  ]
  return { sites, fleet }
}

export function finland(): RegionalScenario {
  const { sites, fleet } = finlandSites()
  // Approximate municipal and metropolitan populations (thousands) as relative weights. Illustrative, not statistics.
  const centres: DemandCentre[] = ([
    ['Helsinki region', 60.20, 24.95, 1550, 'S', 22], ['Tampere', 61.50, 23.78, 420, 'W', 16], ['Turku', 60.45, 22.27, 330, 'S', 15], ['Oulu', 65.01, 25.47, 220, 'N', 18], ['Jyväskylä', 62.24, 25.75, 145, 'C', 14],
    ['Kuopio', 62.89, 27.68, 120, 'E', 14], ['Lahti', 60.98, 25.66, 120, 'S', 13], ['Vaasa', 63.10, 21.62, 80, 'W', 12], ['Joensuu', 62.60, 29.76, 78, 'E', 14], ['Lappeenranta', 61.06, 28.19, 73, 'S', 13],
    ['Rovaniemi', 66.50, 25.72, 65, 'N', 20], ['Kajaani', 64.23, 27.73, 36, 'N', 16], ['Lapland fells', 68.0, 25.5, 30, 'N', 60], ['Archipelago coast', 60.1, 21.9, 55, 'S', 25, true], ['Gulf of Bothnia coast', 63.9, 22.4, 45, 'W', 30, true],
    ['Eastern lakeland', 62.0, 28.8, 90, 'E', 28], ['Central rural', 62.8, 24.5, 100, 'C', 30],
  ] as [string, number, number, number, string, number, boolean?][]).map(([, lat, lon, weight, region, sigmaKm, offshore]) => ({ lat, lon, weight, region, sigmaKm, offshore: offshore ?? false }))
  const categories: Category[] = [
    { id: 'medical', name: 'Medical emergency', share: .5, meanPeople: 1.1, maxPeople: 3, stretcherShare: .9, landing: .85, priority: 1 },
    { id: 'accident', name: 'Road or industrial accident', share: .22, meanPeople: 2.4, maxPeople: 8, stretcherShare: .5, landing: .75, priority: 1 },
    { id: 'wilderness', name: 'Wilderness or lake', share: .18, meanPeople: 2.2, maxPeople: 8, stretcherShare: .25, landing: .45, priority: 2, deadlineMinutes: 600 },
    { id: 'transfer', name: 'Urgent inter-hospital transfer', share: .10, meanPeople: 1.0, maxPeople: 2, stretcherShare: 1, landing: 1, priority: 3 },
  ]
  const demand: DemandModel = { kind: 'poisson', utcOffsetHours: 2, perDay: 34,
    hourly: [.35, .25, .2, .2, .25, .4, .7, 1.0, 1.3, 1.5, 1.6, 1.6, 1.6, 1.6, 1.6, 1.5, 1.4, 1.3, 1.1, .9, .7, .6, .5, .4],
    weekday: [1, 1, 1, 1, 1.05, 1.15, 1.1], monthly: [.9, .9, .95, 1, 1, 1.05, 1.2, 1.15, 1, .95, .9, .9], surges: [], centres, categories }
  const environment: EnvironmentConfig = { epoch: '2026-07-06T00:00:00Z', base: { ...calmWeather(), windFromDeg: 240, windKnots: 10, visibilityKm: 15, ceilingFt: 4000, temperatureC: 17, seaState: 2 } }
  return {
    schema: 3, kind: 'regional', id: 'finland', name: 'Finnish regional rescue network', fictional: true,
    description: 'A fictional national helicopter rescue network: ten bases, ten receiving hospitals and population-weighted synthetic demand. ' + FICTIONAL,
    bounds: { south: 59.6, north: 70.2, west: 20.0, east: 31.8 }, sites, aircraftTypes: typesOf('h145', 'aw139'), fleet, crews: crewFor(fleet), incidents: [], demand, environment,
    horizonMinutes: 1440, dispatch: { ...defaultDispatch(), policy: 'priority-weighted', maxPickups: 2 }, seeds: { scenario: 2028, simulation: 79, policy: 7 }, coverageMinutes: 30, jitter: .1,
    assumptions: ['Base locations, fleets, crews and the demand rate are invented.', 'Spatial weights are rounded approximations of population and are not statistics.', 'One crew per aircraft, round the clock.',
      'The demand model generates incidents anew for every replication; fixed incident lists are used only in the guided cases.'],
  }
}

export function cascadia(): RegionalScenario {
  counter = 0
  const sites: Site[] = [
    base('astoria', 'Astoria coastal base', 46.1580, -123.8830, 'OR-N'), base('newport', 'Newport coastal base', 44.5800, -124.0580, 'OR-C'), base('hoquiam', 'Hoquiam coastal base', 46.9712, -123.9363, 'WA-C'),
    base('pa', 'Port Angeles base', 48.1202, -123.4994, 'WA-N'), base('gray', 'Gray Army Airfield (inland)', 47.0790, -122.5800, 'WA-S'), base('bfi', 'Seattle Boeing Field (inland)', 47.5300, -122.3020, 'WA-S'),
    base('pdx', 'Portland (inland)', 45.5887, -122.5975, 'OR-N'), base('salem', 'Salem (inland)', 44.9095, -123.0028, 'OR-C'), base('coos', 'Coos Bay coastal base', 43.4171, -124.2460, 'OR-S'),
    fuel('f-tillamook', 'Tillamook (fuel)', 45.4182, -123.8141, 'OR-N'), fuel('f-olympia', 'Olympia (fuel)', 46.9694, -122.9029, 'WA-S'), fuel('f-eugene', 'Eugene (fuel)', 44.1246, -123.2119, 'OR-C'),
    hospital('h-astoria', 'Columbia Memorial hospital', 46.1805, -123.8305, 'OR-N', 60), hospital('h-aberdeen', 'Grays Harbor hospital', 46.9740, -123.8190, 'WA-C', 50),
    hospital('h-newport', 'Samaritan Pacific hospital', 44.6340, -124.0535, 'OR-C', 40), hospital('h-tacoma', 'Tacoma hospital', 47.2600, -122.4500, 'WA-S', 120),
    hospital('h-ohsu', 'Portland university hospital', 45.4991, -122.6857, 'OR-N', 150), hospital('h-salem', 'Salem hospital', 44.9340, -123.0270, 'OR-C', 100), hospital('h-pa', 'Port Angeles hospital', 48.1100, -123.4300, 'WA-N', 30),
    hospital('h-coos', 'Coos Bay hospital', 43.3800, -124.2170, 'OR-S', 40),
    { ...hospital('r-long', 'Long Beach reception camp', 46.3500, -123.9800, 'WA-S', 150, { class: 'pad', pads: 3, unloadMinutes: 5 }) },
  ]
  const fleet: FleetAircraft[] = [
    craft('C-AST1', 'hh60', 'astoria', 'OR-N'), craft('C-AST2', 'aw139', 'astoria', 'OR-N'), craft('C-NEW1', 'hh60', 'newport', 'OR-C'), craft('C-HOQ1', 'aw139', 'hoquiam', 'WA-C'),
    craft('C-PA1', 'h145', 'pa', 'WA-N'), craft('C-GRY1', 'h225', 'gray', 'WA-S'), craft('C-GRY2', 'aw101', 'gray', 'WA-S'), craft('C-BFI1', 'aw139', 'bfi', 'WA-S'), craft('C-BFI2', 'h145', 'bfi', 'WA-S'),
    craft('C-PDX1', 's92', 'pdx', 'OR-N'), craft('C-PDX2', 'nh90', 'pdx', 'OR-N'), craft('C-SLM1', 'aw189', 'salem', 'OR-C'), craft('C-COS1', 'hh60', 'coos', 'OR-S'),
  ]
  const towns: [string, number, number, number, string][] = [
    ['Long Beach', 46.352, -124.054, 220, 'WA-S'], ['Westport', 46.890, -124.105, 180, 'WA-C'], ['Ocean Shores', 46.970, -124.157, 260, 'WA-C'], ['Seaside', 45.993, -123.923, 300, 'OR-N'],
    ['Cannon Beach', 45.892, -123.962, 120, 'OR-N'], ['Lincoln City', 44.958, -124.018, 200, 'OR-C'], ['Newport', 44.637, -124.053, 160, 'OR-C'], ['Coos Bay', 43.366, -124.217, 150, 'OR-S'], ['La Push', 47.905, -124.636, 60, 'WA-N'],
  ]
  const incidents: Incident[] = towns.map(([name, lat, lon, people, region], k) => inc(18 + k * 3, name + ' tsunami refuge', lat, lon, people, region,
    { landing: true, stretchers: Math.round(people * .12), priority: k % 3 === 0 ? 1 : 2, deadlineMinutes: 480, category: 'tsunami' }))
  const environment: EnvironmentConfig = { epoch: '2026-01-26T05:00:00Z', base: { ...calmWeather(), windFromDeg: 220, windKnots: 18, visibilityKm: 5, ceilingFt: 1500, temperatureC: 6, seaState: 5 },
    zones: [{ id: 'rain', name: 'Heavy rain band (illustrative)', lat: 46.5, lon: -124.0, radiusKm: 120, fromMinute: 60, toMinute: 300, patch: { visibilityKm: 2.2, ceilingFt: 600 } }] }
  const hospitals = sites.map(s => s.class === 'hospital' || s.class === 'pad' ? s : s)
  return {
    schema: 3, kind: 'regional', id: 'cascadia-expanded', name: 'Expanded Cascadia disaster', fictional: true,
    description: 'A larger, regional version of the thesis-inspired Cascadia exercise: thirteen heterogeneous aircraft, coastal and inland bases, concentrated coastal demand appearing within the first hour and timed base closures. ' + FICTIONAL +
      ' The original thesis-style example is kept separately under Disaster response.',
    bounds: { south: 43.0, north: 48.5, west: -125.2, east: -121.8 }, sites: hospitals, aircraftTypes: typesOf('hh60', 'aw139', 'h145', 'h225', 'aw101', 's92', 'nh90', 'aw189'), fleet, crews: crewFor(fleet), incidents, environment,
    horizonMinutes: 960, dispatch: { ...defaultDispatch(), policy: 'priority-weighted', maxPickups: 2 }, seeds: { scenario: 2029, simulation: 80, policy: 8 }, coverageMinutes: 60, jitter: .1,
    assumptions: ['Incident groups are placed at coastal towns, not at modelled tsunami inundation. They stand for people at refuge points reached by helicopter.', 'No hazard propagation. Base flooding is represented by the closure windows if you add them (see "Coastal bases flooded").',
      'Fleet composition is invented and mixes military-style and civilian profiles for heterogeneity.'],
  }
}

/** Alternative facility configuration of the expanded Cascadia exercise: coastal bases and reception sites closed by flooding. */
export function cascadiaFlooded(): RegionalScenario {
  const s = cascadia()
  const closed = new Set(['astoria', 'hoquiam', 'newport', 'coos', 'h-astoria', 'h-aberdeen', 'r-long'])
  return { ...s, id: 'cascadia-flooded', name: 'Expanded Cascadia disaster, coastal facilities flooded',
    sites: s.sites.map(site => closed.has(site.id) ? { ...site, closures: [{ from: 25, to: s.horizonMinutes }] } : site),
    description: s.description + ' Alternative configuration: coastal bases, hospitals and the reception camp close 25 minutes after the earthquake.' }
}

/**
 * v0.7 demonstration: the Baltic emergency with a synthetic gridded wind field, a time-limited restricted polygon that routes must
 * go around, an icing region that only icing-capable types may enter, and wind-driven performance degradation. Every environmental
 * value here is synthetic; none is measured, forecast or reanalysis data.
 */
export function balticEnvironment(): RegionalScenario {
  const b = baltic()
  const nx = 5, ny = 4, south = 57.2, north = 61.2, west = 17, east = 27.8
  const node = (f: (i: number, j: number) => number) => Array.from({ length: nx * ny }, (_, k) => f(Math.floor(k / nx), k % nx))
  // A synthetic gale front moving east: wind from the west-north-west, strongest in the west at first.
  const speed = (shift: number) => node((_i, j) => 12 + 14 * Math.max(0, 1 - Math.abs(j / (nx - 1) - shift) / .6))
  const toward = (kn: number[], deg: number) => ({ east: kn.map(k => k * Math.sin(deg * Math.PI / 180)), north: kn.map(k => k * Math.cos(deg * Math.PI / 180)) })
  const f0 = toward(speed(.2), 120), f1 = toward(speed(.8), 120)
  const types = b.aircraftTypes.map(t => t.id === 'h145' ? { ...t, limits: { ...t.limits, icingCapable: false, maxIcingRisk: .3, maxCrosswindKnots: 35 } } : t)
  return {
    ...b, id: 'baltic-environment', name: 'Baltic emergency with environmental constraints', aircraftTypes: types,
    description: 'The Baltic maritime emergency with a synthetic moving wind field, an icing region, a temporary restricted polygon with detour routing and wind-driven performance degradation. ' + FICTIONAL,
    environment: {
      ...b.environment, base: { ...b.environment.base, windKnots: 12 }, keyframes: [], exclusions: [{ id: 'poly', name: 'Fictional temporary restricted area', lat: 59.7, lon: 22.4, radiusKm: 0, reason: 'airspace', fromMinute: 0, toMinute: 360,
        polygon: [{ lat: 59.55, lon: 22.0 }, { lat: 59.55, lon: 22.9 }, { lat: 59.95, lon: 22.9 }, { lat: 59.95, lon: 22.0 }] }],
      zones: [...(b.environment.zones ?? []), { id: 'ice', name: 'Icing region (illustrative)', lat: 59.9, lon: 20.2, radiusKm: 45, fromMinute: 120, toMinute: 600, patch: { icingRisk: .8, temperatureC: -1, ceilingFt: 1500 } }],
      fields: [{ id: 'gale', name: 'Synthetic gale front', source: { kind: 'synthetic', provider: 'RescueSim', dataset: 'balticEnvironment()', units: 'knots (components toward east and north)', processing: 'Analytic Gaussian-like front moving east, bilinear on a 5 x 4 grid', licence: 'Part of RescueSim (PolyForm Noncommercial 1.0.0)', note: 'Not measured, forecast or reanalysis data.' },
        bounds: { south, north, west, east }, nx, ny, frames: [{ minute: 0, values: { windEastKn: f0.east, windNorthKn: f0.north } }, { minute: 480, values: { windEastKn: f1.east, windNorthKn: f1.north } }] }],
      routing: { detours: true, marginKm: 5 }, enRouteLimits: true, degradation: true,
    },
    assumptions: [...b.assumptions.filter(a => !a.startsWith('Straight-line') && !a.startsWith('Fog')), 'Wind is a synthetic field; the icing region, the restricted polygon and all limits are assumed.',
      'Routes go around the restricted polygon with a 5 km margin; they are planning aids, not approved navigation.', 'The H145 type is set not to fly in icing risk above 0.3 and not above 35 kt crosswind; the others may fly in icing.'],
  }
}

export const REGIONAL_SCENARIOS = { baltic, wilderness, finland, 'baltic-environment': balticEnvironment, 'cascadia-expanded': cascadia, 'cascadia-flooded': cascadiaFlooded } as const
export type RegionalId = keyof typeof REGIONAL_SCENARIOS
export const REGIONAL_TITLES: Record<RegionalId, string> = {
  baltic: 'Baltic Sea maritime emergency', 'baltic-environment': 'Baltic emergency with environmental constraints', wilderness: 'Nordic wilderness rescue', finland: 'Finnish regional rescue network',
  'cascadia-expanded': 'Expanded Cascadia disaster', 'cascadia-flooded': 'Expanded Cascadia, coastal facilities flooded',
}

// ----- scenario transformations used by comparisons -----
export const withoutAircraft = (s: RegionalScenario, id: string): RegionalScenario => ({ ...s, fleet: s.fleet.filter(a => a.id !== id), name: s.name + ' (without ' + id + ')' })
export const withDemandScale = (s: RegionalScenario, factor: number): RegionalScenario =>
  s.demand ? { ...s, demand: { ...s.demand, perDay: s.demand.perDay * factor }, name: s.name + ' (demand ×' + factor + ')' } : s
