# Methodology (engine 0.2.0, schema 2)

RescueSim is an experimental educational model. Aircraft performance, facilities, capacities, durations and medical probabilities are illustrative or historical model inputs. Nothing here is a validated operational, flight or clinical estimate.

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

Both baselines apply the scenario's weather and delay ranges (defaults equal to the thesis's 0.8–1.2 and 0–10 min), the profile of the first base by identifier, and its refuel time as turnaround. They ignore dispatch policy. A route that cannot be flown counts as "no route"; the printed script has no such case unless there is no refuel base.

**What is verified:** for five fixed random draws the TypeScript port of the script returns the same times as a Python transcription of the Appendix A function. **What is not:** thesis figures are not reproduced. The random generator, grid (the script uses a 1,000 m resolution), interpolation and base combinations of Figure 3.2 differ or are not established.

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

With no medical demand and no new fields, engine 0.2.0 reproduces the recorded 0.1.0 coverage and operation outputs exactly (see `src/model/compat.test.ts`). When a schema 1 file is imported, a refuel flag on an evacuation destination or rescue origin is cleared, because v0.1 ignored it.

## Reading the results

**Coverage** is hypothetical: one independent mission per cell center with no competing demand, capacity or queues. Reception coverage uses aircraft with a primary-rescue or general role. Care coverage is a direct flight from the cell to the care level, using any aircraft whose profile may carry medical patients. Probability divides deliveries by all trials, including unroutable and horizon failures. "Within threshold" does the same for deliveries no later than the threshold (and the horizon). Times are conditional on delivery. Pooled summaries weight cells equally.

**Operation** quantiles interpolate linearly at index `(n − 1) × p`. Completion times use successful trials. The completion probability carries a 95 % Wilson interval and the mean completion time a normal-approximation interval; both describe Monte Carlo sampling error only, not model uncertainty. Charts show the mean of trials on a 61-point time grid with a P10–P90 band. Per-person time distributions pool all trials into 240 bins over the horizon, include only people who reached the stage, and are accurate to the bin width. Aircraft utilization is busy time (including holding) divided by run length, grouped by role. Facility peaks and queues are means of per-run values. Playback replays recorded events of the first trial and does not alter results. Very long traces keep at most one snapshot per 1/20,000 of the horizon after the first 5,000.

## Limitations

No terrain, airspace, forecast, crew duty limits, night or icing constraints, hoist or deck suitability, ground transport network, mortality or deterioration, hazard propagation or changing demand. Facility availability is fixed for a run. Mixed care levels are not loaded together when needs are known before dispatch. Dispatch is greedy. Spherical distances and equal latitude/longitude cells are used; large study areas weight high latitudes more per unit area. Large populations make playback and JSON export memory-hungry, and the run-time and memory estimate is rough. Original thesis figures have not been reproduced.
