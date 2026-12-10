"""
Build the bundled southwest Washington hazard and population grid.

Usage:  python -I scripts/hazard/build_cascadia.py <cache directory> public/data/cascadia-sw-wa.json

Only the Python standard library is used. Responses are cached, so a rebuild from the same cache is
byte-identical. Delete the cache to fetch the current service data (which may be a newer version).
See docs/DATA.md for provenance, terms and assumptions.
"""
import datetime
import hashlib
import json
import math
import pathlib
import re
import sys
import time
import urllib.parse
import urllib.request

DNR = 'https://gis.dnr.wa.gov/site3/rest/services/Geology'
TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Tracts_Blocks/MapServer'
BLOCKS = 12          # "Census 2020 / Census Blocks"
EXTENT = 29          # "M9.0 Cascadia L1 Tsunami Inundation Extent"
ARRIVALS = 34        # "M9.0 Cascadia L1 Tsunami Arrival Times"
FLOWDEPTH = 4        # "M9.0 Cascadia Tsunami Flow Depth (ft)"
# Study area of the thesis, Appendix A.
SOUTH, NORTH, WEST, EAST = 46.644157, 47.099357, -124.279615, -123.728191
ROWS, COLS = 456, 368  # about 111 m x 114 m
BATCH = 400


def fetch(cache, url, params):
    body = urllib.parse.urlencode(params).encode()
    path = cache / (hashlib.sha256(url.encode() + b'?' + body).hexdigest()[:24] + '.json')
    if not path.exists():
        for attempt in range(5):
            try:
                request = urllib.request.Request(url, data=body, headers={'User-Agent': 'rescuesim-preprocess'})
                data = urllib.request.urlopen(request, timeout=300).read()
                parsed = json.loads(data)
                if 'error' in parsed:
                    raise RuntimeError(parsed['error'])
                path.write_bytes(data)
                break
            except Exception:
                if attempt == 4:
                    raise
                time.sleep(5 * (attempt + 1))
    return json.loads(path.read_bytes())


def lat_of(row):  # row 0 is the northern edge
    return NORTH - (row + .5) * (NORTH - SOUTH) / ROWS


def lon_of(col):
    return WEST + (col + .5) * (EAST - WEST) / COLS


def cells_inside(rings):
    """Cell indexes whose centre lies inside the polygon rings (even-odd rule), by scanline."""
    rows = {}
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            if y1 == y2:
                continue
            low, high = sorted((y1, y2))
            first = max(0, math.floor((NORTH - high) / (NORTH - SOUTH) * ROWS - .5))
            last = min(ROWS - 1, math.ceil((NORTH - low) / (NORTH - SOUTH) * ROWS - .5))
            for row in range(first, last + 1):
                y = lat_of(row)
                if low <= y < high:
                    rows.setdefault(row, []).append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
    result = []
    for row, crossings in rows.items():
        crossings.sort()
        for a, b in zip(crossings[::2], crossings[1::2]):
            first = max(0, math.ceil((a - WEST) / (EAST - WEST) * COLS - .5))
            last = min(COLS - 1, math.floor((b - WEST) / (EAST - WEST) * COLS - .5))
            result.extend(row * COLS + col for col in range(first, last + 1))
    return result


def rle(values):
    """[value, count, value, count, ...]"""
    result = []
    for value in values:
        if result and result[-2] == value:
            result[-1] += 1
        else:
            result += [value, 1]
    return result


def blocks(cache):
    features, offset = [], 0
    while True:
        page = fetch(cache, f'{TIGER}/{BLOCKS}/query', {
            'where': '1=1', 'geometry': f'{WEST},{SOUTH},{EAST},{NORTH}', 'geometryType': 'esriGeometryEnvelope',
            'inSR': 4326, 'outSR': 4326, 'outFields': 'GEOID,POP100,AREALAND,AREAWATER,INTPTLAT,INTPTLON',
            'orderByFields': 'GEOID', 'resultOffset': offset, 'resultRecordCount': 1000,
            'geometryPrecision': 6, 'f': 'json'})
        features += page['features']
        offset += len(page['features'])
        print('blocks', offset, flush=True)
        if not page.get('exceededTransferLimit') or not page['features']:
            return features


def main(cache_dir, out):
    cache = pathlib.Path(cache_dir)
    cache.mkdir(parents=True, exist_ok=True)

    land = bytearray(ROWS * COLS)
    people = [0.0] * (ROWS * COLS)
    resident_total = 0.0
    for feature in blocks(cache):
        a = feature['attributes']
        if not a['AREALAND']:
            continue
        cells = cells_inside(feature['geometry']['rings'])
        for cell in cells:
            land[cell] = 1
        population = a['POP100'] or 0
        if not population:
            continue
        inside = len(cells)
        if not inside:  # Block smaller than a cell: use its interior point.
            lat, lon = float(a['INTPTLAT']), float(a['INTPTLON'])
            if not (SOUTH < lat < NORTH and WEST < lon < EAST):
                continue
            cells = [int((NORTH - lat) / (NORTH - SOUTH) * ROWS) * COLS + int((lon - WEST) / (EAST - WEST) * COLS)]
            land[cells[0]] = 1
        else:
            # A block cut by the study edge keeps only the share of its area that is inside.
            full = sum(abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]))) / 2
                       * (1 if signed(r) < 0 else -1) for r in feature['geometry']['rings'])
            expected = abs(full) / ((EAST - WEST) / COLS * (NORTH - SOUTH) / ROWS)
            population *= min(1, inside / expected) if expected else 1
        # Residents are spread evenly over the block, including any water part of the block.
        for cell in cells:
            people[cell] += population / len(cells)
        resident_total += population

    extent = fetch(cache, f'{DNR}/Tsunami_Hazard/MapServer/{EXTENT}/query', {
        'where': '1=1', 'geometry': f'{WEST},{SOUTH},{EAST},{NORTH}', 'geometryType': 'esriGeometryEnvelope',
        'inSR': 4326, 'outSR': 4326, 'maxAllowableOffset': 0.0001, 'geometryPrecision': 6,
        'returnGeometry': 'true', 'f': 'json'})
    assert not extent.get('exceededTransferLimit')
    flooded = set()
    for feature in extent['features']:
        flooded.update(cells_inside(feature['geometry']['rings']))
    wanted = sorted(cell for cell in flooded if land[cell])
    print('extent features', len(extent['features']), 'land cells in extent', len(wanted), flush=True)

    depth = [0] * (ROWS * COLS)
    for start in range(0, len(wanted), BATCH):
        batch = wanted[start:start + BATCH]
        points = [[round(lon_of(c % COLS), 6), round(lat_of(c // COLS), 6)] for c in batch]
        reply = fetch(cache, f'{DNR}/Tsunami_Hazard_Rasters/MapServer/identify', {
            'geometry': json.dumps({'points': points}), 'geometryType': 'esriGeometryMultipoint', 'sr': 4326,
            'layers': f'all:{FLOWDEPTH}', 'tolerance': 0, 'mapExtent': f'{WEST},{SOUTH},{EAST},{NORTH}',
            'imageDisplay': '2048,2048,96', 'returnGeometry': 'true', 'f': 'json'})
        results = reply['results']
        assert len(results) == len(batch), 'identify returned a different number of points'
        for cell, point, result in zip(batch, points, results):
            assert abs(result['geometry']['x'] - point[0]) < 1e-3 and abs(result['geometry']['y'] - point[1]) < 1e-3
            value = result['attributes']['Stretch.Pixel Value']
            if value != 'NoData' and float(value) > 0:
                depth[cell] = max(1, min(60, round(float(value))))
        if start // BATCH % 20 == 0:
            print('depth', start + len(batch), '/', len(wanted), flush=True)

    minutes = lambda text: sum(int(n) * (60 if unit.startswith('h') else 1)
                               for n, unit in re.findall(r'(\d+)\s*(hr|h|min)', text))
    arrivals = fetch(cache, f'{DNR}/Tsunami_Hazard/MapServer/{ARRIVALS}/query', {
        'where': '1=1', 'geometry': f'{WEST},{SOUTH},{EAST},{NORTH}', 'geometryType': 'esriGeometryEnvelope',
        'inSR': 4326, 'outSR': 4326, 'outFields': 'MAX_AMPLITUDE_FT,INUNDATING_WAVE_ARRIVAL_TIME,LOCATION,LATITUDE,LONGITUDE',
        'returnGeometry': 'false', 'f': 'json'})
    version = fetch(cache, f'{DNR}/Tsunami_Hazard_Rasters/MapServer', {'f': 'json'})['copyrightText']
    retrieved = cache / 'retrieved.txt'
    if not retrieved.exists():
        retrieved.write_text(datetime.date.today().isoformat())

    exposed = sum(p for p, d in zip(people, depth) if d)
    result = {
        'id': 'cascadia-sw-wa',
        'name': 'Cascadia M9.0 (L1) tsunami, southwest Washington',
        'provenance': {
            'retrieved': retrieved.read_text().strip(),
            'hazard': ' '.join(version.split()),
            'hazardLayers': ['M9.0 Cascadia L1 Tsunami Inundation Extent', 'M9.0 Cascadia Tsunami Flow Depth (ft)',
                             'M9.0 Cascadia L1 Tsunami Arrival Times'],
            'hazardSource': 'https://gis.dnr.wa.gov/site3/rest/services/Geology/Tsunami_Hazard/MapServer',
            'population': 'U.S. Census Bureau, 2020 Census blocks (POP100), TIGERweb',
            'populationSource': TIGER,
            'sourceCrs': 'Hazard data: NAD83(HARN) Washington State Plane South, US feet (EPSG:2927); '
                         'queried from the service in WGS84 (EPSG:4326). Raster service CRS: EPSG:3857.',
            'crs': 'EPSG:4326 (WGS84 latitude/longitude), cell centres',
            'processing': 'Flow depth sampled at cell centres, clipped to the inundation extent and to census land '
                          'blocks, rounded to whole feet (1-60). Residents spread evenly over each block.',
            'notice': 'Derived, resampled extract. Not an official tsunami map; not for evacuation or safety decisions.',
        },
        'bounds': {'south': SOUTH, 'north': NORTH, 'west': WEST, 'east': EAST},
        'rows': ROWS, 'cols': COLS, 'unit': 'ft',
        'intensity': rle(depth),
        'population': rle(round(p, 2) for p in people),
        'arrivals': sorted(({
            'name': f['attributes']['LOCATION'], 'lat': f['attributes']['LATITUDE'], 'lon': f['attributes']['LONGITUDE'],
            'minutes': minutes(f['attributes']['INUNDATING_WAVE_ARRIVAL_TIME']),
            'amplitudeFt': f['attributes']['MAX_AMPLITUDE_FT'],
        } for f in arrivals['features']), key=lambda a: a['name']),
    }
    pathlib.Path(out).parent.mkdir(parents=True, exist_ok=True)
    pathlib.Path(out).write_text(json.dumps(result, separators=(',', ':')) + '\n', encoding='utf-8', newline='\n')
    print('inundated land cells', sum(1 for d in depth if d), 'residents in grid', round(sum(people)),
          'residents in inundated cells', round(exposed), 'bytes', pathlib.Path(out).stat().st_size)


def signed(ring):
    """Twice the signed area. Esri outer rings are clockwise (negative)."""
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]))


if __name__ == '__main__':
    main(*sys.argv[1:])
