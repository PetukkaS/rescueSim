# Methodology

## Thesis and scenario provenance

Petri Suurnäkki, *Principles, Concepts and Paradigms to Control Uncertainty, Integrity, and Adaptability in Command and Control Systems*, University of Helsinki, 27 May 2025, §3.1.1–3.1.2, Figures 3.1–3.3 and Appendices A/B.

The thesis samples origin and destination bases independently, applies a uniform speed multiplier and integer base delays, and compares one base, additional bases, local fuel staging and additional Portland facilities. RescueSim uses feasible dispatch from modeled aircraft, distinct destinations, normalized fuel with reserve and post-delivery recovery, and a finite-fleet option. The maps use cell values, without interpolating across cells. Numerical replication has not been established.

Cascadia uses the Appendix A study bounds and Appendix B coordinates for the Coast Guard station, National Guard base and Tacoma destination as historical model inputs. The local fuel point, second destination, fleet assignments and group locations and counts are illustrative. Flood rescue in Finland is entirely fictional. Generated demo sites are synthetic and may be on land or water. The HH-60J example retains the thesis's 140 kt cruise, 300 NM nominal range and 15 min turnaround. Other performance, capacity and service values are illustrative.

## Route, resources and events

Positions are WGS84 latitude/longitude. Flight distance uses spherical great circles with a mean Earth radius of 6,371.0088 km. One nautical mile is 1.852 km. Aircraft start full, including those at bases without refueling. Flight consumes the leg distance divided by nominal tank range. Pickup consumes fixed nominal cruise-equivalent fuel for its duration. Wind changes cruise time only. Fuel always stays at or above the configured reserve. Refueling takes time and restores a full tank at a configured fuel point. Refueling and evacuation capacity are unlimited.

The planner searches direct or one-stop paths separately before pickup and while carrying people, plus a direct post-delivery flight to a fuel location. The aircraft becomes available there after refueling. Plans minimize predicted pickup arrival, then delivery time, then aircraft-ready time. Destination and fuel-point identifiers break remaining ties through stable enumeration. Service times use expected delay and cruise time uses the expected reciprocal speed factor. Dispatch selects the feasible aircraft/site pair with the earliest predicted pickup arrival (then aircraft/site order) or draws a feasible pair uniformly. Both repeat greedily without optimizing the entire fleet. The horizon censors outcomes and is not dispatch lookahead.

Every sortie draws one uniform speed multiplier and one discrete uniform delay. The delay applies at preparation and each refuel of that sortie. Seeds derive separate dispatch and aircraft/sortie streams per trial. Changing policy can change assignment sequence, so the comparison uses common settings and seed without assuming that all missions have matched draws. Operation processes due events in stable fleet order and settles events at the horizon, then preserves waiting, reserved and onboard people if the run ends there.

## Reading the results

Coverage simulates a hypothetical independent sortie at each cell center. Response is arrival at the rescue site, pickup is completion of site service, evacuation is completion of unloading, and aircraft-ready includes landing and final refueling. Probability divides deliveries by all trials, including infeasible and horizon failures. Time distributions use delivered trials, so mean ready time can exceed the horizon. Gridwise completion aggregates weight every latitude/longitude cell equally.

Operation completion means all people are delivered by the horizon. The run can continue for recovery, so a horizon stop can coexist with complete delivery. No-feasible-assignment stops once there is unfinished demand and no aircraft activity or feasible dispatch. Incomplete runs have no completion time and contribute to unresolved demand and probability denominators. Quantiles interpolate linearly over sorted observations with index `(n - 1) × p`. Aircraft utilization is time assigned divided by the recorded run length. Playback follows traced events and great-circle flight segments. It uses the first trial per policy.

The model uses fixed demand and generic aircraft, without terrain routing, weather forecasts, medical outcome modeling, real hazard layers or operational assurance. For data and license credits see [Third-party notices](public/THIRD_PARTY_NOTICES.txt).
