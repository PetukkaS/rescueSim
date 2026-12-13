# Data provenance

One hazard dataset is bundled: [`public/data/cascadia-sw-wa.json`](../public/data/cascadia-sw-wa.json). It is a **derived, resampled extract** for demonstrating the simulation. It is not an official tsunami map and must not be used for evacuation, planning or safety decisions. Official maps and guidance: [Washington tsunami information](https://dnr.wa.gov/wa-tdz).

## Hazard

- **Source:** Washington Geological Survey, 2026, *Tsunami hazard — GIS data*: Washington Geological Survey Digital Data Series 22, version 2.3, July 2026. [Service](https://gis.dnr.wa.gov/site3/rest/services/Geology/Tsunami_Hazard/MapServer), [download](https://fortress.wa.gov/dnr/geologydata/publications/data_download/ger_portal_tsunami_hazard.zip) (2.25 GB).
- **Version note:** the service metadata read on 10 December 2026 says version 2.3 (July 2026), while the README and polygon metadata in the downloadable archive say 2.4 (October 2026). The bundled grid was queried from the service.
- **Scenario:** magnitude 9.0 Cascadia subduction zone earthquake, the "L1" source of Witter and others (2011).
- **Layers used:** inundation extent (polygons), flow depth in feet (raster) and first arrival times (points).
- **Source CRS:** NAD83(HARN) Washington State Plane South, US feet (EPSG:2927); the raster service uses EPSG:3857. Both were queried in WGS84 (EPSG:4326).
- **Relation to the thesis:** the thesis cites Eungard and others (2018), *Tsunami Hazard Maps of Southwest Washington*, Map Series 2018-01. This dataset is a later release from the same survey, not the thesis's figure.

## Population

U.S. Census Bureau, 2020 Census blocks with total population (`POP100`), from [TIGERweb](https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Tracts_Blocks/MapServer). Works of the U.S. federal government are not subject to copyright in the United States (17 U.S.C. §105). This product is not endorsed or certified by the Census Bureau.

## Regional, search and planning scenarios (v0.3 to v0.6)

These scenarios bundle **no external dataset**. Base, hospital, airport and fuel-stop coordinates, and candidate towns in the planning case, are approximate positions of real places written from general knowledge and not checked against a survey or the operators' publications. Spatial demand weights for Finland are rounded population-like numbers, not statistics. Aircraft marked `public` in the library carry cruise, fuel and capacity figures recalled from memory and **not re-verified**; fuel burn, hoist, servicing and availability figures are assumptions. Every fleet, crew, shift, demand rate, search scenario and cost is invented. None of it describes a real organisation. The thesis-derived HH-60 profile follows the thesis parameters. Basemap tiles come from OpenStreetMap and are not bundled.

## Coastlines (v0.9.0)

`public/data/geo/land-baltic.json` and `land-cascadia.json` are the Natural Earth 10 m land polygons (public domain, https://www.naturalearthdata.com/about/terms-of-use/) clipped to the study boxes and simplified with a 1.2 to 1.5 km tolerance (Douglas-Peucker, shape-preserving). Source file: `ne_10m_land.geojson` from the nvkelso/natural-earth-vector repository, fetched 12 December 2026. Rings are stored as [latitude, longitude]. They are a planning aid for vessel routing, not nautical charts: islands smaller than the tolerance can disappear and narrow straits can close or open. The clipping box edges are artificial boundaries of the land polygons.

## Terms of use

The Washington Geological Survey data are distributed with disclaimers of warranty and limitation of liability; use is at your own risk. **No explicit open-data or redistribution licence was found** on the pages and metadata reviewed. The extract is redistributed here with attribution for noncommercial research and demonstration. It is third-party material: the RescueSim licence does not cover it. Anyone reusing it should check terms with the Survey (geology@dnr.wa.gov). It will be removed or replaced at the Survey's request.

## Preprocessing

```sh
python -I scripts/hazard/build_cascadia.py <cache directory> public/data/cascadia-sw-wa.json
```

Only the Python standard library is used. Service responses are cached, so a rebuild from the same cache is byte-identical. A rebuild with an empty cache fetches whatever version the services then provide. The cache is not part of the repository.

| Step | Choice |
|---|---|
| Study area | Thesis Appendix A bounds: 46.644157–47.099357° N, 124.279615–123.728191° W |
| Grid | 456 rows × 368 columns, about 111 m × 114 m, WGS84, values at cell centres, row 0 north |
| Intensity | Flow depth at the cell centre, kept only inside both the inundation extent and a census land block, rounded to whole feet from 1 to 60 |
| Why clipped to land | Offshore raster cells hold water depth, not flooding |
| Population | Each block's residents spread evenly over the cells whose centres it contains |
| Arrivals | Four published points: Westport 25 min, Toke Point 30 min, South Bend 55 min, Aberdeen 60 min |
| Storage | Run-length encoded integers |

Resulting grid: 17,987 inundated land cells, 47,575 residents in the grid and 31,476 residents in inundated cells.

## What the extract does not show

- A maximum envelope of one modelled scenario. There is no time series of inundation.
- Resampling to about 110 m removes narrow channels, structures and local high ground, and depths above 60 ft are capped.
- Residents are counted where they are registered. Visitors, workers, time of day, warning response and self-evacuation are ignored.
- Even spreading within a block puts some residents on parts of the block where nobody lives.

## Importing your own hazard

**Setup → Hazard** accepts WGS84 GeoJSON polygons (`properties.intensity` or `properties.depth`; Point features with `properties.population` add residents) or an ESRI ASCII grid in degrees. Files stay in the browser. Reproject projected data first. Imported layers are not stored with a saved scenario: the generated demand is, the layer is not.

## Thesis figure digitization

[`scripts/benchmark/thesis-figures.json`](../scripts/benchmark/thesis-figures.json) holds 200 sampled values per panel of thesis Figure 3.2, read from the figure's colour scale. Only these numbers are in the repository; the thesis is not. Run `npm run benchmark:thesis` to compare them with the ported methods.

Environmental (weather) data and their provenance are described in [ENVIRONMENT_DATA.md](ENVIRONMENT_DATA.md).
