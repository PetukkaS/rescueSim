# Changelog

## 0.3.0 (pre-release)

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
