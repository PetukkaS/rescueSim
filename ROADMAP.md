# Roadmap

## Maintenance first

- Move `actions/configure-pages`, `actions/upload-pages-artifact` and `actions/deploy-pages` to versions that run on a supported Node.js; the workflow warns about Node.js 20.
- Independently review the v0.2.0 correction round and release-preparation changes.
- Add automated browser tests to the repository.
- Test in Firefox and Safari and on real phones and tablets.

## Next: hazard-driven demand

- Identify and verify static hazard datasets, including license, CRS, scenario and provenance. Thesis reference [25] is Eungard, Forson, Walsh, Gica and Arcas (2018), *Tsunami Hazard Maps of Southwest Washington*, [Washington Geological Survey Map Series 2018-01, revised May 2018](https://www.graysharbor.us/Emergency%20Management/ger_ms2018-01_tsunami_hazard_maps_southwest_washington_pamphlet_revised.pdf). Thesis Figure 3.1 is labeled Map Sheet 1. Sheet 5 gives detailed inundation and first-arrival mapping for Grays Harbor to northern Willapa Bay.
- Support static hazard polygons and raster layers as map overlays and exposure inputs.
- Then precomputed, time-indexed inundation, depth, current or fire-spread frames from established offline tsunami, flood and wildfire solvers. No propagation solver in the browser.
- Keep the hazard model separate from the rescue engine. Its output should be a time-ordered list of two kinds of change: new rescue demand (time, origin, people, care probabilities) and infrastructure availability (time, facility, available or capacity). The engine already runs a single event queue, so these become additional timed events. Today demand and availability are fixed at the start of a run.
- Population exposure modelling with explicit assumptions.

## Model and analysis

- Load mixed care levels in one sortie with several drop-offs; return-to-base and crew duty rules; pre-positioning idle aircraft.
- Pad holding that burns fuel; destination choice that balances load rather than only distance.
- Finite abstract or ground transport capacity; land and maritime assets with their own movement and routing models.
- Fully matched weather draws across policies, keyed to the task instead of the aircraft's sortie number.
- Compare more than one pinned scenario; export comparison tables.
- Establish the Figure 3.2 base combinations and attempt a documented numerical comparison with the thesis.

## Interface and performance

- Bound or stream the trial-1 trace for very large populations, and move result serialisation off the main thread. Snapshots are bounded; flight segments still grow with sorties.
- Route search can still grow with the square of the fuel-point count when a leg is only possible with a nearly full tank; calibrate the estimate on slower devices.
- Report a run that completed its pathways but ended at the horizon as its own termination label.
- Measure text contrast formally and test with a screen reader and on touch devices.
- Keep the expanded playback table from covering the layers panel.
- Optional APP-6 symbols using [milsymbol](https://github.com/spatialillusions/milsymbol), only after verifying exact symbol codes and the standard edition. Civilian symbols stay the default. Deferred in v0.2.
- Narrow the gap to v0.1 speed for small operation batches.
- Run CSV and JSON serialisation for very large grids off the main thread.
- Marker clustering for scenarios with thousands of objects.

