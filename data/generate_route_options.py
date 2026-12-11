"""Illustrative route options per section (for the AI assistant and the map).

For each section line we draw two alternative corridors (shifted about 2.5 km either side, joining the
same start and end points) and score all three against the map layers:
  REAL      protected sites crossed / within 500 m (Natural England), households within 2 km (ONS Census 2021)
  FICTIONAL objection rate, survey refusals near the line (from the made-up zone data), cost and time impact
Routes are illustrative only, not real alignments.
Run: python data/generate_route_options.py   (needs shapely, pyproj)
"""
import json, math, os
from shapely.geometry import shape, LineString, mapping
from shapely.ops import transform
from pyproj import Transformer

HERE = os.path.dirname(os.path.abspath(__file__))
to_m = Transformer.from_crs(4326, 27700, always_xy=True).transform
to_ll = Transformer.from_crs(27700, 4326, always_xy=True).transform
data = json.load(open(os.path.join(HERE, 'data.json')))
zones = [(shape(f['geometry']), f['properties']) for f in json.load(open(os.path.join(HERE, 'gis_zones.geojson')))['features']]
zones = [(transform(to_m, g).buffer(0), p) for g, p in zones]
sites = [(transform(to_m, shape(f['geometry'])).buffer(0), f['properties']) for f in json.load(open(os.path.join(HERE, 'protected_sites_map.geojson')))['features']]
SHIFT = 2500  # metres

def bend(line, side):
    """Shift the middle of the line sideways, tapering to zero at both ends (same start and end)."""
    L = line.length
    pts = [line.interpolate(d) for d in [i * L / 40 for i in range(41)]]
    out = []
    for i, p in enumerate(pts):
        a, b = pts[max(i - 1, 0)], pts[min(i + 1, 40)]
        dx, dy = b.x - a.x, b.y - a.y
        n = math.hypot(dx, dy) or 1
        w = math.sin(math.pi * i / 40) ** 0.6
        out.append((p.x - dy / n * SHIFT * side * w, p.y + dx / n * SHIFT * side * w))
    return LineString(out)

def score(line):
    near = line.buffer(2000)
    hh = sum(p['households'] * (g.intersection(near).area / g.area) for g, p in zones if g.intersects(near))
    z = [(p, g.intersection(line.buffer(500)).area) for g, p in zones if g.intersects(line.buffer(500))]
    wsum = sum(a for _, a in z) or 1
    obj = sum(p['objection_rate_pct'] * a for p, a in z) / wsum
    refused = sum(a for p, a in z if p['land_access'] == 'Refused') / wsum * 100
    crossed = sorted({p['name'] + ('' if p['type'].split('(')[-1].rstrip(')') in p['name'] else ' (' + p['type'].split('(')[-1].rstrip(')') + ')') for g, p in sites if g.intersects(line)})
    close = sorted({p['name'] for g, p in sites if g.distance(line) < 500} - {p['name'] for g, p in sites if g.intersects(line)})
    survey = sum(p['survey_complete_pct'] * a for p, a in z) / wsum
    high_env = sum(1 for p, _ in z if (p.get('env_sensitivity') or 0) >= 4)
    intl = sum(1 for c in crossed if any(t in c for t in ('SAC', 'SPA', 'Ramsar')))
    return dict(length_km=round(line.length / 1000, 1), protected_sites_crossed=crossed, protected_sites_within_500m=close,
                international_sites_crossed=intl, households_within_2km=int(round(hh, -1)),
                objection_rate_pct=round(obj, 1), refused_access_share_pct=round(refused),
                areas_within_500m=len(z), high_env_areas_within_500m=high_env, survey_complete_pct=round(survey))

out = {}
for s in data['sections']:
    if s['geometry']['type'] != 'LineString':
        continue
    cur = transform(to_m, shape(s['geometry']))
    opts = [('Current', cur), ('West / inland shift', bend(cur, 1)), ('East / seaward shift', bend(cur, -1))]
    # name by actual direction: positive side = left of travel direction
    res = []
    base = None
    for name, ln in opts:
        sc = score(ln)
        if base is None:
            base = sc
        extra_km = sc['length_km'] - base['length_km']
        # FICTIONAL planning estimates: re-survey and redesign of the changed corridor, plus extra length
        redesign = 0 if name == 'Current' else round(0.06 * s['allowance_gbpk'] + 25 * max(extra_km, 0))
        delay = 0 if name == 'Current' else int(round(90 + 6 * max(extra_km, 0)))
        sc.update(option=name, feed_cost_change_gbpk=redesign, programme_change_days=delay,
                  geometry=mapping(transform(to_ll, ln.simplify(30))))
        res.append(sc)
    # name each option by the compass direction it moves away from the current route
    def mid(r):
        c = r['geometry']['coordinates']; return sum(x for x, _ in c) / len(c), sum(y for _, y in c) / len(c)
    (x0, y0) = mid(res[0])
    for i, r in enumerate(res[1:], 1):
        x, y = mid(r)
        ang = math.degrees(math.atan2(y - y0, (x - x0) * math.cos(math.radians(y0)))) % 360
        d = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'][int((ang + 22.5) // 45) % 8]
        r['option'] = f'Option {i}: shift {d} (~2.5 km)'
    res[0]['option'] = 'Current route'
    out[s['id']] = res
    print(s['id'], [(r['option'], len(r['protected_sites_crossed']), r['households_within_2km'], r['objection_rate_pct'], r['refused_access_share_pct']) for r in res])

for r in out.values():
    for o in r:
        o['geometry']['coordinates'] = [[round(x, 5), round(y, 5)] for x, y in o['geometry']['coordinates']]
json.dump({'note': 'Illustrative route options, not real alignments. Sites and households REAL; objection, refusals, cost and time FICTIONAL.', 'sections': out},
          open(os.path.join(HERE, 'route_options.json'), 'w'), separators=(',', ':'))
