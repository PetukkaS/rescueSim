#!/usr/bin/env python3
"""
Reproducible preprocessing: NOAA GFS 0.25 degree output from the AWS Open Data bucket `noaa-gfs-bdp-pds` -> compact RescueSim GridField JSON.

No credentials are needed. Requires Python 3 with numpy and eccodes (pip install numpy ecmwflibs eccodes).

  python3 scripts/data/fetch-gfs.py --region baltic --bounds 57.2 61.2 17 27.8 --date 20261201 --cycle 00 --hours 0 48 6 --out public/data/env/baltic-gfs-20261201.json

For each forecast hour the script reads the bucket's .idx file, fetches only the needed GRIB2 messages with HTTP range requests, crops
to the bounds, thins to every `--stride`-th node (default 2, so 0.5 degrees), converts units and writes one JSON file. Messages used:
UGRD/VGRD 10 m (m/s -> knots), TMP 2 m (K -> C), VIS surface (m -> km), HGT cloud ceiling (m -> ft; missing = no ceiling, and all values capped at 12000 ft),
PRATE surface (kg m-2 s-1 -> mm/h). The product is model output, not an observation: it is labelled `forecast` (hour 0 is the model analysis).
Nothing is interpolated in time or space here; the application interpolates. Set SSL_CERT_FILE if your network needs a custom CA bundle.
"""
import argparse, json, sys, urllib.request, tempfile, os
import numpy as np
import eccodes

BUCKET = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com'
WANT = {  # idx key -> (field name, converter)
    'UGRD:10 m above ground': ('u', lambda v: v * 1.943844),
    'VGRD:10 m above ground': ('v', lambda v: v * 1.943844),
    'TMP:2 m above ground': ('temperatureC', lambda v: v - 273.15),
    'VIS:surface': ('visibilityKm', lambda v: v / 1000.0),
    'HGT:cloud ceiling': ('ceilingFt', lambda v: v * 3.28084),
    'PRATE:surface': ('precipitationMmH', lambda v: v * 3600.0),
}

def get(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--region', required=True)
    ap.add_argument('--bounds', nargs=4, type=float, required=True, metavar=('SOUTH', 'NORTH', 'WEST', 'EAST'))
    ap.add_argument('--date', required=True); ap.add_argument('--cycle', default='00')
    ap.add_argument('--hours', nargs=3, type=int, default=[0, 48, 6], metavar=('FIRST', 'LAST', 'STEP'))
    ap.add_argument('--stride', type=int, default=2); ap.add_argument('--out', required=True)
    a = ap.parse_args()
    south, north, west, east = a.bounds
    frames, grid = [], None
    for hour in range(a.hours[0], a.hours[1] + 1, a.hours[2]):
        base = f'{BUCKET}/gfs.{a.date}/{a.cycle}/atmos/gfs.t{a.cycle}z.pgrb2.0p25.f{hour:03d}'
        idx = get(base + '.idx').decode().strip().split('\n')
        rows = [l.split(':') for l in idx]
        values = {}
        for i, row in enumerate(rows):
            key = f'{row[3]}:{row[4]}'
            # Instantaneous fields only: skip time-averaged and accumulated variants of the same variable.
            if key not in WANT or 'ave' in row[5] or 'acc' in row[5]: continue
            start = int(row[1]); end = int(rows[i + 1][1]) - 1 if i + 1 < len(rows) else ''
            blob = get(base, {'Range': f'bytes={start}-{end}'})
            with tempfile.NamedTemporaryFile(delete=False) as t: t.write(blob); name = t.name
            with open(name, 'rb') as f:
                msg = eccodes.codes_grib_new_from_file(f)
                ni, nj = eccodes.codes_get(msg, 'Ni'), eccodes.codes_get(msg, 'Nj')
                missing = eccodes.codes_get(msg, 'missingValue')
                v = eccodes.codes_get_array(msg, 'values').reshape(nj, ni)
                lat = eccodes.codes_get_array(msg, 'latitudes').reshape(nj, ni)[:, 0]
                lon = eccodes.codes_get_array(msg, 'longitudes').reshape(nj, ni)[0, :]
                eccodes.codes_release(msg)
            os.unlink(name)
            lon = np.where(lon > 180, lon - 360, lon)
            li = np.where((lat >= south - 1e-6) & (lat <= north + 1e-6))[0]
            lj = np.where((lon >= west - 1e-6) & (lon <= east + 1e-6))[0]
            li, lj = li[::a.stride], lj[::a.stride]
            sub = v[np.ix_(li, lj)].astype(float)
            sub = np.where(sub == missing, np.nan, sub)
            if key.startswith('HGT:cloud ceiling'): sub = np.where(np.isnan(sub), 12000 / 3.28084, sub)
            sub = WANT[key][1](sub)
            if key.startswith('HGT:cloud ceiling'): sub = np.minimum(sub, 12000.0)  # ceilings above 12000 ft are not operationally relevant here
            order = np.argsort(lat[li])  # south first
            if grid is None: grid = dict(south=float(lat[li][order][0]), north=float(lat[li][order][-1]), west=float(lon[lj][0]), east=float(lon[lj][-1]), nx=len(lj), ny=len(li))
            values[WANT[key][0]] = sub[order].reshape(-1)
        need = {'u', 'v', 'temperatureC'}
        if not need <= set(values): sys.exit(f'hour {hour}: missing {need - set(values)}')
        vals = {'windEastKn': [round(float(x), 2) for x in values['u']], 'windNorthKn': [round(float(x), 2) for x in values['v']],
                'temperatureC': [round(float(x), 2) for x in values['temperatureC']]}
        for name in ('visibilityKm', 'ceilingFt', 'precipitationMmH'):
            if name in values: vals[name] = [round(float(max(0.0, x)), 2) if not np.isnan(x) else 0.0 for x in values[name]]
        frames.append({'minute': hour * 60, 'values': vals})
        print('hour', hour, 'ok', sorted(vals), file=sys.stderr)
    out = {'id': f'gfs-{a.region}-{a.date}{a.cycle}', 'name': f'NOAA GFS {a.date} {a.cycle}Z ({a.region})',
           'source': {'kind': 'forecast', 'provider': 'NOAA NCEP', 'dataset': f'GFS 0.25 degree, AWS Open Data bucket noaa-gfs-bdp-pds, gfs.{a.date}/{a.cycle}',
                      'issued': f'{a.date[:4]}-{a.date[4:6]}-{a.date[6:]}T{a.cycle}:00:00Z', 'resolution': f'{0.25 * a.stride} degrees, {a.hours[2]} h frames',
                      'units': 'knots (wind components toward east and north), C, km, ft, mm/h',
                      'processing': 'scripts/data/fetch-gfs.py: range-fetched GRIB2 messages, cropped, thinned, unit-converted, no interpolation',
                      'licence': 'NOAA open data; see docs/ENVIRONMENT_DATA.md for the redistribution statement and its verification status',
                      'note': 'Model output. Hour 0 is the model analysis. Not an observation.'},
           'bounds': {k: grid[k] for k in ('south', 'north', 'west', 'east')}, 'nx': grid['nx'], 'ny': grid['ny'], 'frames': frames}
    json.dump(out, open(a.out, 'w'), separators=(',', ':'))
    print('wrote', a.out, os.path.getsize(a.out), 'bytes', file=sys.stderr)

if __name__ == '__main__': main()
