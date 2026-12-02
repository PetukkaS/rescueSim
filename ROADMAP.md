# Roadmap

- Add a separately labeled thesis baseline for independent random origins and destinations, with a reproducible comparison to the thesis's assumptions.
- Verify applicable APP-6 symbols and codes before offering them as an optional view. Keep civilian SAR symbols as the default.
- Identify and verify appropriate static hazard datasets, including license, CRS, scenario and provenance. Thesis Figure 3.1 is labeled Map Sheet 1. Sheet 5 provides detailed inundation and first-arrival mapping in the same Grays Harbor to northern Willapa Bay area. [Washington Geological Survey Map Series 2018-01, revised May 2018](https://www.graysharbor.us/Emergency%20Management/ger_ms2018-01_tsunami_hazard_maps_southwest_washington_pamphlet_revised.pdf)
- Extend from imported static hazard layers to precomputed, time-indexed inundation, depth and current frames from scientifically established offline solvers. Apply explicit exposure and demand assumptions, convert infrastructure availability to timestamped events, and feed those events into rescue simulation and playback.
- Evaluate land and maritime assets with their own movement and routing models.
