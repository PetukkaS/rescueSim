# Scalability and performance

## Limits in v0.1 and what replaced them

| Limit in v0.1 | Why it existed | In v0.2 |
|---|---|---|
| 16 aircraft, 30 origins, 1,200 people, 8 fuel points, 8 destinations, 48 objects | MVP caps. Fuel points mattered: route search grew with their cube. | Sanity ceilings of 1,000 aircraft, 3,000 objects and 500,000 people; run size judged by workload |
| 40 × 40 grid | One Leaflet layer per cell | Up to 500 × 500, drawn as a single image |
| 500 trials per cell, 200 operation trials | Arbitrary | 100,000, subject to workload |
| 200,000 cell trials, 100,000 operation person-trials | Single worker, no estimate | Estimate with warning above 15 s, refusal above 20 min, 700 MB estimated result memory or 250,000 cells |
| 2,880 min horizon | Arbitrary | 43,200 min (30 days) |
| 500 km box side, 30° wide, objects within 600 km | Local-region assumption | 2,000 km, 90°, 3,000 km |
| ±80° latitude, no antimeridian crossing | Linear latitude/longitude grid and interpolation | Kept |
| Ranges on speeds, times, fractions, seeds; 30 MB import | Input validation | Kept or widened, still enforced |

The workload estimate is rough. It counts trials and first-time route planning; on two fuel-heavy cases it gave 25 s and 14 s where one trial took 15 s and 18 s, so it can err in either direction. Ceilings are not a promise that every combination near them runs quickly: dispatch cost grows with aircraft × open tasks.

## Changes that made the difference

- The nearest fuel point after unloading is chosen directly instead of searching all of them, removing one power of the fuel-point count from route search.
- Routes between facilities are cached and reused across trials; idle aircraft with the same position, profile and role are evaluated once.
- Coverage results are typed arrays; operation trials keep one summary row and a sampled time series. A full event trace is kept only for trial 1.
- A bounded pool of up to 8 Web Workers processes fixed chunks. It is used only when the estimate exceeds 0.7 s.

## Test environment

AMD Ryzen 9 7900X (12 cores, 24 threads), 32 GB, Windows 11, Node 26.13.1, Chrome 158. Measured 2 December 2026. Figures are medians of three runs.

## Engine, single thread, Node (`npm run bench`)

v0.1 was timed with the same scenario definitions before any change. Its validation limits were bypassed for the two "xl" rows.

| Scenario | v0.1 | v0.2 |
|---|---:|---:|
| Coverage, 25² × 100, Finland preset | 40 ms | 31 ms |
| Coverage, 40² × 100, 8 aircraft, 8 fuel, 8 destinations | 209 ms | 133 ms |
| Coverage, 40² × 62 × 2 policies, 16 aircraft | 205 ms | 144 ms |
| Coverage xl, 100² × 100, 16 aircraft, 32 fuel, 12 destinations | 9,240 ms | 4,200 ms |
| Operation, Finland preset, 100 trials | 2 ms | **12 ms** |
| Operation, 8 aircraft, 15 origins, 600 people, 100 trials | 33 ms | **61 ms** |
| Operation, 16 aircraft, 30 origins, 1,200 people, 83 trials | 102 ms | **105 ms** |
| Operation xl, 60 aircraft, 200 origins, 6,000 people, 40 trials | 3,499 ms | 1,455 ms |

**Small and medium single-stage batches are slower than in v0.1** (bold). v0.2 tracks individuals, facility states, blocked reasons and time series, and computes more statistics per batch. The absolute cost stays below 0.1 s for these cases. The largest operation case and all coverage cases are faster; the 1,200-person case is about the same.

## Browser, production build, by worker count

The reported core count was overridden to vary the pool size on the same machine, so these show scaling, not other hardware.

| Scenario (multi-stage Cascadia unless noted) | 1 worker | 2 | 4 | 8 |
|---|---:|---:|---:|---:|
| Coverage 100² × 100 | 0.50 s | 0.29 s | 0.19 s | 0.14 s |
| Coverage 200² × 200 | 3.89 s | 1.95 s | 1.07 s | 0.65 s |
| Coverage 300² × 200 | 8.74 s | 4.44 s | 2.36 s | 1.34 s |
| Operation 5,000 trials | 1.63 s | 0.94 s | 0.63 s | 0.50 s |

Coverage 25² × 100 and 50² × 100 and operations of 100 or 1,000 trials stay on one worker (under 0.4 s). Exported coverage and operation CSV files were byte-identical with 1, 4 and 8 workers. A 40,000-cell result produced fewer than 300 DOM elements.

v0.1 browser timings were not recorded, so no browser before/after comparison is claimed.

## Large playback

The table below was measured on v0.2.x, before playback records were bounded; it has not been repeated in a browser. In 0.3.0 at most 60,000 flight and service segments are recorded. Single Node runs of the engine on the same machine, 10 December 2026, one policy, Finland geography, capacity 15: 100,000 people and 300 aircraft recorded 46,683 segments (not truncated) and about 41 MB of result JSON; 500,000 and 1,000 reached the cap at minute 422 and gave about 53 MB, against 218 MB in v0.2.x.

One trial each, Finland geography scaled up, capacity 15, production build, Chrome on the test machine. Measured 3 December 2026, single run each.

| People / aircraft | Run | Browser heap afterwards | JSON export |
|---|---:|---:|---:|
| 20,000 / 50 | 0.2 s | 14 MB | 10 MB |
| 100,000 / 300 | 0.9 s | 36 MB | 45 MB |
| 200,000 / 1,000 | 0.9 s | 64 MB | 88 MB |
| 500,000 / 1,000 | 2.4 s | 141 MB | 218 MB |
| 500,000 / 1,000, both policies | 3.7 s | 275 MB | 436 MB |

Heap is measured after garbage collection and excludes peaks during the run. Multi-stage pathways record more flights per person. The application warns above an estimated 200 MB; the estimate is deliberately higher than these measurements. Lower-memory devices were not tested.

## Regional engine (v0.3.0, `bench/regional.test.ts`)

Sandbox container, Node 22.23.5, single thread, median of three. Not the machine above; do not compare absolute numbers across the two tables.

| Case | Time |
|---|---|
| Baltic mission set, recorded trace (12 aircraft, 8 incidents) | 91 ms |
| Nordic wilderness mission set, recorded trace | 34 ms |
| Expanded Cascadia mission set, recorded trace (13 aircraft, 1,650 persons) | 72 ms |
| Finland, 24 h, one replication (about 40 incidents, 12 aircraft) | 188 ms |
| Finland, 24 h at 3 times demand | 616 ms |
| Finland, 7 days, one replication | 1,276 ms |

Retaining 30 compact digests of 24 h runs grew the heap by about 11 MB. Traces are only recorded for the single replayed run and are capped at 40,000 segments.

## Planning (v0.6.0, `bench/planning.test.ts`)

Same sandbox as the regional table. 295 demand points (25 km cells), 30 candidate bases.

| Case | Time |
|---|---|
| Exact p-median, 12 bases with the 10 existing forced | 3 ms |
| Exact p-median, 5 free bases of 30 (142,506 combinations) | 98 ms |
| Greedy p-median, 12 bases | 1 ms |
| Multi-start p-median, 12 bases, 24 starts | 332 ms |
| Stage 1: 4 objectives, 8 to 14 bases, 12 starts (28 solves) | 4.9 s |
| Stage 2: one configuration, one 7-day replication | 4.3 s |

The application estimates stage 1 time by scaling one measurement and warns above one minute; the estimate was 3 s for the 4.9 s case above, so it is an order-of-magnitude guide only. Stage 2 uses the regional workload estimate per configuration and refuses above about 20 minutes.

## Search engine (v0.4.0, `bench/sar.test.ts`)

Same sandbox as the regional table. One search with the target never found, so the run lasts the whole horizon.

| Case | Time |
|---|---|
| Hiker, 64 by 64 grid, 2 aircraft, 5 h | 45 ms |
| Liferaft, 64 by 64 grid, 2 aircraft, 5 h | 18 ms |
| Missing vessel, 70 by 70 grid, 4 aircraft, 8 h, trace recorded | 37 ms |
| Large: 96 by 96 grid, 12 aircraft, 24 h | 93 ms |
| 100 replications, missing vessel, greedy benefit | 1.25 s |

A run that finds the target stops early, so typical runs are faster. Memory was not measured.
