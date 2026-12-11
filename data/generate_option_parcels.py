"""Land parcels along the alternative route options, for the map.

Input: data/route_option_parcels_raw.geojson (REAL HM Land Registry INSPIRE parcels within 150 m of each
alternative corridor; made by: python data/fetch_parcels.py --options).
Adds a FICTIONAL survey-access status per parcel (seeded, using each option's refused-access share) and writes
one small file per section: data/route_parcels/S1.geojson ... (loaded only when that section's options are shown).
"""
import json, os, random, hashlib

HERE = os.path.dirname(os.path.abspath(__file__))
raw = json.load(open(os.path.join(HERE, 'route_option_parcels_raw.geojson')))
opts = json.load(open(os.path.join(HERE, 'route_options.json')))['sections']
os.makedirs(os.path.join(HERE, 'route_parcels'), exist_ok=True)
by = {}
for f in raw['features']:
    sid, i = f['properties']['section_id'].split(':')
    i = int(i)
    refused = opts[sid][i]['refused_access_share_pct'] / 100
    seed = int(hashlib.md5(str(f['properties']['inspire_id']).encode()).hexdigest()[:8], 16)
    r = random.Random(seed).random()
    a = 'Refused' if r < refused else 'Pending' if r < refused + 0.28 else 'Unknown' if r < refused + 0.36 else 'Granted'
    g = f['geometry']
    g = {'type': 'Polygon', 'coordinates': [[[round(x, 5), round(y, 5)] for x, y in ring] for ring in g['coordinates'][:1]]}
    by.setdefault(sid, []).append({'type': 'Feature', 'properties': {'o': i, 'a': a}, 'geometry': g})
for sid, feats in by.items():
    json.dump({'type': 'FeatureCollection', 'note': 'Parcels REAL (HM Land Registry INSPIRE, Crown copyright); access status FICTIONAL', 'features': feats},
              open(os.path.join(HERE, 'route_parcels', sid + '.geojson'), 'w'), separators=(',', ':'))
    print(sid, len(feats), os.path.getsize(os.path.join(HERE, 'route_parcels', sid + '.geojson')) // 1024, 'KB')
