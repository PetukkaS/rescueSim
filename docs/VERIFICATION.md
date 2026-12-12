# Verification records

Records of what was checked for each release. They are not a validation of the model for operational or medical use.

## v1.1.0 adaptive coordination (12 December 2026)

- `npm test` 299 pass (5 new). Case study E (`docs/case-studies/E-adaptive-coordination.md`, 40 replications, paired seeds).
- Result: **no demonstrated advantage for the rolling-horizon policies.** In case B priority-batch changed delivered share by +1.1 ± 1.6 points and least-slack by +0.6 ± 1.5; in C5 +1.1 ± 1.5 and +0.7 ± 1.4; in case A 0.0. All intervals include zero. They also lengthen the median time to 50% in B (9.4 and 9.5 h against 8.4 h for the runs that reached it, a comparison confounded by which runs reached it). The 10-minute wait for an epoch costs about as much as urgency ordering gains in these scenarios.
- Direct-only equals the baseline in B and C5 to the digit. The shelters are transfer nodes, so chains are enumerated; the likely reason is that none wins (not checked).
- Search retasking (case D, greedy expected benefit): replanning on 80.0% found (Wilson 65.2 to 89.5), off 77.5% (62.5 to 87.7); identical median 96.1 min. Not distinguishable at 40 replications. That the medians are identical was not investigated further.
- Review findings kept as caveats: (a) a closed base node blocks departures of the assets stationed there, so "nearest hospital out 24 h" in case B also removes the 5 ambulances based at that hospital; its -9.4 points is reception loss plus that. (b) Asset outages are checked at decision time, so "grounded 6 h" is enforced approximately (a sortie decided just before the window can still fly into it). (c) Hazard incidents are jittered around block centres; 0.7% of persons (5 replications) fall on water in the simplified coastline and become helicopter-only. (d) Incidents arriving in the last epoch before the horizon are dropped under batch policies; they could not be delivered by the horizon anyway.
- Not tested: other fleets, demand patterns or epoch lengths; policies with forecasts.

## v1.0.0 flagship scenarios (12 December 2026)

- Case studies regenerate with `npx vite-node scripts/casestudies.ts 40`; 40 replications per variant; conservation of persons checked in every replication (the script aborts otherwise). Results in `docs/case-studies/*.md` and `results.json`.
- Headline model findings (these tables were regenerated in v1.1 with the same seeds and match) (assumption-dependent, invented fleets): A, removing transfer chains or vessels cuts delivered share by about 20 points and sea state 7 by about 67 points, while removing helicopters costs about 0.5 points but delays the median time to 50% from 4.5 to 6.5 hours. B, flooding closures cost about 36 points of delivered share and removing helicopters about 48; halving the ground fleet changes nothing measurable. C, 6 h of grounded helicopters costs about 22 points, doubling demand 18, slow recession 10, a faster inland front no measurable change. D, with 40 replications the 95% intervals of the four strategies overlap; weighted sectors found the target in 50% of runs against 80% for greedy expected benefit, and its median is censored at 315 min.
- Thesis benchmark (`npm run benchmark:thesis`), script as printed: mean absolute error 0.09, 0.62, 0.49 and 0.76 min for Figures 3.2a to d (max 3.12 min); corrected baseline differs by 26 to 36 min as documented.
- Full Playwright run (desktop, tablet, mobile): 77 of 78 passed; the one failure is the known mobile coverage-presets test that fails under parallel load and passes alone (re-run: passed). Preview served under the `/rescueSim/` subpath, which is the Pages path.
- Gallery has a browser test (desktop, tablet, mobile, axe scan) and a Vitest check that referenced files exist.
- Not verified: Firefox, Safari, real touch devices, screen readers; GFS redistribution terms; the Cascadia timeline against any propagation model.

## v0.10.0 dynamic hazards and resilience (12 December 2026)

- `npm test` 294 plus new tests pass; typecheck and build clean.
- Cascadia multimodal scenario (143 exposure blocks, 31 453 exposed persons, 26 derived flooding outages). 20 replications per variant, policy earliest completion, mean over runs, one core:

| Variant | Persons per run | Delivered | Peak backlog | Backlog person-hours | Median hours to 50% | ms per run |
|---|---|---|---|---|---|---|
| As modelled | 312 | 66.0% | 250 | 5815 | 7.5 (20 of 20 runs) | 1100 |
| No flooding closures | 312 | 100% | 211 | 917 | 4.5 (20 of 20) | 187 |
| No helicopters | 312 | 15.4% | 294 | 12469 | not reached | 1150 |
| Half the ground fleet | 312 | 65.6% | 252 | 5893 | 7.5 (20 of 20) | 380 |
| Nearest hospital out 24 h | 312 | 56.7% | 257 | 7120 | 10.4 (18 of 20) | 1000 |

- Reading: in this invented deployment helicopters carry the response, flooded roads cost about a third of the delivered share, and halving ground vehicles changes little because the road side is closure-limited rather than fleet-limited. The numbers depend on the assumed timeline and fleet and are not predictions.
- Data quirk found: the bundled Cascadia grid has isolated intensities up to 1078 ft although its provenance states 1 to 60 ft; the time model caps at 60 ft. The cause was not investigated.
- Found and fixed: residual depth 0.3 kept roads closed for the whole horizon (now 0.1); the first choice of "largest hospital" for the loss variant was one the dispatcher never used (now the hospital nearest the centre of demand); auto roads could create zero-length links (minimum 0.1 km).
- Not verified: the timeline against any tsunami model or observation.

## v0.9.0 multimodal rescue (12 December 2026)

- Tests (`src/model/multimodal/multimodal.test.ts`, 16): sea route around a rectangular island is longer than the straight line, symmetric, never crosses inflated land, equals the great circle in open water; points on land have no route; harbour-to-harbour in the Baltic data is within 30% of the great circle; chain delivery, capacity and stretcher limits on every trip, closure delay, intake limit, storm grounds vessels and helicopters, fuel accounting, determinism, decisions recorded, schema checks.
- Defects found while building: (1) harbour nodes fall inside the inflated coarse coastline, so no vessel could leave; fixed by snapping to the nearest water point within 10 km (cost counted at the snap distance). (2) A 1.5 km sea margin closed the Helsinki archipelago straits on the simplified coastline; margin set to 0.5 km and the reason documented. (3) A chain limited the vessel load to the second asset's capacity, so a 250-person vessel carried 4; fixed by letting the first asset carry its capacity and moving the rest by further onward trips from the transfer node.
- Recorded run (`baltic-multimodal`, replication 0, earliest completion): all 258 persons delivered, 33 trips of which 21 onward, mass incident completed about 9 hours after it appeared (first pickup 40 minutes); one replication takes about 0.17 s.
- Not verified: any real coastline detail below the simplification tolerance, vessel speeds or rescue capacities, road travel times, hospital capacities. All are invented.

## v0.8.0 mixed-fleet optimization (11 December 2026)

- Tests (`src/model/planning/mixed.test.ts`, 19): site approval rules; the one-type time matrix equals the earlier formula and a one-type allocation without budget equals the earlier fleet allocation; availability, base capacity, compatibility, fleet limit and budget respected for several budgets; tight-budget feasibility; coverage non-decreasing in the budget; fuel-range and wind screening against the unscreened matrix; stage 1 configurations satisfy every constraint; the simulation scenario holds the stated mix; CVaR on a hand example; stress scenarios change only what they state; evaluation deterministic; schema 5 import and mixed validation.
- Greedy against enumeration (3 layouts of 3 to 4 bases, 14 demand points, three types, 3 thresholds, 6 budgets, 3 fleet limits; 126 feasible cases): mean gap 0.25%, 7 cases above 1%, worst 5.8%. The first version reached 100% on infeasible seeding (budget spent on an expensive early choice); fixed by reserving money for later seeds. The allocation is a heuristic with no optimality proof.
- Benchmark (one core, mixed national problem, 295 demand points, 29 candidates, 2 objectives, 8 starts): stage 1 about 1.0 s (single-type 30 candidates about 1.3 s). Robust evaluation of three configurations under five stresses, 6 replications and 3 days each: about 54 s.
- Recorded run (stage 1 only, static screening, fuel range on, budget levels 350, 450, 550, invented units): best expected coverage at the 60-minute threshold 97.8% (cost 340, 10 light aircraft), 99.1% (cost 440, 10 light plus 2 medium), 99.6% (cost 520, 10 light plus 4 medium); the current network (9 light plus 3 medium, cost 460) 98.8%. These are screening values on a synthetic demand model, not recommendations.
- Recorded robust run (3 configurations, 6 replications x 3 days x 5 stresses, same seeds): mean response about 43.5 min (current network), 59.6 min (cost 340), 36.3 min (cost 520); unmet persons 0.2 to 0.3% in every case, CVaR 90% unmet 0.7% (current), 1.1% (340), 0.7% (520). With 6 replications the differences between the two cheaper layouts' unmet shares are within noise; no claim is made about them.
- Browser: mixed-fleet case on desktop, tablet and phone (approval boxes, availability inputs, stage 1, budget tab, robust evaluation of one configuration).
- Not verified: any real fleet, cost or site data (all invented); stress parameters are assumptions, not calibrated.

## v0.7.0 environment and flight feasibility (11 December 2026)

- Tests (`src/model/regional/environment.test.ts`, 21): wind triangle against analytic head, tail and cross cases and against the vector solution on a grid of tracks and winds; interpolation exact at nodes, bilinear and linear in time, vectors not angles; detour length against the analytic tangent-and-arc length (within 3%, never inside the circle); concave polygon; temporary exclusions; infeasible detour by fuel; icing limits by profile; en-route icing zone avoidance; envelope limits; document round trip; the bundled GFS files validate and interpolate to plausible values; a rising wind slows a later leg.
- A defect found while building the demonstration: execution re-routed each planned sub-leg in a different local projection, so a valid route edge could cost more than planned. Fixed by flying planned sub-legs directly (`flownLeg`). The same run exposed that planning used decision-time weather for legs flown hours later; planning now follows the flight time.
- Existing scenario results are unchanged for constant environments (all 223 earlier tests pass unmodified). The Baltic scenario with time-varying wind gives the same outcome as before in the recorded run.
- Benchmark (`runReplication`, mean of 3 to 4 after warm-up, one core): Finland operations 231 ms before, 218 ms after; Baltic 65 ms before, 77 ms after; Baltic with environment (field, polygon detour, icing zone, degradation) about 630 ms. A first version of the leg code was 1.4 to 2.8 times slower; profiling showed repeated distance computation and per-leg ring construction, which were removed.
- Browser: environment layers and dataset loading on desktop, tablet and phone viewports; visual check of the restriction layer.
- Observation (not a defect): with 10% service-time jitter a hover can run longer than planned, and in the environment scenario one aircraft then diverted with a fuel emergency. The simulation reports it as such.
- Not verified: the GFS redistribution terms; any comparison of GFS values with observations; Firefox and Safari.

## v0.6.1 stabilization (11 December 2026)

- Focused review of `plan.ts` (fuel, reserve, refuelling, routing cache) and of the search core (`grid.ts`, `detection.ts`, `engine.ts`). Two confirmed defects in the planner, both with regression tests in `src/model/regional/v061.test.ts`: refuelling time ignored the fuel deficit at the first stop; the routing cache ignored spatial weather differences. Search normalisation, the Bayes update, detection draws and hidden-state separation were already covered by invariant tests that pass (`sar.test.ts`); no defect was found in them. Not re-audited in depth this round: demand generation, statistics, planning objectives and fleet allocation (existing tests pass).
- Results: 223 unit tests, typecheck and production build pass. 57 browser tests pass on three viewports (1280x800, 820x1180 touch, 390x844 phone), Chromium only. Browser tests stub map tiles, because the base map needs the public internet.
- Accessibility (axe-core 4, map excluded, idle state of each workspace, light and dark): no colour-contrast or serious violations after the tab fix. The remaining finding is the moderate best-practice "region" (some content outside landmarks). No screen-reader, keyboard-only or real-device test was done.
- Not verified: Firefox, Safari, real phones and tablets.

## v0.6.0 base placement and fleet optimization (11 December 2026)

- Tests (`src/model/planning/planning.test.ts`, 27): travel-time formula (100 km at 130 kt plus 5 min = 29.9 min); demand surface sums to the daily rate; hand-computed p-median, p-center and covering values on a three-point instance; the exact solver equals an independent brute force for p-median, p-center and covering on random instances; forced bases are honoured; exact mean time never worsens as bases are added; heuristics never beat the exact optimum and multi-start stays within 10% on the test set; seeded determinism; fleet allocation respects fleet size, minimum and capacity, stays within 3% of enumeration on the test instance and grows with fleet size; Pareto sets have no dominated members and dominate every excluded point; stage 1 is deterministic, deduplicated and respects fleet constraints; shortlists are deterministic and bounded; simulation scenarios validate and share incident streams (same arrival minutes for different configurations).
- Heuristic gap on the shipped network (30 candidates, no forced bases, k = 3 to 5), measured against exact enumeration. Greedy alone is 6 to 16% above the optimum for p-median and p-center and 0.04 to 0.06% below the optimal coverage at 30 min; swap search reaches the optimum in 7 of 9 cases (p-center k = 4 and 5 remain 5.8% and 7.4% above); multi-start with 12 restarts reached the optimum in all 9 cases. This does not imply the same for larger problems where exact answers are unavailable.
- Finding from the shipped case (8 replications of 3 days, so intervals are wide): some statically attractive layouts were slower in simulation than the current network at the same bases and aircraft. This is the reason for the second stage, not a verified conclusion about any real network.
- An independent read-only review of the planning code found a shortlist that could exceed its size limit by one, missing validation of imported problem files, an exact solver that accepted more bases than candidates, and a single-configuration run that discarded earlier results. All four were fixed and covered by tests. The review also noted that the current-network baseline is simulated with one aircraft type and round-the-clock crews, which the documentation now states.
- Not verified: the cost figures, the demand surface against any real data, and whether the fleet allocation rule matches a queueing model.

## v0.5.0 continuous operations (11 December 2026)

- Tests: a permanent aircraft loss removes it from service for the rest of the run with person conservation intact; fleet-only variants share the incident stream; demand scaling raises incident counts; reserve aircraft runs conserve persons; workload estimates grow with runs and refuse very large jobs.
- Development sweep on the Finnish network, 7 days, 10 replications, fleet of 12 (medians of response time, rounded): normal 22.4 min, one aircraft lost 22.9 min, demand +30% 23.8 min, demand ×2 49.4 min, demand ×3 97.9 min. These are single sweeps with no interval reported here; the app reports intervals for any comparison it runs.
- Not verified: against real regional rescue data. Demand, shifts and service times are assumptions.

## v0.4.0 probabilistic search (11 December 2026)

- 35 tests in `src/model/sar/sar.test.ts`: lateral range curve integrates to W; no end caps; grid mass conservation and outside bucket; elliptical orientation; variance growth 2 D t under diffusion; Bayes identity (posterior is prior times miss probability, removed mass equals the sum of prior times pod); pattern geometry; fuel and reserve accounting; allocation properties (strips do not overlap, weighted strips hold similar mass); information separation; reproducibility; common random numbers across strategies.
- Calibration: with a fixed plan and no re-planning, the planner's predicted success equals the observed detection rate over 300 replications (hiker: 0.457 observed, 0.485 predicted; liferaft: 0.777 observed, 0.767 predicted; test tolerance 3.5 standard errors).
- Moving-target consistency: the propagated belief centre agrees with the mean of 400 sampled targets within 2.5 km.
- Not verified: the sweep widths and condition factors are assumptions, not published values; no comparison with an external search-planning tool.

## v0.3.0 regional engine (11 December 2026)

- 152 automated tests pass: great-circle, wrapping, projection and area reference checks (`src/model/geo.test.ts`); 44 regional tests for fuel accounting, feasibility, conservation of persons, resource exclusivity, dispatch policies, aborts, reproducibility, arrival processes, environment, statistics and import/migration.
- Conservation error was 0 for all four scenarios and the flooded variant in recorded runs.
- Browser smoke test (Playwright, Chromium) of the Regional missions workspace under the `/rescueSim/` subpath: run, coverage layer, playback, 30 replications, classic coverage workspace still loads; no page errors (basemap tiles blocked in the sandbox).
- Not verified: aircraft `public` figures against manufacturer data; fuel burn and servicing are assumptions; no external reference implementation exists for the regional model.

## v0.3.0 hazard pre-release (10 December 2026)

Release commit `2d69eac`. Local checks on the release branch, Windows, Node 26; deployment checks after publishing.

| Check | Result |
|---|---|
| `npm test` (98 tests), `npm run typecheck`, `npm run build` | Pass; the build warns that the main chunk is just over 500 kB |
| `npm audit` | 0 vulnerabilities |
| v0.1.0 golden outputs reproduced (`src/model/compat.test.ts`) | Pass |
| `npm run benchmark:thesis` | Script as printed within Monte Carlo noise of digitized Figure 3.2; see [Methodology](../METHODOLOGY.md#thesis-benchmark) |
| Production preview under `/rescueSim/`, Chrome, desktop: guided case study, fleet comparison, playback, every preset in both modes, GeoJSON import, three downloads, reload, confirmation before replacing a saved scenario | Pass, no console or page errors |
| Dark theme and 390 px phone layout (emulated), case study first step | Pass |
| GitHub Actions [run 48633695211](https://github.com/PetukkaS/rescueSim/actions/runs/48633695211): build, tests, deploy | Pass |
| Public site, Chrome on desktop: case study, fleet comparison, playback, every preset in both modes, import, downloads, reload; PDF and private notes not served | Pass, no console or page errors |

One independent fresh-context review (read-only) found no determinism or conservation defect and eleven others (six medium, five low): import work limits, imported-layer identity, stale layer loads, provenance wording, demand after the horizon, labels, overwriting saved work, losing a comparison, stale hazard references and a half-applied import. All were addressed, with tests for the model-level ones. The corrections were not independently re-reviewed.

Not verified: other browsers, real phones and touch input, screen readers, ASCII grid import in the browser, a rebuild of the hazard extract from an empty cache, and large playback in a browser.

## v0.2.1 (3 December 2026)

Licensing and documentation release. The only source changes are the version string and a licence line in the help dialog.

Release content verified at commit `43e522fb3f04b3686398cc24f8c2613ea93877d2`. The `v0.2.1` tag is on a later commit that adds this record.

| Check | Result |
|---|---|
| `npm ci`, `npm test` (63 tests), `npm run typecheck`, `npm run build`, local, Windows, Node 26 | Pass |
| `npm audit` | 0 vulnerabilities |
| `LICENSE.md` against `PolyForm-Noncommercial-1.0.0.md` at tag `1.0.0` of `polyformproject/polyform-licenses` | Identical (same git blob hash) |
| GitHub Actions [run 47087394480](https://github.com/PetukkaS/rescueSim/actions/runs/47087394480): build, tests, deploy | Pass |
| Public site, Chrome on desktop: load, map tiles, attribution, Web Worker, reload, back navigation, address without trailing slash, large-playback warning, third-party notices, private files not served | Pass |
| Public site: version 0.2.1 and licence line in help; multi-stage operation with playback | Pass |
| Public site: console, page and network errors | None |

The wider browser checks listed under v0.2.0 were not repeated. No comprehensive review was done for this release.

## v0.2.0 (3 December 2026)

Commit `08aad48c68e232d57f3ddc5497f5599d815f77dc`, [run 47043326560](https://github.com/PetukkaS/rescueSim/actions/runs/47043326560).

| Check | Result |
|---|---|
| `npm ci`, 63 tests, typecheck, build | Pass |
| `npm audit` | 0 vulnerabilities |
| v0.1.0 golden outputs reproduced (`src/model/compat.test.ts`), locally and in CI on Linux | Pass |
| Public site, Chrome 158: presets in coverage and operation, playback, inspector, JSON and CSV downloads, scenario export and import, rejection of malformed files, comparison, placement, generator, themes, panels, progress and cancel, 40,000-cell grid, workload refusal | Pass |
| Identical CSV with 1, 4 and 8 workers | Pass |
| Attribution visible at desktop, laptop, tablet and phone sizes (emulated) | Pass |

One independent review and one correction round preceded the release. The corrections and the release-preparation changes were not independently re-reviewed.

The browser scripts used for these checks are not in the repository.

## Not verified

- Browsers other than Chrome; real phones, tablets and touch input.
- Screen readers; measured text contrast.
- Reproduction of the thesis figures.
- Large runs on low-memory devices.
