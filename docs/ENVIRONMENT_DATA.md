# Environmental data and provenance

Every environmental value in RescueSim carries a kind: **measured**, **forecast**, **reanalysis** or **synthetic**. Uniform values, zones and keyframes the user types are synthetic. A gridded field states its kind in `source.kind`; the import check rejects a field without one, and the interface shows the kind next to the dataset. Real data are never replaced by synthetic data without a visible change: removing a dataset returns to the user's own uniform conditions and says so.

## Bundled datasets

| File | Source | Content | Kind |
|---|---|---|---|
| `public/data/env/baltic-gfs-20261201.json` | NOAA NCEP Global Forecast System, 0.25 degree, AWS Open Data bucket `noaa-gfs-bdp-pds`, `gfs.20261201/00` | 10 m wind, 2 m temperature, surface visibility, cloud ceiling, precipitation rate; 22 x 8 nodes at 0.5 degrees over 57.5 to 61.0 N, 17.0 to 27.5 E; 9 frames, hours 0 to 48 every 6 h | forecast (hour 0 is the model analysis) |
| `public/data/env/cascadia-gfs-20261201.json` | same cycle | same variables; 7 x 8 nodes over 44.5 to 48.0 N, 125 to 122 W | forecast |

- **Acquired:** 11 December 2026, by `scripts/data/fetch-gfs.py` (range requests for only the needed GRIB2 messages; no credentials).
- **Processing:** cropped, thinned to every second 0.25 degree node, units converted (m/s to knots, K to C, m to km, m to ft, kg m-2 s-1 to mm/h), cloud ceilings capped at 12000 ft and missing ceilings (no cloud base) set to that cap, no interpolation. The application interpolates bilinearly in space and linearly in time at run time.
- **Reproduce:** the command is in the script header. The bucket keeps earlier cycles, so the same files can be regenerated.
- **Licence and redistribution:** NOAA model output is distributed as open data through the AWS Open Data programme. That statement is recorded from general knowledge and was **not verified against the current terms in this session**; confirm the dataset page and NOAA's data-use policy before redistributing the files outside this repository. Attribution: "NOAA/NCEP Global Forecast System, via the NOAA Open Data Dissemination programme on AWS".
- **Limits:** a global forecast model at 0.25 degrees (thinned to 0.5) cannot resolve coastal or archipelago wind, fog banks or local icing. Visibility is capped by the model near 24 km. The cloud ceiling is a model diagnostic. Precipitation is an instantaneous model rate. Winter (December) conditions; these are not the conditions of any scenario's fictional date unless the scenario start is set to the dataset (loading a dataset does this).
- **Not an observation or a reanalysis.** A historical reanalysis (ERA5) and observations were not obtained; see below.

## Sources investigated and not bundled

| Source | Status |
|---|---|
| Finnish Meteorological Institute open data (observations, HARMONIE) | Not reachable from the build environment (network allow list); no file bundled. The `GridField` format accepts it; write a converter against `scripts/data/fetch-gfs.py`'s output layout. |
| Copernicus Climate Data Store (ERA5 reanalysis) | Requires a free account and API key, so it cannot be a bundled, credential-free example. Acquisition is left to the user; the field kind would be `reanalysis`. |
| Copernicus Marine Service (currents, sea state) | Requires registration. Water currents and sea state therefore have **no real dataset** in this release; they are synthetic uniform values, zones or fields. |
| NOAA (GFS) | Bundled as above. NOAA WaveWatch III sea state and HYCOM/RTOFS currents are possible future inputs. |
| Terrain | No elevation dataset is bundled. The terrain grid and elevation limits are implemented and tested with synthetic grids. |

## What the synthetic examples are

`baltic-environment` (regional scenario) uses a synthetic moving gale front, an assumed icing region and an assumed restricted polygon. Its field is labelled `synthetic`. It exists to exercise interpolation, envelope limits and detour routing, not to describe weather.

## Icing

The icing index is illustrative: by default 1 where the temperature is between -15 and +2 C and the ceiling is below 5000 ft or visibility below 8 km, otherwise 0; zones and fields can set any value from 0 to 1. Aircraft profiles carry `maxIcingRisk` (default: `icingCapable ? 1 : 0`). There is no ice accretion, aerodynamic degradation or certification model. The interface (`maxIcingRisk` and `icingRisk`) is where a more detailed model would plug in.
