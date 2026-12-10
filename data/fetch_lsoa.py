"""Download REAL public data for the map zones:

- LSOA 2021 boundaries (England & Wales), with the 2021 rural/urban classification,
  from the ONS Open Geography Portal (Open Government Licence; contains OS data
  © Crown copyright and database right).
- Census 2021 TS041 "Number of households" per LSOA, from Nomis (ONS, Open Government Licence).

Only LSOAs within ZONE_KM of the illustrative routes are kept. Writes data/lsoa_real.geojson.
Run: python3 data/fetch_lsoa.py   (needs shapely; network access to services1.arcgis.com and www.nomisweb.co.uk)
"""
import csv
import io
import json
import math
import urllib.parse
import urllib.request
from pathlib import Path

import shapely
from shapely.geometry import LineString, Point, mapping, shape

HERE = Path(__file__).parent
ZONE_KM = 8
SVC = ("https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/"
       "LSOA_2021_EW_BFE_V10_RUC/FeatureServer/3/query")
NOMIS = "https://www.nomisweb.co.uk/api/v01/dataset/NM_2059_1.data.csv"

data = json.loads((HERE / "data.json").read_text())
KX = math.cos(math.radians(54))
routes = [LineString([(x * KX, y) for x, y in s["geometry"]["coordinates"]])
          for s in data["sections"] if s["geometry"]["type"] == "LineString"]
corr = shapely.union_all([r.buffer(ZONE_KM / 111.0) for r in routes])
minx, miny, maxx, maxy = corr.bounds
bbox = f"{minx / KX},{miny},{maxx / KX},{maxy}"


def esri_to_geojson(geom):
    """Esri polygon rings -> GeoJSON MultiPolygon (clockwise = outer ring, anticlockwise = hole)."""
    polys = []
    for ring in geom.get("rings", []):
        area = sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:]))
        if area <= 0 or not polys:
            polys.append([ring])
        else:
            polys[-1].append(ring)
    return {"type": "MultiPolygon", "coordinates": polys} if polys else None


def get(url):
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


feats, offset = [], 0
while True:
    q = urllib.parse.urlencode({
        "where": "1=1", "geometry": bbox, "geometryType": "esriGeometryEnvelope", "inSR": 4326,
        "spatialRel": "esriSpatialRelIntersects", "outFields": "LSOA21CD,LSOA21NM,RUC21NM",
        "outSR": 4326, "maxAllowableOffset": 0.0004, "geometryPrecision": 5,
        "f": "json", "resultOffset": offset, "resultRecordCount": 1000})
    page = json.loads(get(SVC + "?" + q))
    feats += page["features"]
    print("boundaries", len(feats))
    if len(page["features"]) < 1000:
        break
    offset += 1000

keep = []
for f in feats:
    gj = esri_to_geojson(f.get("geometry") or {})
    if not gj:
        continue
    g = shape(gj).buffer(0)
    gx = shapely.transform(g, lambda c: c * [KX, 1.0])
    if gx.intersects(corr):
        keep.append((f["attributes"], g))
print("within", ZONE_KM, "km:", len(keep))

hh, off = {}, 0
while True:
    txt = get(NOMIS + f"?date=latest&geography=TYPE151&measures=20100&select=geography_code,obs_value"
                      f"&recordlimit=20000&recordoffset={off}").decode()
    rows = list(csv.DictReader(io.StringIO(txt)))
    for r in rows:
        hh[r["GEOGRAPHY_CODE"]] = int(float(r["OBS_VALUE"]))
    if len(rows) < 20000:
        break
    off += 20000
print("households rows", len(hh))

out = [{"type": "Feature",
        "properties": {"lsoa_code": p["LSOA21CD"], "lsoa_name": p["LSOA21NM"],
                       "rural_urban": p.get("RUC21NM"), "households": hh.get(p["LSOA21CD"])},
        "geometry": mapping(g)} for p, g in keep]
(HERE / "lsoa_real.geojson").write_text(json.dumps(
    {"type": "FeatureCollection",
     "name": "LSOA 2021 (ONS) with Census 2021 households (Nomis TS041). Source: Office for National Statistics, "
             "Open Government Licence v3.0. Contains OS data © Crown copyright and database right.",
     "features": out}, separators=(",", ":")))
print("wrote lsoa_real.geojson", len(out))
