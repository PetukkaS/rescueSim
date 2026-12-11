# RescueSim

RescueSim is an experimental rescue simulation and decision-support research application, built on a thesis-based helicopter rescue simulation. It covers coverage, multi-stage evacuation, regional rescue operations with a finite fleet, probabilistic search and rescue, and base placement and fleet optimization. It also serves as a portfolio project in simulation and decision support.

> **Not a validated operational or medical planning system.** Do not use it for rescue planning, flight dispatch, emergency advice, medical decisions or aircraft performance decisions.

**Live application:** https://petukkas.github.io/rescueSim/ · The published pre-release is v0.3.0; v0.6.0 is a release candidate on a development branch and is not yet deployed. Source-available under a [noncommercial licence](#licence).

## Cascadia case study

[Run it](https://petukkas.github.io/rescueSim/?case=cascadia): a magnitude 9.0 Cascadia tsunami layer for southwest Washington, 2020 census residents, seeded synthetic rescue demand and a finite fictional fleet, in six guided steps.

![Reach compared with finite-fleet service for each demand cluster](docs/screenshots/cascadia-reach-service.png)

![Fleet, base and dispatch alternatives](docs/screenshots/cascadia-fleet-study.png)

The tsunami layer is modelled by the [Washington Geological Survey](docs/DATA.md). **Rescue demand, medical needs, aircraft, facilities and capacities are illustrative assumptions**, not predictions.

## Four workspaces, four case studies

The application has four simulation modes beside the original coverage mode. Each has a guided case study and a downloadable scenario file (**Setup → Import**). All geography is real and all operations are fictional.

| Mode | Question | Case study | File |
|---|---|---|---|
| Disaster response | How does a finite fleet cope with a mass-rescue event? | Baltic ferry emergency, dispatch policies compared | [baltic-mass-rescue.rescuesim.json](public/scenarios/baltic-mass-rescue.rescuesim.json) |
| Search and rescue | Where is the missing target, and how should aircraft search? | Missing vessel, four allocation strategies on a probability grid | [missing-vessel-search.rescuesim.json](public/scenarios/missing-vessel-search.rescuesim.json) |
| Regional operations | How does a network behave over days under random demand, outages and stress? | Finnish network: normal, lost aircraft, doubled demand | [finland-operations.rescuesim.json](public/scenarios/finland-operations.rescuesim.json) |
| Planning | Where should bases go and how should aircraft be allocated? | National network design: static screening, then simulation of a shortlist | [national-network-design.planning.json](public/scenarios/national-network-design.planning.json) |

![Baltic mass rescue](docs/screenshots/baltic-mass-rescue.png)

![Missing vessel search](docs/screenshots/missing-vessel-search.png)

![Finnish regional operations](docs/screenshots/finland-operations.png)

![National network design](docs/screenshots/national-network-design.png)

What the planning case shows: cheap static objectives (p-median, p-center, maximal covering at 30, 60 and 90 minutes; exact enumeration where it fits, heuristics elsewhere) rank many layouts, then a shortlist is simulated with the finite-fleet engine on identical incident streams. Static scores can mislead: in the shipped case some statically attractive layouts answered more slowly in simulation than the current network. Pareto sets are the empirical non-dominated sets among evaluated configurations, not proven global fronts. See [Methodology](METHODOLOGY.md) and [Verification](docs/VERIFICATION.md).

## Relationship to the thesis

RescueSim accompanies Petri Suurnäkki's master's thesis *Principles, Concepts and Paradigms to Control Uncertainty, Integrity, and Adaptability in Command and Control Systems* (University of Helsinki, 2025). The thesis uses Monte Carlo estimation of helicopter rescue coverage as an example (§3.1.1–3.1.2, Appendices A and B). The thesis document is not part of this repository.

- The application includes a port of the thesis's Appendix A script as printed, and a corrected variant of it, as coverage baselines.
- The dispatch model, finite fleet, multi-stage care pathways, capacities and queues are extensions made for this demonstrator. They are not results of the thesis.
- **Numerical benchmark:** the script as printed matches values digitized from thesis Figure 3.2 to within Monte Carlo noise (mean absolute difference 0.09–0.76 min, against 0.08–0.71 min between two seeds of the port). This is not a bit-level reproduction, and it does not validate the method: see [Methodology](METHODOLOGY.md#thesis-benchmark).

Details are in [Methodology](METHODOLOGY.md).

## What it does

- **Coverage:** hypothetical single missions to every grid cell, toward safe reception or a level of medical care, plus thesis random-origin baselines.
- **Hazard:** a bundled tsunami layer, or imported GeoJSON polygons and ASCII grids, with map controls, exposure counts and seeded demand generation.
- **Reach and service:** what one free helicopter could reach, beside what the finite fleet delivers; comparison of fleet sizes, bases and dispatch policies.
- **Operation:** a finite fleet with roles, priorities and capacities moves people from rescue origins to safe reception, triage, medical care and shelter.
- Seeded Monte Carlo comparison of two dispatch policies, recorded playback, charts, JSON and CSV export.
- **Regional missions:** fuel-accounted aircraft sorties with wind, refuelling, crews, pads, hospital intake and outages; dispatch policies compared over replications with Kaplan-Meier response times.
- **Search and rescue:** a hidden target, a Bayesian belief grid with drift, a lateral-range detection model and four multi-aircraft allocation strategies.
- **Regional operations:** days to weeks of random demand with intervals, scenario comparison and paired differences.
- **Planning:** base placement and fleet optimization, with exact and heuristic solvers, empirical Pareto fronts and a two-stage static-then-simulated workflow.
- All computation runs in the browser, heavy work in Web Workers with progress and cancel. There is no backend.

## Run locally

Requires Node.js 22.12 or newer (tested with Node 26.13.1 and npm 11.20.0 on Windows).

```sh
npm ci
npm run dev
```

Open the printed address; the default base path is `/rescueSim/`. To check a production build:

```sh
npm test
npm run typecheck
npm run build
npm run preview
```

`npm run bench` times the engine. `npm run benchmark:thesis` runs the thesis comparison.

## Use

1. Press **Run the Cascadia case study**, or load a demonstration from **Setup → Scenario**, or from the empty results panel.
2. Choose **Coverage** or **Operation** at the top and press the run button.
3. In Coverage, click cells to inspect them. In Operation, use the playback bar for the recorded first trial.
4. Click map objects to inspect and edit them; add objects from **Setup → Objects**. Editing clears results.
5. **Pin for scenario comparison**, change something and run again to compare.

Scenarios are saved in browser storage and can be imported and exported as JSON. Classic schema 2 is current and schema 1 files from v0.1 still import; regional scenarios use schema 3, search scenarios their own schema and planning problems schema 5. Use `?mode=coverage|disaster|search|operations|planning` to open a workspace directly. Appearance follows the system or can be set to light or dark.

See [Methodology](METHODOLOGY.md), [Data provenance](docs/DATA.md), [Performance](docs/PERFORMANCE.md), [Roadmap](ROADMAP.md), [Changelog](CHANGELOG.md), [Verification](docs/VERIFICATION.md) and [Third-party notices](public/THIRD_PARTY_NOTICES.txt).

## Known limitations

- Aircraft figures marked `public` were written from memory and are not re-verified; fuel burn, hoist, servicing and availability are assumptions. See [Data provenance](docs/DATA.md) and the aircraft editor.
- Planning costs, regional demand and candidate sites are illustrative; the planning workflow is a method demonstration, not a siting recommendation.
- Heuristic planning layouts carry no optimality proof; static travel times ignore wind and queueing; see the planning follow-ups in the [Roadmap](ROADMAP.md).
- Search strategies that partition the area ignore aircraft endurance.

- Medical-care probabilities, capacities, durations, facilities and fleet roles are illustrative assumptions with no clinical or operational basis. There is no mortality or deterioration model.
- The hazard layer is a static maximum envelope. Water does not move and does not block aircraft or facilities; facility dryness was checked only for the fictional case-study sites.
- Synthetic demand counts 2020 census residents only and has no empirical rescue or injury rates.
- Playback records are capped; very long runs animate aircraft only up to a stated minute. Large runs still need much memory, and phones and low-memory computers can fail on them.
- The run-time and memory estimate is rough. On two route-heavy test cases it gave 25 s and 14 s where one trial took 15 s and 18 s. Slower devices take longer. Cancel stops a run.
- Small operation batches are slower than in v0.1; see [Performance](docs/PERFORMANCE.md).
- Text contrast has not been formally measured, and screen readers and touch devices have not been tested.
- No terrain, airspace, weather forecast, crew duty limits, ground transport network or tsunami propagation.

## Licence

RescueSim is **source-available, not open-source**.

Copyright 2026 Petri Suurnäkki. From v0.2.1 it is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Copies must include those terms or their URL, and the `Required Notice:` line in [NOTICE](NOTICE).

- Noncommercial use, research and experimentation are permitted on the terms of the licence.
- The licence also treats use by educational institutions, public research, public safety or health, environmental protection, charitable and government organizations as noncommercial, regardless of their funding.
- It does not permit commercial use. Ask the copyright holder for separate permission.
- This is a summary; the licence text governs. Nothing in it makes the software fit for operational or medical use.

**Earlier versions.** v0.1.0 and v0.2.0 were published without a licence file, and the author granted no licence with them. Adopting this licence does not revoke or change any rights anyone already has in those versions, including those arising from GitHub's Terms of Service for public repositories.

**Third-party material** is not covered by this licence and keeps its own terms: the libraries listed in [Third-party notices](public/THIRD_PARTY_NOTICES.txt), development dependencies, the [hazard and census data](docs/DATA.md) in `public/data`, and OpenStreetMap map data and tiles ([copyright and licence](https://www.openstreetmap.org/copyright)).

## Publish to GitHub Pages

Publish only after explicit approval. A push to `main` type-checks, tests, builds and deploys.

- **Settings → Pages → Build and deployment → Source** must be **GitHub Actions**.
- The base path is taken from the Pages configuration; the local default `/rescueSim/` matches the repository name, including capitalization.
- Keep the original thesis PDF local; PDF files are ignored by git.

The workflow type-checks, tests, builds and deploys, using the project path reported by GitHub Pages. Pull requests run the checks and build only. [GitHub Pages publishing settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
