# Changelog

## 1.0.0: Flagship scenarios and case studies (release candidate, not deployed)

- Scenario gallery (`?mode=gallery`): index of the flagship cases with links that open each workspace on its scenario and download its file. `?mode=multimodal&scenario=cascadia` loads the Cascadia case.
- Four technical case studies in `docs/case-studies` (A Baltic mass maritime rescue, B Cascadia tsunami multimodal with resilience, C1 to C5 flooded variants, D missing vessel). Every number is produced by `scripts/casestudies.ts` (40 replications per variant, paired seeds, normal-approximation intervals, censoring disclosed) and stored in `results.json`.
- `cascadiaMultimodal` accepts options (time model, trapped share, closure threshold) for the C variants.
- Thesis check rerun: the script as printed reproduces the digitized figures (mean absolute error 0.09 to 0.76 min); see VERIFICATION.
- README updated for the release candidate. The deployed pre-release is unchanged and nothing was merged or published.

## 0.10.0: Dynamic hazards and resilience

- Time-indexed hazard (`src/model/hazard/dynamic.ts`): the bundled Cascadia layer gives one maximum depth per cell. The timeline is **derived and assumed**: arrival = distance to the nearest coastline vertex divided by an inland front speed (15 km/h, blended with the layer's survey arrival points where present), then rise 8 min, hold 40 min, recede 90 min to 10% residual standing water. Depths above 60 ft are capped (the grid has isolated values up to 1078 ft). These parameters are editable data in the scenario, not findings.
- Hazard-driven demand: exposed population is aggregated into blocks; per replication the trapped persons are Poisson (1% of exposed), split into groups of at most 12, and call for help an exponential delay (mean 45 min) after the local arrival. Streams are keyed by seed and block, so results are reproducible and independent of event order.
- Outages as events: `Outage` (node, link or asset, from, to, cause) is applied by `withOutages` as closures and maintenance windows. Flooding outages are derived by sampling each road link and node for 0.3 m of water. A sortie is also blocked when its base node is closed at departure.
- Resilience measures (`resilience.ts`): backlog of people who have appeared and are not delivered, peak backlog and its time, backlog person-hours, delivered share, hours to 50% and 90% delivered, time the backlog falls to 10% of its peak, hourly throughput.
- Scenario `cascadia-multimodal` (Grays Harbor area; fictional deployment: 5 helicopters, 8 ambulances, 8 buses, 2 hospitals, 2 shelters), built from the bundled layer and Natural Earth land.
- Multimodal workspace: scenario choice, water depth overlay following the playback clock, flooding-closure switch, Resilience tab comparing variants (as modelled, no flooding closures, no helicopters, half ground fleet, nearest hospital out 24 h) on the same replication indices.
- 12 new tests and a browser test. Planning and operations workspaces are unchanged.
- Deferred: hydrodynamic or tsunami propagation modelling (the timeline is a stylised front), evacuation of people on foot, multi-hazard chains, aftershocks, road damage from shaking, real traffic.

## 0.9.0: Multimodal rescue

- New workspace "Multimodal" and pure model `src/model/multimodal`: generalized assets (helicopter, vessel, ground; capacity, stretchers, speed, load times, bases, sea-state limits), nodes (bases, ports, pads, hospitals, shelters) with modes, reception, transfer, intake limits and closures, road links with closures, scheduled and Poisson incidents.
- Maritime routing (`sea.ts`): lazy visibility graph over inflated coastline polygons, shortest path, harbour snapping to the nearest water point. Natural Earth 10 m coastline bundled for the Baltic and Cascadia (public domain).
- Dispatch with chains: direct delivery, or pickup by one asset, transfer at a node and onward by a second asset timed to arrive just in time; persons that exceed the second asset's capacity wait at the transfer node and are moved by further onward trips. Policies: earliest completion, nearest pickup, direct only. Decisions list the best alternatives.
- Conservation: delivered + in transit + expired + never reached equals persons, per incident and in total. Helicopters keep fuel accounting (burned equals added, landing fuel above the reserve, endurance respected) and use the wind triangle and the aircraft envelope.
- Scenario `baltic-multimodal` (Gulf of Finland, 240-person ship casualty, five helicopters, six vessels, ten ground vehicles; all invented). Import and export with validation.
- 16 tests (routing around an island, chains, capacity, closures, intake limits, weather, fuel, determinism, schema) and a browser test.
- Deferred: more than two assets per trip, mid-sortie redirection, vessel fuel, medical suitability of receptions (stretcher cases to hospitals only), road congestion, partial boarding by stretcher class, ferries as road links, ice, tides, and the Cascadia multimodal scenarios (built in v0.10 and v1.0 on this model).

## 0.8.0: Mixed-fleet optimization

- Mixed fleets (`mixed.ts`): several aircraft types with availability limits and per-type cost, base capacity and site compatibility, a fleet-size limit and budget levels (bases plus aircraft). Allocation by expected coverage with per-type busy probabilities and type-specific travel times; greedy by gain and by gain per cost, keeping the better, with seeding that reserves money for the remaining bases. Compared with enumeration on small cases.
- Candidate suitability: imported sites are unsuitable until a person approves them; `approved: false` always excludes; `allowedTypes` limits the types a site accepts. The shipped mixed problem has two unapproved imported sites, one approved, and one light-type-only site.
- Environment-aware stage 1 screening (optional): out-and-back fuel range and, with the scenario weather at one moment, wind-triangle ground speed and envelope limits per type. Off by default, so single-type problems reproduce the earlier matrices exactly (tested).
- Robust stage 2 (`robust.ts`): stress scenarios (demand surge, one aircraft down, busiest base out for two days, uniform storm) on the same replication indices for every configuration; mean, CVaR 90% of unmet persons and of response time, worst stress, probability that unmet stays under 5%, share within 30/60/90 minutes, utilization. Stresses are illustrative assumptions.
- Planning workspace: mixed-fleet editor, budget levels, approval boxes, screening options, Budget tab (best configuration per level against the current network), Robust tab (stress choice, ranking by tail measure, per-stress table, cost against tail chart), per-type fleet in the selected view, CSV columns, and "Open in Operations workspace".
- Planning documents move to schema 6 (additive). Schema 5 files load unchanged.
- 19 new tests and a browser test on desktop, tablet and phone. A defect found by the enumeration comparison: seeding could spend the budget on an early expensive aircraft and leave a later base without one; fixed.
- Deferred: crew and hoist compatibility rules beyond type and site lists, per-site pad sizes, optimizing the mix with the simulator in the loop (stage 2 evaluates generated configurations only), formal budget optimality proofs.

## 0.7.0: Environmental conditions and flight feasibility

- Environment model: gridded, time-indexed fields (`GridField`: bilinear in space, linear in time, wind and current as vector components), terrain grid, precipitation and an icing-risk index, with a data kind (measured, forecast, reanalysis, synthetic) on every field; the import check rejects fields without one, with wrong lengths or out of order frames. Zones stay the user's last word over fields.
- Wind-aware performance (`performance.ts`): closed-form wind triangle (ground speed, heading correction, head and crosswind, infeasible when the crosswind reaches airspeed), checked against a vector solution. Outbound and return legs differ. Optional degradation (precipitation, cold, strong wind), kept apart from hard limits and off by default.
- Aircraft envelope extensions (hard limits, optional): crosswind, minimum and maximum temperature, hoist wind, elevation, icing risk, transit sea state. The icing limit generalises `icingCapable` without changing earlier behaviour.
- Detour routing (`routing.ts`): visibility graph over inflated circles and polygons, temporary exclusions, margin, weather zones barred to a profile treated as obstacles when envelope checks along the route are on. Computed routes are separate steps (via points), so fuel, time and playback follow them. Infeasible missions report `terrain`, `weather` or fuel reasons.
- Planning now costs each leg with the conditions and closures at the time it will be flown, not at the decision time. Results for constant environments are unchanged; for time-varying ones (including the Baltic scenario) the plan matches what execution then meets. Execution re-times planned sub-legs without re-routing them.
- Map layers: wind vectors, currents, temperature, visibility, precipitation, icing risk, operating restrictions by aircraft type, exclusion polygons; the time control drives them. Environment editor: bundled dataset loader with provenance, route-around, along-route limits and degradation switches.
- Bundled real data: NOAA GFS subsets for the Baltic and Cascadia (`public/data/env`, `scripts/data/fetch-gfs.py`, `docs/ENVIRONMENT_DATA.md`). The licence statement is not verified.
- New scenario `baltic-environment` (synthetic gale, icing region, restricted polygon, detours).
- 21 new tests (analytic wind triangle, interpolation, routing geometry, envelopes, documents, bundled data) and a browser test.
- Deferred: real FMI, ERA5 and Copernicus Marine data (credentials or network), terrain data, currents data, detours around gridded (non-zone) restrictions, wind-aware search sorties in the SAR module (they keep their own wind handling).

## 0.6.1: Stabilization and verification

- Fixed: refuelling at the first stop of a multi-stop route was timed from the burn of that leg alone, so an aircraft that left its base part-fuelled was refuelled too quickly (underestimated by up to the missing fuel divided by the refuelling rate, about 5 min in the regression case).
- Fixed: the routing-graph cache was keyed by the wind at one node, so with spatially varying weather (zones, gradients) a plan could reuse leg costs from a different field; arrival time and the choice of refuelling path could be wrong. The key now follows the conditions at every refuel node and a 10-minute bucket in time. Environment providers expose `constant`.
- Persistent browser tests (`e2e/`, `npm run test:e2e`; Playwright against the production build under the Pages subpath) on desktop, tablet and phone viewports: every workspace, themes, accessibility scan (axe, including colour contrast), scenario edit, export and import, bad import, coverage, disaster, search, operations playback, planning stages 1 and 2, progress and cancel, comparison matrix and pinning.
- Fixed from those tests: the guided-case card covered setup tabs and lower controls on tablets and phones (now docked at the bottom of the map, above the sheet on phones); a new result left the setup sheet stacked under the results sheet on phones; selected tabs in the dark theme had white text on light blue (contrast 2.8, now the accent ink colour).
- Wording: the product is described as an experimental rescue simulation and decision-support research application; panel disclaimers are shorter and no longer call it educational.
- 2 new unit tests.

## 0.6.0: Base placement and fleet optimization

- Planning workspace (`src/model/planning`, `src/plan`): existing, candidate and excluded bases (editable, add on the map), a demand surface derived from the scenario demand model, and a problem file that can be exported and imported.
- Static objectives: p-median, p-center and maximal covering at 30, 60 and 90 minutes, from preparation time plus great-circle distance with a detour factor at cruise speed.
- Solvers: exact enumeration (depth-first with incremental nearest-base arrays, with forced bases and a work budget), greedy construction, best-improvement swap search and seeded multi-start. Heuristic results are labelled as having no optimality proof.
- Fleet allocation by expected coverage (greedy MEXCLP rule with a busy probability), checked against enumeration in tests.
- Two-stage workflow: stage 1 generates layouts per objective and base count with fleet sizes and deduplicates configurations; a shortlist (empirical Pareto layers, farthest-point thinning, plus the current network) is simulated in stage 2 with the finite-fleet regional engine on identical incident streams (common random numbers).
- Empirical Pareto sets with selectable axes and clickable points; selected-configuration details; CSV and JSON export; export of any configuration as a regional scenario.
- Workload estimates with refusal limits, progress and cancel; stage 1 runs in a Web Worker and stage 2 in the existing worker pool.
- Guided case study: national network design, seven steps.
- 25 new tests and `bench/planning.test.ts`.


## 0.5.0: Continuous regional operations

- Regional operations workspace (`src/ops`): 24 hour, 7 day, 30 day or custom horizons; demand model editor (rate, hour, weekday and month profiles, categories, surges); fleet, policy and weather editors reused from the mission workspace.
- Dashboard: playback of one recorded replication (fleet state, waiting incidents, coverage, arrivals by hour, response histogram, priority table) and replicated statistics with intervals and censoring disclosure.
- Scenario comparison: variants (normal fleet, loss of an aircraft, doubled demand, both) crossed with dispatch policies, run on the same replication indices; paired difference in unmet demand with a bootstrap interval.
- Aircraft loss from a given minute, demand surges, reserve aircraft and workload estimates (`src/model/regional/operations.ts`).
- Guided case study: the Finnish network under stress.
- Replications run in a Web Worker pool with progress and cancel; comparisons that would exceed about 20 minutes of estimated compute are refused.


## 0.4.0: Probabilistic search and rescue

- Search and rescue workspace (`src/model/sar`, `src/sar`): unknown target, last known position, Gaussian, elliptical or uniform prior, probability grid in a local equal-spacing projection with an explicit outside-the-region bucket.
- Hidden truth and planner information are separated: planners receive a `Belief` only; the true target is private to the run loop and revealed in the UI only on request after a run.
- Target motion: stationary, random walk, constant velocity, wind leeway, current, combined. The planner can be given a different (wrong) motion model.
- Probability propagation for moving targets: whole-cell drift shifts and Gaussian diffusion with exact mass conservation.
- Detection model: lateral range curve with effective sweep width, visibility, daylight, altitude, sea-state factors; one seeded draw per flown piece; Bayesian update after unsuccessful search.
- Patterns: parallel track, creeping line, expanding square, sector, user waypoints. Fuel-accounted sorties with reserve, return, refuel and re-launch.
- Four multi-aircraft allocation strategies: equal partition, highest probability first, probability-weighted sectors, greedy expected benefit. Strategy comparison over replications with common random numbers.
- Three scenarios (lost hiker, drifting liferaft, missing vessel case study) and a guided case study.
- 35 new tests, including a calibration test: with a fixed plan the planner's predicted success equals the observed detection rate.


## 0.3.0: Regional rescue and aircraft mission modelling

The earlier 0.3.0 pre-release (hazard layers, Cascadia case) is folded into this release. Its entries follow below.

- Regional mission engine (`src/model/regional`): fuel in kilograms through every leg, wind-triangle ground speed, refuel-stop routing, twelve mission phases, multi-person and multi-pickup sorties, partial evacuation, alternate-base refuelling, repositioning, rejection with stated reasons, abort and diversion.
- Aircraft library: H145, AW139, AW189, H225, S-92, AW101, NH90 with per-field provenance (`public` approximate, `assumed` invented). Editable in the app.
- Crews separate from aircraft, pads with FIFO queues, facility intake limits and closures, stochastic outages, service-time variation.
- Environment: wind, visibility, ceiling, temperature, sea state, daylight from solar elevation, simplified icing, weather zones, exclusion zones.
- Dispatch policies: random, nearest, earliest arrival, earliest completion, priority-weighted, capability-aware, coverage-preserving; reserves; mutual assistance.
- Statistics: Kaplan-Meier with censoring, cluster-bootstrap intervals, service levels, common random numbers across policies.
- Four new scenarios (Baltic, Nordic wilderness, Finnish regional network, expanded Cascadia plus a flooded variant). Geography is real, operations are fictional.
- Four coverage layers: nominal, currently available, fuel-feasible, simulated.
- UI: mode navigation, Regional missions workspace (scenario gallery, guided Baltic demonstration, fleet/incident/weather/aircraft editors, playback, timeline, rejection explanations, policy comparison, import/export).
- The classic Coverage and Cascadia Operation workspaces are unchanged and reachable from the same navigation.

## 0.3.0 (hazard pre-release, earlier)

- Hazard layers: bundled Cascadia M9.0 (L1) tsunami extract with 2020 census population, and import of GeoJSON polygons and ASCII grids.
- Seeded synthetic rescue demand with configurable, illustrative assumptions.
- Guided Cascadia case study (`?case=cascadia`).
- Reach compared with finite-fleet service per demand cluster; comparison of fleet sizes, bases and dispatch policies.
- Timed demand release and facility opening and closing in the engine.
- Playback records are bounded; JSON export is serialized in a worker.
- Documented numerical benchmark against thesis Figure 3.2.
- Fixed: the corrected thesis baseline did not always take the fastest route; its results change. Fixed route-cache key collisions, the reason recorded for waits on a full local ward, thesis-baseline export metadata, some labels and the large-run memory estimate.
- Scenario schema 2 is unchanged apart from optional fields.

## 0.2.1 (pre-release)

- Adopted the PolyForm Noncommercial License 1.0.0. The project is source-available, not open-source.
- Added the licence text, the copyright notice, package metadata and a licence line in the in-app help.
- Added this changelog and the verification records.
- Version string updated to 0.2.1. No changes to the simulation model, scenario schema or results.

## 0.2.0 (pre-release)

- Map-first interface with light, dark and system themes; desktop, tablet and phone layouts.
- Multi-stage rescue and medical evacuation with capacities, queues, aircraft roles and priorities.
- Larger runs, parallel Web Workers, progress, cancel and workload warnings.
- New scenarios, a seeded synthetic generator, more statistics, charts, playback and export.
- Published without a licence.

## 0.1.0 (pre-release)

- First public preview. Published without a licence.
