# Methodology (engine 0.3.0, schema 2)

RescueSim is an experimental research model. Aircraft performance, facilities, capacities, durations and medical probabilities are illustrative or historical model inputs. Nothing here is a validated operational, flight or clinical estimate.

## Thesis and scenario provenance

Petri Suurnäkki, *Principles, Concepts and Paradigms to Control Uncertainty, Integrity, and Adaptability in Command and Control Systems*, University of Helsinki, 27 May 2025, §3.1.1–3.1.2, Figures 3.1–3.3 and Appendices A/B.

Cascadia uses the Appendix A study bounds and Appendix B coordinates for the Coast Guard station, National Guard base and Tacoma as historical model inputs. All multi-stage facilities, capacities, fleet roles and probabilities are fictional, including those placed at historical coordinates. Finland scenarios are entirely fictional. Generated sites are synthetic and may fall on land or water. The HH-60J profile keeps the thesis's 140 kt cruise, 300 NM range and 15 min turnaround.

## Three levels of model

| | Thesis script as printed | Corrected thesis baseline | RescueSim dispatch model |
|---|---|---|---|
| Where | Coverage method | Coverage method | Coverage (default) and Operation |
| Origin and target | Uniform, independent draws from all bases | Same | Modelled aircraft to a facility of the chosen type |
| Initial fuel | Full at refuel bases, else U(0.25, 1) | Same | Full |
| Outbound leg | Counted only when refuelling is triggered or the two legs exceed range | Always flown | Always flown |
| Refuel detour | Adds twice the distance between site and its nearest refuel base | Shortest route over one refuel base | One configured stop per section, reserve enforced |
| Reserve, hover fuel, capacity, finite fleet | None | None | Modelled |
| Horizon | None | None | Applied |

Since 0.3.0 the corrected baseline compares the direct route and every single refuel stop on both legs and takes the least total time, so its results differ from 0.2.x.

Both baselines apply the scenario's weather and delay ranges (defaults equal to the thesis's 0.8–1.2 and 0–10 min), the profile of the first base by identifier, and its refuel time as turnaround. They ignore dispatch policy. A route that cannot be flown counts as "no route"; the printed script has no such case unless there is no refuel base.

For five fixed random draws the TypeScript port of the script returns the same times as a Python transcription of the Appendix A function.

## Thesis benchmark

`npm run benchmark:thesis` compares both baselines with values read from the colour scale of thesis Figure 3.2 (200 samples per panel, a 51 × 43 grid at 1,000 m, 1,000 draws per point). Base sets that fit the panels, using the order of Appendix A: a = Coast Guard Air Station only; b = National Guard, Coast Guard and Tacoma; c = those and McChord; d = those, OHSU and Portland airport.

| Panel | Mean absolute difference, script as printed | Between two seeds of the port | Mean absolute difference, corrected baseline |
|---|---:|---:|---:|
| 3.2a | 0.09 min | 0.08 min | 36.1 min |
| 3.2b | 0.62 min | 0.55 min | 26.0 min |
| 3.2c | 0.49 min | 0.44 min | 26.2 min |
| 3.2d | 0.76 min | 0.71 min | 27.3 min |

The printed script is **numerically consistent with the digitized figures within Monte Carlo noise**. This is not a bit-level reproduction: random generator and interpolation differ, the figure values carry reading error, and the base sets were identified from the fit and the figure, not from a recorded configuration. The large difference of the corrected baseline suggests that the published figures reflect the printed script, which usually omits the outbound leg. It is not evidence that either method describes real rescue times.

## Hazard layers

Every source becomes one regular WGS84 grid with a non-negative intensity per cell; 0 means unaffected. GeoJSON polygons are rasterized by cell centre (even-odd rule, so holes stay empty; overlaps keep the larger value; at most 500 cells on the longer side). ASCII grids are used as given. Population is optional. Cell areas are spherical. The bundled layer and its processing are described in [Data provenance](docs/DATA.md). Intensity is used only to weight demand: it does not affect flight, landing or facilities.

## Synthetic rescue demand

All parameters are configurable and **none is empirical**.

| Assumption | Default |
|---|---|
| Intensity class limits | 3, 6, 15 (feet for the bundled layer) |
| Share of residents needing helicopter rescue, per class | 0.5, 1, 2, 3 % |
| Probability of needing medical care, per class | 0.05, 0.1, 0.2, 0.3 |
| Weighting | residents (or affected area with a stated total of 500) |
| Demand clusters | 30 |
| Appearance | nearest published first-wave arrival plus 0 min access delay |

Each affected cell is weighted by residents (or area) times the share of its class. With population weighting the total is the rounded sum of weights. Cluster centres are seeded weighted draws kept apart where possible; then each person is drawn from the cell weights and assigned to the nearest centre. A cluster's medical probability is the mean of its people's class probabilities, and the engine then draws each person's requirement as below. The scenario seed and layer fix the result. Generated clusters are ordinary rescue origins: they are saved, exported and editable.

## Timed demand and availability

A rescue origin may appear at a given minute, and a facility may open or close at given minutes. Before its release an origin cannot be assigned; a closed facility accepts no new assignments, while flights already assigned to it complete and people already there stay. Dispatch is reconsidered at each change. Service times of an origin are measured from its release. Facility opening and closing can be set in scenario JSON; the interface has no editor for them, and no bundled scenario uses them.

## Reach and service

*Reach* is hypothetical, per origin: independent single missions with every aircraft free. *Service* is what the finite fleet delivered in the operation trials: the share of that origin's people safe within the threshold of their release. Reach is a probability for one mission, service a share of people; the difference shows the effect of competition and capacity, not a measured gap.

## Fleet, base and policy comparison

Each variant scales every aircraft group (at least one stays in a non-empty group), or adds an inactive base, or removes an active one. Demand, facilities and seeds are the same. Weather and delay draws are keyed to aircraft and sortie number, so variants are not perfectly matched, and differences of a few percentage points can be noise.

## Facilities

One geographic facility can hold several capabilities.

| Capability | Meaning |
|---|---|
| Rescue origin | People are awaiting pickup. It cannot be a receiving site. |
| Operating base | Aircraft groups, each with profile, count and role. |
| Refuel point | Fuel and turnaround. Bases can offer it too. |
| Safe reception | Rescued people are brought here, triaged and held until onward movement. |
| Shelter | Terminal accommodation. |
| Lower-level care, higher-level care | Beds with a treatment duration. |

An evacuation destination without an explicit capability list is a safe reception site, which is the v0.1 meaning. Optional per-facility settings are availability, capacity per capability, landing (or hover) places, loading and unloading time, triage places and time, care durations and a priority multiplier. Absent capacities and places are unlimited.

## Care requirements

Each person receives one mutually exclusive requirement per trial:

- none, with probability `1 − m`
- higher-level care, with probability `m · h`
- lower-level care without escalation, with probability `m · (1 − h) · (1 − e)`
- lower-level care that escalates, with probability `m · (1 − h) · e`

`m` is P(medical care), `h` is P(higher level | medical) and `e` is P(secondary transfer | lower level). Rescue origins can override each. Three uniforms are drawn per person from a stream keyed by simulation seed, trial and origin, so the outcome does not depend on dispatch policy, and changing one probability leaves the other draws in place. There is no deterioration, mortality or survival model: the requirement never changes, and escalation only becomes *known* when the lower-level care period ends.

All default probabilities are zero in single-stage scenarios. The multi-stage demonstrations use m = 0.25, h = 0.3 and e = 0.2 as illustrative assumptions.

## Pathways

1. Primary flight from origin to safe reception.
2. Triage (skipped when the scenario has no medical demand or the triage time is zero).
3. Non-medical people: sheltered in place if the facility has a free shelter place. Otherwise, depending on *onward movement to shelter*: none (reception is the endpoint), a simulated helicopter transfer, or an abstract delay.
4. Medical cases: admitted in place if the facility offers the level and has a free bed, otherwise transferred.
5. Lower-level care ends after its duration. The person is discharged, or, if escalating, moves to higher-level care while still holding the lower-level bed.
6. Higher-level care holds the bed for its duration, then frees it.

When care needs are known before dispatch and direct evacuation is allowed, medical cases board separately and fly to a facility of the required level, provided the profile may carry medical patients and a feasible destination has a free bed. Otherwise they go to reception (staged pathway). Lower-level cases that will escalate are indistinguishable from other lower-level cases until their care period ends.

**Transport modes.** Helicopter transfers use the same fuel, reserve, capacity and turnaround rules as primary rescue; ground loading burns no fuel. **Abstract transport is not simulated flight**: unlimited unnamed vehicles take a fixed delay to the nearest facility with a free place.

## Completion

States are mutually exclusive and always sum to the population. Cumulative counts (rescued, received safe, reached lower or higher care, sheltered, complete) are counts of transitions and can overlap.

A person's pathway is complete when:

- non-medical: sheltered, or received at reception when onward movement is "none"
- higher-level case, or escalating case: admitted to higher-level care
- lower-level case: the lower-level care period has ended without escalation

An operation is complete when every pathway is complete by the horizon. "Everyone safe" is reported separately. A person awaiting transfer is safe but not complete. Incomplete runs have no completion time. Without medical demand or shelter movement, completion equals v0.1 delivery completion.

*Time to required medical care* is admission to the required level; for a non-escalating lower-level case it is recorded as of the end of the care period, when that requirement is confirmed.

## Route and resources

Positions are WGS84. Distances are great circles with radius 6,371.0088 km; 1 NM = 1.852 km. Aircraft start full. Flight burns leg distance divided by tank range; primary pickup burns a hover allowance equal to cruise burn over the loading time. Wind changes cruise time only. Fuel stays at or above reserve. Each sortie is prepare, fly (at most one refuel stop), load, fly (at most one stop), unload, fly to the nearest fuel point and refuel, so every sortie starts from a fuel point with a full tank. Aircraft do not return to base between sorties.

Coverage and dispatch choose routes by predicted pickup arrival, then delivery, then aircraft-ready time, using expected delay and the expected reciprocal speed factor.

**Reservations.** Seats and destination places are reserved at assignment, so an aircraft never arrives at a full facility. **Landing places** limit simultaneous pickup, unloading and refuelling; an aircraft finding none free waits without burning fuel (a simplification), first come first served. An aircraft holds at most one place, for a fixed duration, so landing places cannot deadlock. **Triage places** serve people in arrival order.

**Termination.** Every assignment advances at least one person and each person passes through a bounded number of stages. A run ends when all pathways are complete, at the horizon, or when nothing further is feasible (for example reception full of patients with nowhere to go). In the last case the remaining demand is reported as blocked. The termination label says why the simulation stopped, not whether it succeeded: a run whose pathways are all complete while an aircraft is still returning at the horizon is labelled *horizon* and still counts as completed.

Person states and closing occupancy are taken at the horizon and include care periods that end after the operation does; playback ends when the operation does.

## Dispatch and priority

Aircraft roles: *primary rescue* flies primary missions only; *medical evacuation* flies medical transfers, plus direct medical evacuation from origins; *general purpose* flies everything including shelter transfers. Medical missions also require a profile marked as able to carry medical patients. This is a modelling switch, not a certification.

Each open task scores: type weight (primary 3, medical transfer 2, plus 1 for higher-level need, shelter 1 by default) × facility multiplier + weight per hour × hours waited. Among feasible aircraft–task pairs, only those with the highest score are considered; then *earliest arrival* picks the smallest predicted pickup arrival (stable aircraft then task order), and *feasible random* picks uniformly. Assignment repeats greedily. It is not a fleet optimiser, and the horizon is not used as lookahead. The destination is the best route among facilities of the type with a free place; load is limited by seats, waiting people and free places.

**Unassigned and delayed tasks** are classified at every event: eligible aircraft busy, no fuel-feasible route, no eligible aircraft, no facility offers the destination, destination at capacity, or triage queue. "Person-hours" weight each by the people affected and the duration.

## Randomness and reproducibility

The scenario seed drives generation; the simulation seed drives everything else. Streams are keyed by trial and purpose: dispatch draws, one draw of speed and delay per aircraft and sortie number, and care needs per origin. The same engine version, scenario and seed give identical results. Work is split into fixed chunks merged in index order, so the number of Web Workers does not change results.

Policy comparison uses matched patients and matched settings. Weather and delay are keyed to aircraft and sortie number, so policies that assign work differently can meet different delays.

With no medical demand and no new fields, engines 0.2.x and 0.3.0 reproduce the recorded 0.1.0 coverage and operation outputs exactly (see `src/model/compat.test.ts`). When a schema 1 file is imported, a refuel flag on an evacuation destination or rescue origin is cleared, because v0.1 ignored it.

## Reading the results

**Coverage** is hypothetical: one independent mission per cell center with no competing demand, capacity or queues. Reception coverage uses aircraft with a primary-rescue or general role. Care coverage is a direct flight from the cell to the care level, using any aircraft whose profile may carry medical patients. Probability divides deliveries by all trials, including unroutable and horizon failures. "Within threshold" does the same for deliveries no later than the threshold (and the horizon). Times are conditional on delivery. Pooled summaries weight cells equally.

**Operation** quantiles interpolate linearly at index `(n − 1) × p`. Completion times use successful trials. The completion probability carries a 95 % Wilson interval and the mean completion time a normal-approximation interval; both describe Monte Carlo sampling error only, not model uncertainty. Charts show the mean of trials on a 61-point time grid with a P10–P90 band. Per-person time distributions pool all trials into 240 bins over the horizon, include only people who reached the stage, and are accurate to the bin width. Aircraft utilization is busy time (including holding) divided by run length, grouped by role. Facility peaks and queues are means of per-run values. Playback replays recorded events of the first trial and does not alter results. Playback records are bounded: after the first 5,000 entries of a stream, one is kept per 1/5,000 of the horizon (times are shared by all streams, and the interface says counters are sampled); at most 60,000 flight and service segments and 20,000 abstract movements are recorded, after which aircraft are not animated. Results and statistics are unaffected.

## Limitations

No terrain, airspace, forecast, crew duty limits, night or icing constraints, hoist or deck suitability, ground transport network, mortality or deterioration, or hazard propagation. Hazard layers are static; demand appears once. Mixed care levels are not loaded together when needs are known before dispatch. Dispatch is greedy. Spherical distances and equal latitude/longitude cells are used; large study areas weight high latitudes more per unit area. Large populations make playback and JSON export memory-hungry, and the run-time and memory estimate is rough. The thesis comparison is limited to digitized figure values.

## Regional missions (v0.3.0)

Implemented in `src/model/regional`. These are fictional exercises on real geography; none of the operational figures are real.

**Geometry.** Haversine distances on a sphere (R = 6371.0088 km), straight great-circle legs, local azimuthal-equidistant projections for cell areas and circle tests, longitude wrapping.

**Fuel.** Fuel mass is carried in kilograms. Each step burns `rate x time` with the rate chosen by phase (cruise, search, hover, ground). A sortie is feasible only if fuel never falls below the reserve, including return or onward refuelling. Routes may add refuel stops; a refuel-site graph is cached per aircraft type, coarse wind and set of closed sites.

**Wind.** Ground speed from the wind triangle. A leg is rejected if the wind cannot be crabbed against.

**Phases.** standby, prep, outbound, approach, landing or hoist pickup, evacuation, unloading, return, refuelling, turnaround, plus queue, abort and diversion states. People are conserved across the buckets waiting, reserved, onboard, delivered, diverted, lost and unserved; the engine reports a conservation error that tests require to be zero.

**Events.** A discrete-event queue orders by time, then fixed event rank, then creation order, so equal-time ties are deterministic.

**Dispatch.** Policies see only incidents that have already appeared. The `random` policy draws from the policy seed stream. Permanent rejection happens only for capability, fuel range, terrain or endurance; weather, closures and unavailability make an incident wait.

**Crews and facilities.** A crew follows its aircraft and has shifts with an extension. Pads serve FIFO. Intake limits cap persons per facility. Outages are exponential windows from the simulation seed.

**Statistics.** Response times are censored at the horizon; quantiles are Kaplan-Meier, intervals a cluster bootstrap over replications. Replications use independent scenario, simulation and policy seed streams derived from the replication index, so policies compare on identical incident realizations.

**Aircraft provenance.** `public` means an approximate figure from public sources that was recalled and not re-verified during development; `assumed` means invented for the simulator. Fuel burn, hoist and servicing times and availability are always assumed.

**Coverage layers.** Nominal (all aircraft at base), available (idle and serviceable now), fuel-feasible (adds fuel, weather, closures, exclusions), simulated (what the recorded run achieved).

## Probabilistic search and rescue (v0.4.0)

Implemented in `src/model/sar`. Fictional exercises on real geography.

**Information boundary.** The simulator holds a hidden target position (`World`). Planning code receives only a `Belief`: the probability grid, the planner's own motion model and the environment. A test checks that two different hidden targets give identical sortie logs until a detection.

**Probability grid.** A square grid in a local azimuthal-equidistant projection centred on the last known position. Cells are treated as equal-area; the distortion is below 0.1% at 200 km. Gaussian, elliptical (principal axis by bearing) and uniform-disc priors are integrated per cell with 4 by 4 sub-samples. Mass beyond the grid is stored in an `outside` bucket and never returns. The sum of inside and outside mass, plus the mass removed by unsuccessful searches, is one; the engine reports the error.

**Motion.** Drift velocity is a leeway term (fraction of wind speed, optional angle), a current term and a constant velocity, plus diffusion with variance 2 D t per axis. The belief is moved by whole-cell shifts and Gaussian blurs; fractional movement and variance accumulate until they are large enough to apply, which avoids the numerical diffusion of repeated sub-cell interpolation. The position error is at most half a cell.

**Detection.** A pass at lateral distance d detects with p(d) = p0 exp(-d^2 / 2 s^2), s = W / (p0 sqrt(2 pi)), so the area under the curve is the effective sweep width W. Each straight piece of search flying is a strip without end caps with one detection chance; pieces are cut at time-step boundaries. W is scaled by visibility, daylight, altitude and sea state. All of these values and factors are assumptions of this simulator, not published search-theory values.

**Bayes update.** After each time step the grid is propagated to mid-step, multiplied by (1 - pod) per cell, and propagated on. pod for a cell averages the detection curve over sub-points of the cell and combines pieces as independent chances. Cumulative probability of success is the removed mass. Target detections are sampled from per-piece seeded draws against the hidden position at mid-step.

**Allocation.** All strategies work on a region of interest of about two standard deviations each way along the principal axes of the remaining belief, discounted by effort already planned for airborne aircraft. Equal partition uses equal-width strips; probability-weighted sectors cut strips holding equal probability; highest probability first tiles the region and sends the nearest aircraft to the densest tiles; greedy expected benefit picks, aircraft by aircraft, the area with the best expected detection per minute of sortie, then discounts the probability it would remove. Partition strategies do not account for aircraft endurance. For one aircraft the partition strategies reduce to searching the whole region.

**Sorties.** Each sortie is planned once from the belief at its start with the wind at the base, flown at search speed on the pattern and cut where the remaining fuel would fall below reserve plus the fuel to fly home. The aircraft refuels and launches again, either re-planned from the updated belief or continuing the unfinished route.

**Monte Carlo.** Replication r fixes the hidden target draw, the diffusion path and the per-piece detection draws, so strategies are compared on shared random numbers. Rates use Wilson intervals; times use Kaplan-Meier with non-detections censored at the horizon; other means use a bootstrap over replications.

## Continuous operations (v0.5.0)

Uses the regional engine of v0.3.0 with a demand model instead of a fixed incident list.

**Arrivals.** An inhomogeneous Poisson process generated by thinning: mean incidents per day times hour-of-day, weekday and month factors (each profile is normalised to a mean of one), plus surges added as superposed processes. Incident position, category, group size and priority are drawn from per-incident random streams, so changing the fleet or the policy never changes the incident stream of a replication.

**Replications.** Replication r uses scenario, simulation and policy seeds derived from the base seeds and r. Variants that change only the fleet therefore see identical incidents. A demand scale changes the thinning acceptance, so incident streams are coupled only partially.

**Censoring.** A run ends at the horizon. Incidents unanswered at that time contribute censored response times (Kaplan-Meier), not omitted ones. Service-level shares exclude incidents that appeared too late to be judged; the number excluded is reported.

**Paired differences.** The comparison tab reports the mean over replications of the difference in unmet demand between a column and the first column, with a bootstrap interval over replications.

**Workload.** About 4.6 ms of single-thread time per generated incident was measured on the development machine; the interface multiplies that by replications and runs and divides by the worker count to warn or refuse. It is a rough guide.


## Base placement and fleet optimization (v0.6.0)

**Demand.** The scenario demand model (weighted Gaussian centres) is integrated over near-square cells of a chosen size; cells below a thousandth of the peak are dropped and the rest are renormalised to the daily rate. Each cell is a demand point with weight in incidents per day.

**Static travel time** from candidate j to point i is `prep + d_ij * detour / cruise` with great-circle distance d. Wind, weather, terrain, fuel stops and queueing are ignored at this stage.

**Objectives.** With `t_i` the nearest-open-base time, p-median minimises the demand-weighted mean of `t_i`; p-center minimises the largest `t_i` over points carrying at least 0.01% of demand (otherwise one empty cell dominates); maximal covering maximises the demand share with `t_i <= T` for T = 30, 60 or 90 minutes. Covering ties are broken by a negligible mean-time term. The number of bases is fixed per solve and swept over a range.

**Solvers.** Exact: depth-first enumeration of all sets of free bases with incremental nearest-time arrays; refused when the number of combinations times demand points exceeds a budget (3e8). Heuristic: greedy addition, best-improvement single swaps, and seeded multi-start (greedy plus random starts, each improved by swaps). A heuristic layout is a good layout, not a proven optimum; the application labels it so. Existing bases can be forced open.

**Fleet allocation.** With busy probability q, a point reached within T by k aircraft is covered with probability `1 - q^k`. Aircraft are added one at a time where the expected-coverage gain is largest, respecting per-base capacity and at least one aircraft per open base. This is a greedy rule on a MEXCLP-style objective with a single fixed q.

**Two stages.** Stage 1 scores configurations (layout plus fleet counts) statically. The shortlist keeps successive empirical Pareto layers on mean time, busy-adjusted coverage and cost, thinned by farthest-point selection within the last layer that fits, and the application adds the current layout. Stage 2 replaces bases, fleet and crews in the simulation scenario (one round-the-clock crew per aircraft) and runs the regional engine. Every configuration uses the same scenario seeds, so incident streams are identical (common random numbers). Incident streams are identical; per-aircraft service-time jitter is seeded by aircraft id and so differs between configurations. The current-layout baseline is simulated with the problem's single aircraft type and round-the-clock crews, not the scenario's original mixed fleet.

**Pareto sets** are the non-dominated configurations among those evaluated on the chosen axes. They are not claimed to be the global front.

**Costs** are assumed units. Nothing here assesses whether a site is usable.

## Environment and flight feasibility (v0.7.0)

**Fields.** Conditions at a point and time are built in order: uniform base, keyframes, linear gradients, gridded fields, then user zones. A `GridField` is a regular latitude-longitude grid with one or more time frames. Space is interpolated bilinearly, time linearly between frames, with the first and last frames held outside the range. Wind and current are stored as east and north components, so two opposing winds average to calm rather than to an arbitrary direction. A field does not apply outside its bounds. Each field states whether it is measured, forecast, reanalysis or synthetic (see docs/ENVIRONMENT_DATA.md).

**Wind triangle.** For true airspeed V, ground track θ and wind of speed w from direction φ, the crosswind is c = w sin(φ − θ) (positive from the right) and the headwind h = w cos(φ − θ). The wind correction angle is asin(c / V) toward the wind; the ground speed is V cos(WCA) − h. If |c| ≥ V the track cannot be held and the leg is infeasible. A leg is costed at the wind at its midpoint at the time it is flown, so out and return legs differ. Fuel is the flight time at the cruise burn, optionally scaled by the degradation factor. These are simplified models, not certified performance.

**Hard limits and degradation.** Hard limits (wind, visibility, ceiling, temperature range, crosswind, hoist wind, elevation, icing risk, transit sea state, night hoist, hoist sea state) refuse a sortie. Degradation (speed down 1.5% per mm/h of precipitation to a 15% cap; fuel flow up 0.3% per degree below zero to 10%, and up to 8% when the wind exceeds 70% of the limit) only costs time and fuel and is off unless enabled. All values are assumed.

**Where limits apply.** Always at the base and the pickup. With "check along the route" also at samples every 25 km on each leg, and weather zones that bar an aircraft become obstacles for that aircraft's route.

**Routing.** Exclusions are circles or simple polygons, optionally temporary. With route-around enabled, the shortest path in a local azimuthal equidistant projection through the visibility graph of the margin-inflated obstacles (circles as circumscribed 16-gons, polygon vertices moved along the mitre of their edge normals) is flown as straight sub-legs. An end point inside an obstacle, or no path, makes the mission infeasible with a stated reason. Routes are planning aids, not navigation products. Gridded restrictions (as opposed to zones) cause refusal, not detours.

**Planning time.** A sortie is planned at the decision time but each leg uses conditions and site closures at the minute it will be flown (decision time plus the planned time to reach it). Execution uses the actual conditions when it flies each planned sub-leg; fuel shortfalls trigger the existing diversion logic.

**Icing.** An illustrative index from 0 to 1 (see docs/ENVIRONMENT_DATA.md). No ice accretion or aerodynamic model is implemented.

## Mixed-fleet optimization (v0.8.0)

**Problem.** Choose open bases, and for each open base the number of aircraft of each type, to maximise busy-adjusted expected coverage subject to: availability per type, aircraft per base (problem limit and the site's capacity), sites that accept the type, a fleet-size limit and an optional budget covering base and aircraft costs. All costs are invented units.

**Expected coverage.** With busy probability q_t of type t, a demand point is uncovered with probability the product of q_t^k_t over the aircraft that reach it within T minutes, so covered with 1 minus that product, weighted by demand. This is the independent-busy approximation of MEXCLP generalised to several types. It ignores queueing and correlated demand, which stage 2 simulates.

**Type travel time.** Preparation time plus great-circle distance times the detour factor at the type's cruise speed. Optional screening sets the time to infinity when the type is not allowed at the site, when the out-and-back flight at cruise burn needs more than usable fuel (fuel minus reserve, no refuelling away from the base), or with environment screening on when the weather at the leg midpoint at the chosen minute breaks a hard limit or when the wind triangle is infeasible; ground speed then follows the wind triangle outbound, and the return leg is used for the fuel check. Layout solvers use the composite time (fastest allowed type), so a layout is judged by the best aircraft each site could host.

**Allocation.** Seed one aircraft per base (best marginal gain, holding back money for later seeds), then add the aircraft with the largest marginal gain, repeated with gain per unit cost, keeping the better result. Heuristic; checked against enumeration on small instances. Budget levels give one allocation per layout and level.

**Suitability.** A site is usable when not excluded, not rejected, and, if imported, approved by a person. Approval is manual and says nothing about real suitability.

**Robust evaluation.** Every configuration is simulated under the same stress scenarios on the same replication indices; incident streams depend on the scenario seed, not on the configuration, so differences between configurations are not random demand differences. A surge changes the rate, so its incident lists differ from nominal ones (same seeds). Measures per replication are pooled with equal weights over the chosen stresses. CVaR at level 0.9 is the mean of the worst 10% of samples (rounded up in count). Response means include incidents that received an aircraft; others appear in the unmet share, so mean response alone understates failure. Stress parameters are assumptions.

## Adaptive coordination (v1.1.0)

The multimodal dispatcher has five policies. The first three decide when a request arrives, in arrival order. The rolling-horizon policies `priority-batch` and `least-slack` hold requests until the next epoch boundary (every 10 minutes), then serve requests in order of urgency: priority then arrival, or remaining deadline slack (deadline minus time waited) then priority. Persons still unserved are retried at later epochs. All ordering ties fall back to arrival order, so runs are deterministic. Each decision records its trigger (arrival, epoch, retry, onward), the minutes the request waited and its ranking key, so a decision list explains why a request was served when it was. These policies are myopic: no forecast of future demand is used, so they are a baseline for adaptive coordination, not an optimal controller. Search retasking in the SAR workspace is the existing replanning option (aircraft returning from a sortie take new boxes from the updated probability map); case study E compares it against a fixed first plan. Deferred: demand forecasting inside the rolling horizon, mid-sortie redirection, asset-initiated retasking, and learning policies.

## Dynamic hazards and resilience (v0.10.0)

The bundled hazard layer is static (maximum depth). The time dimension is an assumption layered on it: local arrival from distance to the coast at a fixed front speed, then a piecewise-linear depth curve (rise, hold, recede to a residual). Demand is generated per replication from exposed population blocks (Poisson trapped count, grouped, delayed after arrival). Roads and sites close while the sampled depth along them is at least 0.3 m; these closures enter the dispatcher as ordinary outage windows, so routing, chains and onward trips use one mechanism. Resilience is read from the run, as the backlog of appeared but undelivered persons over time. Variants (removing an asset type, a hospital, flooding closures) run on identical replication indices, so differences are paired. Intervals are normal approximations over replications; "hours to 50%" uses only runs that reached it and is reported with that count.

## Multimodal rescue (v0.9.0)

**Assets and nodes.** Assets of three modes are stationed at bases (nodes that admit their mode). Nodes admit modes, may receive people for good (reception), may hand people from one asset to another (transfer), and have optional intake limits, closures and unloading times. Road links are explicit, bidirectional and may close for windows. A point reaches the road network through the nearest road node within a stated distance at an access speed.

**Travel.** Air: great-circle line, ground speed from the wind triangle at the leg midpoint at the leg start, hard limits from the aircraft profile (including hoist at sea pickups), fuel for cruise, hover at pickup and return, with the reserve and endurance checked per sortie. Sea: shortest path around simplified, inflated land polygons (visibility graph, Dijkstra), speed reduced by 8% per sea-state step above 3, refused above the vessel's limit; harbours inside the inflated land use the nearest water point within 10 km. Road: Dijkstra over links, closures checked at departure plus elapsed time at each link.

**Trips and chains.** Every sortie starts and ends at the asset's base; air assets refuel there (time from the profile's rate). A trip is a direct delivery or a chain: the first asset carries people to a transfer node, a second asset is timed to arrive when they are ready and carries them to a reception node. When the first asset carries more than the second can, the remainder waits at the transfer node and is moved by further onward trips planned as asset time and reception allow. Persons per trip respect capacity and the stretcher share (stretchers divided by persons of the incident). At most two assets per person.

**Dispatch.** At an incident's appearance, and every ten minutes while people remain, all feasible trips are enumerated: each asset that is free within 30 minutes, each node it can use, and for chains each second asset and reception node. The policy picks one: earliest completion at a reception node, nearest pickup arrival, or earliest completion with transfers forbidden. Reservations are made at decision time, so a booked asset is not reconsidered. Incidents expire when no asset reaches them before their deadline; delivered persons are counted only if the trip finishes by the horizon.

**Conservation.** For every incident persons = delivered + in transit (committed to a trip not finished by the horizon, including persons waiting at a transfer node) + expired + never reached. The engine returns the difference as `conservationError`; tests require zero.

**Limits.** Conditions are sampled at leg starts. Vessels have no fuel model. Medical suitability of a reception is not modelled, so stretcher cases may go to a reception hall. Road speeds do not depend on load or congestion. The coastline is simplified. Results are for comparing configurations in a fictional exercise, not operational planning.
