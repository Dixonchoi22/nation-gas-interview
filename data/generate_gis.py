"""Generate FICTIONAL corridor study zones (GIS choropleth layer) for the demo.

Zones are Voronoi cells inside a buffer around the illustrative routes. They are
NOT real land parcels, census areas or alignments. Attributes are fictional and
spatially smoothed, EXCEPT environmental sensitivity: when data/protected_sites.geojson
exists (python data/fetch_environment.py) it is scored from REAL Natural England
designations: 5 = touches SAC/SPA/Ramsar, 4 = SSSI/NNR, 3 = ancient woodland,
National Park or National Landscape, 2 = one of these within 2 km, 1 = none.
Zones outside England (Scotland) get no score.

Requires: shapely>=2, numpy     (pip install shapely numpy)
Run AFTER generate_data.py:     python data/generate_gis.py
Writes data/gis_zones.geojson and updates the "Parcels without access status"
data quality check in data/data.json so the numbers stay consistent.
"""
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely import voronoi_polygons
from shapely.geometry import LineString, MultiPoint, Point, mapping, shape

SEED = 2026
rng = np.random.default_rng(SEED)
HERE = Path(__file__).parent
data = json.loads((HERE / "data.json").read_text())

KX = math.cos(math.radians(54))  # scale longitude so cells are not stretched
to_xy = lambda lng, lat: (lng * KX, lat)
to_ll = lambda x, y: (x / KX, y)

# ---------------------------------------------------------------- route geometry (scaled)
lines, points = {}, {}
for s in data["sections"]:
    g = s["geometry"]
    if g["type"] == "LineString":
        lines[s["id"]] = LineString([to_xy(*c) for c in g["coordinates"]])
    else:
        points[s["id"]] = Point(to_xy(*g["coordinates"]))

BUF = 0.2  # ~22 km
corridor = None
for ln in lines.values():
    b = ln.buffer(BUF, quad_segs=12)
    corridor = b if corridor is None else corridor.union(b)
for p in points.values():
    corridor = corridor.union(p.buffer(0.22, quad_segs=12))

# keep zones on land: clip the corridor to the coastline (Natural Earth 1:10m, public domain)
_land = shape(json.loads((HERE / "land.geojson").read_text())["features"][0]["geometry"])
_land = shapely.transform(_land, lambda c: c * np.array([KX, 1.0]))
corridor = corridor.intersection(_land.buffer(0))


def sample(n, near_weight=0.55):
    """Random points inside the corridor, denser near the route (like urban areas)."""
    minx, miny, maxx, maxy = corridor.bounds
    pts = []
    while len(pts) < n:
        x, y = rng.uniform(minx, maxx), rng.uniform(miny, maxy)
        p = Point(x, y)
        if not corridor.contains(p):
            continue
        d = min([ln.distance(p) for ln in lines.values()] + [pt.distance(p) for pt in points.values()])
        if rng.random() < (1 - near_weight * (d / BUF)):
            pts.append((x, y))
    return pts


seeds = sample(650)
cells = voronoi_polygons(MultiPoint(seeds), extend_to=corridor.envelope)

# ---------------------------------------------------------------- smooth fictional fields
minx, miny, maxx, maxy = corridor.bounds


def field(n_blobs, scale=0.18, base=0.0):
    cx = rng.uniform(minx, maxx, n_blobs)
    cy = rng.uniform(miny, maxy, n_blobs)
    w = rng.uniform(0.4, 1.0, n_blobs)
    s = rng.uniform(scale * 0.6, scale * 1.4, n_blobs)

    def f(x, y):
        return base + sum(w[i] * math.exp(-((x - cx[i]) ** 2 + (y - cy[i]) ** 2) / (2 * s[i] ** 2)) for i in range(n_blobs))
    return f


env_f = field(14, 0.16)
homes_f = field(12, 0.14)  # fictional settlements
obj_f = field(10, 0.2)
survey_f = field(12, 0.16)

SECTION_BIAS = {  # fictional tilt so zone layer agrees with section story
    "S1": dict(env=1.0, survey=-5, obj=2), "S2": dict(env=0.0, survey=5, obj=-1),
    "S3": dict(env=0.6, survey=-8, obj=3), "S4": dict(env=0.3, survey=-20, obj=7),
    "S5": dict(env=0.0, survey=0, obj=0), "S6": dict(env=0.0, survey=0, obj=0),
}

# land access segment status lookup
seg_status = {}
for s in data["sections"]:
    if s["id"] in lines:
        coords = [to_xy(*c) for c in s["geometry"]["coordinates"]]
        seg_status[s["id"]] = [(LineString([coords[i], coords[i + 1]]), st) for i, st in enumerate(s["land_access_segments"])]

# ---------------------------------------------------------------- REAL protected sites (optional)
# If data/protected_sites.geojson exists (python data/fetch_environment.py), environmental
# sensitivity is scored from REAL Natural England designations instead of the fictional field.
from shapely.geometry import shape
from shapely.strtree import STRtree

SITES = []
sites_path = HERE / "protected_sites.geojson"
if sites_path.exists():
    raw = json.loads(sites_path.read_text())
    for f in raw["features"]:
        try:
            g = shapely.transform(shape(f["geometry"]).buffer(0), lambda c: c * np.array([KX, 1.0]))
        except Exception:
            continue
        if not g.is_empty:
            SITES.append((g, f["properties"]))
    site_tree = STRtree([g for g, _ in SITES])
    site_bbox = raw["bbox"]
NEAR = 0.018  # ~2 km
SHORT = {"Special Area of Conservation (SAC)": "SAC", "Special Protection Area (SPA)": "SPA", "Ramsar wetland": "Ramsar",
         "Site of Special Scientific Interest (SSSI)": "SSSI", "National Nature Reserve (NNR)": "NNR",
         "National Landscape (AONB)": "National Landscape"}


def real_env(poly, centroid_ll):
    """Score 1-5 from real designations; None where the data does not cover the zone (Scotland)."""
    lng, lat = centroid_ll
    if not SITES or not (site_bbox[0] <= lng <= site_bbox[2] and site_bbox[1] <= lat <= site_bbox[3]):
        return None, []
    hits = [SITES[i] for i in site_tree.query(poly, predicate="intersects")]
    if hits:
        hits.sort(key=lambda t: -t[1]["score"])
        names, seen = [], set()
        for _, p in hits:
            if not str(p["name"]).strip():
                continue
            label = f"{p['name']} ({SHORT.get(p['type'], p['type'])})"
            if label not in seen:
                seen.add(label); names.append(label)
        return hits[0][1]["score"], names[:3]
    near = [SITES[i] for i in site_tree.query(poly.buffer(NEAR), predicate="intersects")]
    if near:
        near.sort(key=lambda t: -t[1]["score"])
        return 2, [f"Within 2 km: {near[0][1]['name']} ({SHORT.get(near[0][1]['type'], near[0][1]['type'])})"]
    return 1, []


features = []
zid = 1
for cell in cells.geoms:
    poly = cell.intersection(corridor)
    if poly.is_empty or poly.area < 1e-5:
        continue
    if poly.geom_type == "MultiPolygon":
        poly = max(poly.geoms, key=lambda g: g.area)
    c = poly.centroid
    dists = {sid: ln.distance(c) for sid, ln in lines.items()}
    dists.update({sid: p.distance(c) for sid, p in points.items()})
    sid = min(dists, key=dists.get)
    d_km = dists[sid] * 111
    bias = SECTION_BIAS[sid]

    env = min(5, max(1, round(1 + 3.0 * env_f(c.x, c.y) + bias["env"] + rng.normal(0, 0.3))))
    env_sites = []
    if SITES:
        env, env_sites = real_env(poly, (c.x / KX, c.y))
    survey = float(np.clip(58 + 35 * survey_f(c.x, c.y) + bias["survey"] - 0.5 * d_km + rng.normal(0, 4), 5, 100))
    objection = float(np.clip(6 + 14 * obj_f(c.x, c.y) + bias["obj"] - 0.25 * d_km + rng.normal(0, 3), 0, 60))
    landowners = int(max(1, round(rng.gamma(2.0, 3.0) * (1.6 if d_km < 3 else 1.0))))
    responses = int(max(0, round(rng.gamma(2.0, 8.0) * (1.8 if d_km < 4 else 0.7))))
    # fictional count of homes within 1 km of the zone: high near (fictional) settlements, low in open country
    homes = int(max(0, round((20 + 1400 * homes_f(c.x, c.y) ** 0.9) * (1 + rng.normal(0, 0.25)), -1)))

    if d_km <= 5 and sid in seg_status:
        seg = min(seg_status[sid], key=lambda t: t[0].distance(c))
        access = seg[1] if rng.random() > 0.14 else "Unknown"   # some parcels have no status recorded
    elif d_km <= 5:
        access = "Pending"
    else:
        access = "Not required"

    ll = shapely.transform(poly.simplify(0.0015), lambda c: c / np.array([KX, 1.0]))
    geom = mapping(ll)
    geom["coordinates"] = [[[round(x, 4), round(y, 4)] for x, y in ring] for ring in geom["coordinates"]]
    features.append({
        "type": "Feature",
        "properties": {
            "zone_id": f"Z{zid:04d}", "section_id": sid, "distance_to_route_km": round(d_km, 1),
            "land_access": access, "landowners": landowners, "survey_complete_pct": round(survey),
            "env_sensitivity": env, "env_sites": env_sites, "consultation_responses": responses,
            "objection_rate_pct": round(objection, 1), "homes_within_1km": homes,
        },
        "geometry": geom,
    })
    zid += 1

fc = {"type": "FeatureCollection",
      "name": "Corridor study zones (FICTIONAL – not real parcels, areas or alignments)",
      "features": features}
(HERE / "gis_zones.geojson").write_text(json.dumps(fc, separators=(",", ":")))

# slim web layer of the real protected sites that touch the corridor (ancient woodland left out: too many polygons)
if SITES:
    keep = []
    for g, p in SITES:
        if p["type"] == "Ancient woodland" or not g.intersects(corridor):
            continue
        gl = shapely.transform(g.intersection(corridor.buffer(0.02)).simplify(0.002), lambda c: c / np.array([KX, 1.0]))
        if gl.is_empty:
            continue
        gj = mapping(gl)
        def rnd(o):
            return [rnd(x) for x in o] if isinstance(o[0], (list, tuple)) else [round(o[0], 4), round(o[1], 4)]
        gj = {"type": gj["type"], "coordinates": rnd(gj["coordinates"])}
        keep.append({"type": "Feature", "properties": {"name": p["name"], "type": p["type"]}, "geometry": gj})
    (HERE / "protected_sites_map.geojson").write_text(json.dumps({
        "type": "FeatureCollection", "source": raw["source"], "licence": raw["licence"],
        "snapshot_date": raw["snapshot_date"], "features": keep}, separators=(",", ":")))
    print(f"wrote protected_sites_map.geojson: {len(keep)} sites")

# keep the data quality panel consistent with the GIS layer
in_scope = [f for f in features if f["properties"]["land_access"] != "Not required"]
unknown = [f for f in in_scope if f["properties"]["land_access"] == "Unknown"]
rate = round(100 * len(unknown) / len(in_scope), 1)
for q in data["data_quality"]:
    if q["check"] == "Parcels without access status":
        q["fail_rate_pct"] = rate
(HERE / "data.json").write_text(json.dumps(data, indent=1, ensure_ascii=False))
print(f"wrote {len(features)} zones; {len(unknown)}/{len(in_scope)} in-scope zones without access status ({rate}%)")
