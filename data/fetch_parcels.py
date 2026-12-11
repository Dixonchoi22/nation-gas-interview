"""Download REAL land parcel boundaries near the illustrative routes.

Source: HM Land Registry INSPIRE Index Polygons (registered freehold land, England and Wales),
https://use-land-property-data.service.gov.uk/datasets/inspire  (Open Government Licence).
Attribution (required): This information is subject to Crown copyright and database rights 2026
and is reproduced with the permission of HM Land Registry. The polygons (including the associated
geometry, namely x, y co-ordinates) are subject to Crown copyright and database rights 2026
Ordnance Survey 100026316.

The polygons show the indicative extent of each freehold title, NOT ownership. Owner names are
not in this dataset. Keeps parcels within CORRIDOR_M metres of the illustrative routes and writes
data/parcels_real.geojson (WGS84). Each local authority file is downloaded, filtered and deleted.

Run: python3 data/fetch_parcels.py   (needs shapely, pyproj; network access to
use-land-property-data.service.gov.uk and its download bucket)
"""
import http.cookiejar
import io
import json
import re
import tempfile
import urllib.request
import sys
import zipfile
from pathlib import Path

import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Polygon, mapping
from shapely.strtree import STRtree

HERE = Path(__file__).parent
CORRIDOR_M = 150
BASE = "https://use-land-property-data.service.gov.uk/datasets/inspire/download/"
AUTHORITIES = [
    "Stockton-on-Tees_Borough_Council", "Middlesbrough_Borough_Council", "Redcar_and_Cleveland_Borough_Council",
    "The_North_Yorkshire_Council", "East_Riding_of_Yorkshire_Council", "Hull_City_Council",
    "North_Lincolnshire_Council", "North_East_Lincolnshire_Council", "West_Lindsey_District_Council",
    "City_of_Lincoln_Council", "North_Kesteven_District_Council", "Newark_and_Sherwood_District_Council",
    "Gedling_Borough_Council", "Nottingham_City_Council", "Broxtowe_Borough_Council",
    "Erewash_Borough_Council", "Derby_City_Council", "Rushcliffe_Borough_Council",
]

to_bng = Transformer.from_crs(4326, 27700, always_xy=True)
to_wgs = Transformer.from_crs(27700, 4326, always_xy=True)

data = json.loads((HERE / "data.json").read_text())
routes = {s["id"]: LineString([to_bng.transform(x, y) for x, y in s["geometry"]["coordinates"]])
          for s in data["sections"] if s["geometry"]["type"] == "LineString"}
# --options: count real parcels along the alternative route options instead (data/route_options.json)
OPTIONS = "--options" in sys.argv
if OPTIONS:
    ro = json.loads((HERE / "route_options.json").read_text())["sections"]
    routes = {f"{sid}:{i}": LineString([to_bng.transform(x, y) for x, y in o["geometry"]["coordinates"]])
              for sid, opts in ro.items() for i, o in enumerate(opts) if i > 0}
corr = shapely.union_all([r.buffer(CORRIDOR_M) for r in routes.values()])
corr_tree = STRtree([corr])
minx, miny, maxx, maxy = corr.bounds

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.addheaders = [("User-Agent", "Mozilla/5.0 (demo data fetch)")]
opener.open("https://use-land-property-data.service.gov.uk/datasets/inspire/download", timeout=60).read()

MEMBER = re.compile(r"<gml:exterior><gml:LinearRing><gml:posList>([^<]+)</gml:posList>(.*?)</gml:Polygon>", re.S)
ID = re.compile(r"<LR:INSPIREID>(\d+)</LR:INSPIREID>")
INTERIOR = re.compile(r"<gml:interior><gml:LinearRing><gml:posList>([^<]+)</gml:posList>")


def ring(txt):
    v = list(map(float, txt.split()))
    return list(zip(v[0::2], v[1::2]))


def members(fh):
    buf = ""
    while True:
        chunk = fh.read(8 << 20)
        if not chunk:
            break
        buf += chunk.decode("utf-8", "ignore")
        parts = buf.split("</wfs:member>")
        buf = parts.pop()
        yield from parts


out = []
for la in AUTHORITIES:
    with tempfile.TemporaryFile() as tmp:
        with opener.open(BASE + la + ".zip", timeout=600) as r:
            while chunk := r.read(8 << 20):
                tmp.write(chunk)
        tmp.seek(0)
        zf = zipfile.ZipFile(tmp)
        gml = [n for n in zf.namelist() if n.endswith(".gml")][0]
        n_all = n_keep = 0
        with zf.open(gml) as fh:
            for m in members(fh):
                hit = MEMBER.search(m)
                if not hit:
                    continue
                n_all += 1
                ext = ring(hit.group(1))
                xs, ys = [p[0] for p in ext], [p[1] for p in ext]
                if max(xs) < minx or min(xs) > maxx or max(ys) < miny or min(ys) > maxy:
                    continue
                try:
                    poly = Polygon(ext, [ring(t) for t in INTERIOR.findall(hit.group(2))])
                except Exception:
                    continue
                if not poly.intersects(corr):
                    continue
                n_keep += 1
                d = min(routes.items(), key=lambda kv: kv[1].distance(poly))
                g = poly.simplify(1.0)
                g = Polygon([to_wgs.transform(x, y) for x, y in g.exterior.coords],
                            [[to_wgs.transform(x, y) for x, y in i.coords] for i in g.interiors])
                gj = mapping(g)
                gj = {"type": "Polygon", "coordinates": [[[round(x, 6), round(y, 6)] for x, y in rr] for rr in gj["coordinates"]]}
                out.append({"type": "Feature", "properties": {
                    "inspire_id": (ID.search(m) or [None, None])[1], "local_authority": la.replace("_", " "),
                    "section_id": d[0], "distance_to_route_m": round(d[1].distance(poly)),
                    "area_ha": round(poly.area / 10000, 2)}, "geometry": gj})
        print(f"{la}: {n_keep} of {n_all} parcels within {CORRIDOR_M} m")

if OPTIONS:
    counts = {}
    for f in out:
        k = f["properties"]["section_id"]
        if f["properties"]["distance_to_route_m"] <= CORRIDOR_M:
            counts[k] = counts.get(k, 0) + 1
    (HERE / "route_option_parcels.json").write_text(json.dumps(counts))
    # geometry of those parcels, for drawing on the map (gitignored raw file; see generate_option_parcels.py)
    keep = [f for f in out if f["properties"]["distance_to_route_m"] <= CORRIDOR_M]
    (HERE / "route_option_parcels_raw.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": keep}, separators=(",", ":")))
    print("wrote route_option_parcels.json", counts)
    sys.exit(0)
(HERE / "parcels_real.geojson").write_text(json.dumps({
    "type": "FeatureCollection",
    "name": f"HM Land Registry INSPIRE Index Polygons within {CORRIDOR_M} m of the illustrative routes",
    "attribution": "This information is subject to Crown copyright and database rights 2026 and is reproduced with the "
                   "permission of HM Land Registry. The polygons (including the associated geometry, namely x, y "
                   "co-ordinates) are subject to Crown copyright and database rights 2026 Ordnance Survey 100026316.",
    "licence": "Open Government Licence v3.0; conditions: https://use-land-property-data.service.gov.uk/datasets/inspire/#conditions",
    "features": out}, separators=(",", ":")))
print("wrote parcels_real.geojson", len(out))
