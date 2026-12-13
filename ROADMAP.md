# Roadmap

## Campaign v0.6.1 to v1.1.0

Sequence: v0.6.1 stabilization (done), v0.7.0 environment and flight feasibility (done; real FMI/ERA5/Copernicus Marine data, terrain data and currents data deferred), v0.8.0 mixed-fleet optimization (done; simulator-in-the-loop mix search and crew or hoist rules deferred), v0.9.0 multimodal rescue (done; see CHANGELOG for deferrals), v0.10.0 dynamic hazards and resilience (done; hydrodynamic propagation, shaking damage and aftershocks deferred), v1.0.0 flagship case studies (release candidate built), v1.1.0 adaptive coordination. Progress is recorded in CHANGELOG.md and docs/VERIFICATION.md; anything deferred is listed there, not silently dropped.

## Milestones in progress

- v0.3.0 Regional missions: done (see CHANGELOG).
- v0.4.0 Probabilistic search and rescue: done (see CHANGELOG).
- v0.5.0 Continuous regional operations: done (see CHANGELOG).
- v0.6.0 Base placement and fleet optimization: done (see CHANGELOG).

Known v0.3 gaps: routes are straight great-circle legs that are rejected, not re-routed, when they cross an exclusion zone; aircraft burn, hoist and servicing figures are assumed.

## Maintenance first

- Move `actions/configure-pages`, `actions/upload-pages-artifact` and `actions/deploy-pages` to versions that run on a supported Node.js; the workflow warns about Node.js 20.
- Independently review the v0.2.0 correction round and release-preparation changes.
- Test in Firefox and Safari and on real phones and tablets.

## Next: time-dependent hazard

- Confirm redistribution terms of the bundled tsunami extract with the Washington Geological Survey.
- Precomputed, time-indexed inundation frames from established offline solvers, as map replay and as changes to demand and facility availability. No propagation solver in the browser. The engine already accepts timed demand and opening and closing times.
- Editor for opening and closing times; hazard-aware checks of facility and base locations.
- Better exposure: daytime and visitor population, dasymetric weighting, warning and self-evacuation assumptions, and sensitivity analysis over the demand assumptions.

## Model and analysis

- Load mixed care levels in one sortie with several drop-offs; return-to-base and crew duty rules; pre-positioning idle aircraft.
- Pad holding that burns fuel; destination choice that balances load rather than only distance.
- Finite abstract or ground transport capacity; land and maritime assets with their own movement and routing models.
- Fully matched weather draws across policies, keyed to the task instead of the aircraft's sortie number.
- Compare more than one pinned scenario; export comparison tables.
- Confirm the Figure 3.2 configuration from the original run, if it survives.

## Interface and performance

- Stream playback beyond the recorded cap instead of stopping the animation.
- Route search can still grow with the square of the fuel-point count when a leg is only possible with a nearly full tank; calibrate the estimate on slower devices.
- Report a run that completed its pathways but ended at the horizon as its own termination label.
- Measure text contrast formally and test with a screen reader and on touch devices.
- Keep the expanded playback table from covering the layers panel.
- Optional APP-6 symbols using [milsymbol](https://github.com/spatialillusions/milsymbol), only after verifying exact symbol codes and the standard edition. Civilian symbols stay the default. Deferred in v0.2.
- Narrow the gap to v0.1 speed for small operation batches.
- Marker clustering for scenarios with thousands of objects.


## Search and rescue follow-ups

- Replace the fixed sweep widths with a documented table keyed by target and sensor, once a verifiable source is chosen.
- In-flight retasking and fixed-wing or surface assets; the baseline plans each sortie once.
- Spatially varying drift (a wind and current field) for the planner; it uses one value at the belief centroid.
- Partition strategies ignore differences in aircraft endurance; capacity-aware partitioning is not implemented.
- Terrain masking and land cover for land searches.

## Planning follow-ups

- Static travel times ignore wind, weather and refuelling; stage 2 includes them but stage 1 does not, so the shortlist can miss layouts the static score ranks poorly.
- Costs are single assumed numbers per base and aircraft; there is no budget constraint, multi-period or staged opening.
- One aircraft type per problem; no mixed-fleet allocation.
- The fleet allocation is a greedy expected-coverage rule with a fixed busy probability, not a hypercube queueing model.
- Candidate sites are not assessed for suitability (terrain, airspace, hospital access).
- Stage 2 compares configurations at point estimates; no ranking-and-selection procedure decides how many replications are needed to separate close configurations.
- Mixed-integer or Lagrangian methods for larger instances are not implemented; instances beyond the exact budget rely on heuristics.

## Operations follow-ups

- Mutual-assistance and reserve policies are simple rules; no optimisation of reserve placement.
- No calendar of planned maintenance; outages are exponential random windows or fixed loss windows.
- Demand is a Poisson process with scheduled surges; no clustering, weather-coupled demand or self-correcting behaviour.
- Replications are all-or-nothing in the comparison matrix; no incremental results while a matrix runs.
